/**
 * Browser-only mode (`npm run dev` / `npm start`) has no desktop secret, so
 * the API is guarded by where it listens, a Host check against DNS rebinding,
 * and a cross-site check on writes. None of this is user authentication.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { NextRequest } from "next/server";
import { proxy } from "../proxy.ts";
import { browserAPIRefusal, browserHostAllowed, browserOnlyMode, subscriptionRequestOrigin } from "../src/server/desktop-access.ts";

const secret = "a".repeat(64);

function withEnv<T>(values: Record<string, string | undefined>, run: () => T): T {
	const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
	for (const [key, value] of Object.entries(values)) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	try {
		return run();
	} finally {
		for (const [key, value] of Object.entries(saved)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
}

const browserEnv = { LH_DESKTOP_SERVER: undefined, LH_DESKTOP_API_SECRET: undefined, LH_ALLOWED_HOSTS: undefined };

function request(url: string, init: { method?: string; headers?: Record<string, string> } = {}) {
	return new Request(url, init);
}

describe("browser-only Host check", () => {
	it("accepts localhost names and IP literals on any port", () => {
		for (const host of ["localhost:3000", "LOCALHOST", "app.localhost:3000", "127.0.0.1:3000", "[::1]:3000", "192.168.1.20:3000", "10.0.0.5"]) {
			assert.equal(browserHostAllowed(host, {}), true, host);
		}
	});

	it("rejects other names, the shape a DNS-rebinding page arrives with", () => {
		for (const host of ["rebind.attacker.example:3000", "mymac.local:3000", "localhost.attacker.example", "127.0.0.1.nip.io:3000", "", null]) {
			assert.equal(browserHostAllowed(host, {}), false, String(host));
		}
	});

	it("LH_ALLOWED_HOSTS adds exact names, case-insensitive, port ignored, no wildcards", () => {
		const env = { LH_ALLOWED_HOSTS: " mymac.local, Proxy.Example.com ," };
		assert.equal(browserHostAllowed("mymac.local:3000", env), true);
		assert.equal(browserHostAllowed("proxy.example.com", env), true);
		assert.equal(browserHostAllowed("sub.proxy.example.com", env), false);
		assert.equal(browserHostAllowed("other.example.com", env), false);
	});
});

describe("browser-only cross-site check", () => {
	const api = "http://localhost:3000/api/chats";

	it("refuses every request with a disallowed Host, reads included", () => {
		const refusal = browserAPIRefusal(request("http://rebind.attacker.example:3000/api/settings"), {});
		assert.match(refusal ?? "", /LH_ALLOWED_HOSTS/);
	});

	it("leaves reads alone, since a cross-site page cannot read the response", () => {
		for (const method of ["GET", "HEAD", "OPTIONS"]) {
			assert.equal(browserAPIRefusal(request(api, { method, headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" } }), {}), undefined, method);
		}
	});

	it("refuses writes another site or an opaque origin sends", () => {
		for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
			for (const headers of [
				{ origin: "https://evil.example", "sec-fetch-site": "cross-site" },
				{ "sec-fetch-site": "cross-site" },
				{ "sec-fetch-site": "same-site" },
				{ origin: "https://evil.example" },
				{ origin: "null" },
				{ origin: "http://localhost:3001" },
			] as Record<string, string>[]) {
				assert.match(browserAPIRefusal(request(api, { method, headers }), {}) ?? "", /Cross-site/, `${method} ${JSON.stringify(headers)}`);
			}
		}
	});

	it("allows same-origin browser writes and header-less clients such as curl", () => {
		assert.equal(browserAPIRefusal(request(api, { method: "POST", headers: { origin: "http://localhost:3000", "sec-fetch-site": "same-origin" } }), {}), undefined);
		assert.equal(browserAPIRefusal(request(api, { method: "POST", headers: { origin: "http://localhost:3000" } }), {}), undefined);
		assert.equal(browserAPIRefusal(request(api, { method: "POST" }), {}), undefined);
	});
});

describe("LH_PUBLIC_ORIGINS (reverse proxy HTTPS)", () => {
	const proxyEnv = {
		LH_ALLOWED_HOSTS: "myhost.ts.net",
		LH_PUBLIC_ORIGINS: "https://myhost.ts.net",
	};

	it("accepts matching https Origin for writes when request.url is http or https", () => {
		for (const scheme of ["http:", "https:"]) {
			const url = `${scheme}//myhost.ts.net/api/chats`;
			for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
				const req = request(url, {
					method,
					headers: {
						host: "myhost.ts.net",
						origin: "https://myhost.ts.net",
						"sec-fetch-site": "same-origin",
					},
				});
				assert.equal(subscriptionRequestOrigin(req, proxyEnv), "https://myhost.ts.net", `${scheme} ${method}`);
				assert.equal(browserAPIRefusal(req, proxyEnv), undefined, `${scheme} ${method}`);
			}
		}
	});

	it("accepts explicit default port :443 for https public origin", () => {
		const req = request("http://myhost.ts.net:443/api/chats", {
			method: "POST",
			headers: {
				host: "myhost.ts.net:443",
				origin: "https://myhost.ts.net",
				"sec-fetch-site": "same-origin",
			},
		});
		assert.equal(subscriptionRequestOrigin(req, proxyEnv), "https://myhost.ts.net");
		assert.equal(browserAPIRefusal(req, proxyEnv), undefined);
	});

	it("rejects cross-scheme default port Host: myhost.ts.net:80 against https://myhost.ts.net", () => {
		const req = request("http://myhost.ts.net:80/api/chats", {
			method: "POST",
			headers: {
				host: "myhost.ts.net:80",
				origin: "https://myhost.ts.net",
				"sec-fetch-site": "same-origin",
			},
		});
		assert.equal(subscriptionRequestOrigin(req, proxyEnv), "http://myhost.ts.net");
		assert.match(browserAPIRefusal(req, proxyEnv) ?? "", /Cross-site/);
	});

	it("rejects wrong host, wrong port, http origin, opaque origin, and cross-site fetch", () => {
		const cases: { label: string; url: string; headers: Record<string, string>; match: RegExp }[] = [
			{
				label: "wrong host",
				url: "http://other.ts.net/api/chats",
				headers: { host: "other.ts.net", origin: "https://other.ts.net", "sec-fetch-site": "same-origin" },
				match: /LH_ALLOWED_HOSTS/,
			},
			{
				label: "wrong non-default port",
				url: "http://myhost.ts.net:8443/api/chats",
				headers: { host: "myhost.ts.net:8443", origin: "https://myhost.ts.net", "sec-fetch-site": "same-origin" },
				match: /Cross-site/,
			},
			{
				label: "http browser origin when https is configured",
				url: "http://myhost.ts.net/api/chats",
				headers: { host: "myhost.ts.net", origin: "http://myhost.ts.net", "sec-fetch-site": "same-origin" },
				match: /Cross-site/,
			},
			{
				label: "origin: null",
				url: "http://myhost.ts.net/api/chats",
				headers: { host: "myhost.ts.net", origin: "null" },
				match: /Cross-site/,
			},
			{
				label: "sec-fetch-site: cross-site",
				url: "http://myhost.ts.net/api/chats",
				headers: { host: "myhost.ts.net", origin: "https://myhost.ts.net", "sec-fetch-site": "cross-site" },
				match: /Cross-site/,
			},
		];
		for (const c of cases) {
			assert.match(browserAPIRefusal(request(c.url, { method: "POST", headers: c.headers }), proxyEnv) ?? "", c.match, c.label);
		}
	});

	it("ignores malformed entries (paths, queries, credentials, wildcards)", () => {
		const malformedEnv = {
			LH_ALLOWED_HOSTS: "myhost.ts.net",
			LH_PUBLIC_ORIGINS: "https://myhost.ts.net/sub, https://myhost.ts.net?x=1, https://myhost.ts.net#h, https://user:pass@myhost.ts.net, https://*.ts.net, not-a-url, ftp://myhost.ts.net",
		};
		const req = request("http://myhost.ts.net/api/chats", {
			method: "POST",
			headers: {
				host: "myhost.ts.net",
				origin: "https://myhost.ts.net",
				"sec-fetch-site": "same-origin",
			},
		});
		assert.equal(subscriptionRequestOrigin(req, malformedEnv), "http://myhost.ts.net");
		assert.match(browserAPIRefusal(req, malformedEnv) ?? "", /Cross-site/);
	});

	it("normalizes trailing slash and uppercase hostname", () => {
		const normalizedEnv = {
			LH_ALLOWED_HOSTS: "myhost.ts.net",
			LH_PUBLIC_ORIGINS: " , HTTPS://MyHost.TS.Net/ , ",
		};
		const req = request("http://myhost.ts.net/api/chats", {
			method: "POST",
			headers: {
				host: "MYHOST.TS.NET",
				origin: "https://myhost.ts.net",
				"sec-fetch-site": "same-origin",
			},
		});
		assert.equal(subscriptionRequestOrigin(req, normalizedEnv), "https://myhost.ts.net");
		assert.equal(browserAPIRefusal(req, normalizedEnv), undefined);
	});

	it("does not apply in desktop secret mode", () => {
		const desktopEnv = {
			LH_DESKTOP_SERVER: "1",
			LH_DESKTOP_API_SECRET: secret,
			LH_ALLOWED_HOSTS: "myhost.ts.net",
			LH_PUBLIC_ORIGINS: "https://myhost.ts.net",
		};
		const req = request("http://myhost.ts.net/api/chats", {
			method: "POST",
			headers: {
				host: "myhost.ts.net",
				origin: "https://myhost.ts.net",
			},
		});
		assert.equal(subscriptionRequestOrigin(req, desktopEnv), "http://myhost.ts.net");
	});
});

describe("proxy", () => {
	it("applies the browser checks only when there is no desktop secret", () => {
		assert.equal(browserOnlyMode({}), true);
		assert.equal(browserOnlyMode({ LH_DESKTOP_SERVER: "1" }), false);
		assert.equal(browserOnlyMode({ LH_DESKTOP_API_SECRET: secret }), false);
	});

	it("blocks cross-site writes and rebinding hosts in browser-only mode", () => {
		withEnv(browserEnv, () => {
			const csrf = proxy(new NextRequest("http://localhost:3000/api/chats", { method: "POST", headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site", "content-type": "text/plain" } }));
			assert.equal(csrf.status, 403);
			assert.equal(proxy(new NextRequest("http://rebind.attacker.example:3000/api/settings")).status, 403);
			const ok = proxy(new NextRequest("http://localhost:3000/api/chats", { method: "POST", headers: { origin: "http://localhost:3000", "sec-fetch-site": "same-origin" } }));
			assert.equal(ok.headers.get("x-middleware-next"), "1");
		});
	});

	it("keeps the desktop path unchanged: the secret decides, not Host or Origin", () => {
		withEnv({ LH_DESKTOP_SERVER: "1", LH_DESKTOP_API_SECRET: secret, LH_ALLOWED_HOSTS: undefined }, () => {
			const viaGateway = proxy(new NextRequest("http://mymac.local:4747/api/chats", { method: "POST", headers: { "x-learnharness-desktop": secret } }));
			assert.equal(viaGateway.headers.get("x-middleware-next"), "1");
			assert.equal(proxy(new NextRequest("http://127.0.0.1:3000/api/chats", { method: "POST" })).status, 403);
		});
	});
});

describe("package scripts", () => {
	it("serve on loopback unless the developer passes a later -H", () => {
		const { scripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { scripts: { dev: string; start: string; "desktop:dev": string } };
		assert.match(scripts.dev, /^npm run plugins:build-core && npm run plugins:build-authoring && next dev -H localhost\b/);
		assert.match(scripts.start, /^next start -H localhost\b/);
		assert.match(scripts["desktop:dev"], /"npm run dev"/);
	});
});
