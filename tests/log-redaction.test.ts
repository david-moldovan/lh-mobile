import assert from "node:assert/strict";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { test, type TestContext } from "node:test";

const require = createRequire(import.meta.url);
const {
	redactLogText,
	readRedactedLogTail,
	MAX_LOG_TAIL_BYTES,
	MAX_LOG_TAIL_LINES,
} = require("../electron/log-redaction.cjs");

function scratchDir(t: TestContext) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-log-redaction-"));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	return dir;
}

test("constants match 100 KB / 1000 lines limits", () => {
	assert.equal(MAX_LOG_TAIL_BYTES, 100 * 1024);
	assert.equal(MAX_LOG_TAIL_LINES, 1000);
});

test("scrubs exact in-memory desktopAPISecret only when length >= 32", () => {
	const secret = "a".repeat(32) + "deadbeef";
	assert.equal(
		redactLogText(`header value ${secret} trailing`, { desktopAPISecret: secret }),
		"header value [REDACTED] trailing",
	);
	const short = "too-short-secret";
	assert.equal(
		redactLogText(`value ${short}`, { desktopAPISecret: short }),
		`value ${short}`,
	);
});

test("redacts full and truncated PEM private key blocks", () => {
	const full = [
		"before",
		"-----BEGIN RSA PRIVATE KEY-----",
		"MIIEowIBAAKCAQEA1234567890",
		"line2secretmaterial",
		"-----END RSA PRIVATE KEY-----",
		"after",
	].join("\n");
	assert.equal(redactLogText(full), "before\n[REDACTED_PRIVATE_KEY]\nafter");

	const truncated = [
		"before",
		"-----BEGIN PRIVATE KEY-----",
		"MIIEvgIBADANBgkqhkiG9w0BAQEFA",
		"cut off without footer",
	].join("\n");
	assert.equal(redactLogText(truncated), "before\n[REDACTED_PRIVATE_KEY]");
});

test("redacts URL credentials while preserving scheme and host", () => {
	assert.equal(
		redactLogText("connecting to https://alice:s3cr3tPass@example.com:8443/api"),
		"connecting to https://[REDACTED]@example.com:8443/api",
	);
	assert.equal(
		redactLogText("postgres://admin:p:a:s:s@db.internal/mlearn"),
		"postgres://[REDACTED]@db.internal/mlearn",
	);
});

test("redacts sensitive HTTP headers in plain and JSON-escaped forms", () => {
	const cases = [
		"Authorization: Bearer abcdef1234567890",
		"Authorization: Token deepgram_secret_value_123",
		"Proxy-Authorization: Basic dXNlcjpwYXNzMTIzNDU=",
		"x-learnharness-desktop: mydesktopsecret",
		"x-api-key: exa_live_secret_12345",
		"api-key: generic_api_key_value",
		"x-subscription-token: brave_sub_token_987",
		"Cookie: session=abc123; refresh=xyz789",
		"Set-Cookie: sid=topsecret; HttpOnly; Secure",
		'{"Authorization":"Bearer json_secret_token_1234"}',
		'{\\"x-api-key\\":\\"escaped_secret_1234\\"}',
	];
	for (const line of cases) {
		const out = redactLogText(line);
		assert.match(out, /\[REDACTED\]/, `expected header redaction for: ${line}`);
		assert.doesNotMatch(out, /deepgram_secret|dXNlcjpwYXNz|mydesktopsecret|exa_live_secret|generic_api_key_value|brave_sub_token_987|abc123|xyz789|topsecret|json_secret_token_1234|escaped_secret_1234/, `secret leaked in: ${out}`);
	}
});

test("redacts standalone Bearer and Basic tokens (including %20) without matching bare Token prose", () => {
	assert.equal(
		redactLogText("auth=Bearer 1234567890abcdef"),
		"auth=Bearer [REDACTED]",
	);
	assert.equal(
		redactLogText("auth=Basic%20dXNlcjpwYXNzMTIzNDU="),
		"auth=Basic%20[REDACTED]",
	);
	assert.equal(
		redactLogText("using Token plan_identifier_123"),
		"using Token plan_identifier_123",
	);
});

test("redacts sensitive query/form params including query-only code and state", () => {
	const url =
		"https://example.com/callback?code=oauth_code_123&state=csrf_state_456&access_token=at_123&refresh_token=rt_123&id_token=it_123&id_token_hint=ith_123&token=t_123&api_key=ak_123&apikey=ak2_123&key=k_123&code_verifier=cv_123&client_secret=cs_123&secret=s_123&password=pw_123&passwd=pwd_123&sig=sig_123&signature=sign_123&X-Amz-Signature=amzsig&X-Amz-Security-Token=amztok&X-Amz-Credential=amzcred";
	const out = redactLogText(url);
	for (const leak of [
		"oauth_code_123",
		"csrf_state_456",
		"at_123",
		"rt_123",
		"it_123",
		"ith_123",
		"t_123",
		"ak_123",
		"ak2_123",
		"k_123",
		"cv_123",
		"cs_123",
		"s_123",
		"pw_123",
		"pwd_123",
		"sig_123",
		"sign_123",
		"amzsig",
		"amztok",
		"amzcred",
	]) {
		assert.equal(out.includes(leak), false, `query secret leaked: ${leak}`);
	}
});

test("redacts JSON, JS, and env secret assignments", () => {
	const cases = [
		["OPENAI_API_KEY=customvalue12345", "customvalue12345"],
		["MY_SERVICE_TOKEN=tokvalue123456", "tokvalue123456"],
		["APP_SECRET=secvalue123456", "secvalue123456"],
		["DB_PASSWORD=passvalue12345", "passvalue12345"],
		["HF_TOKEN=hfvalue1234567", "hfvalue1234567"],
		["LH_DESKTOP_API_SECRET=lhsecret123456", "lhsecret123456"],
		["LH_CUSTOM_STT_AUTH=sttauth1234567", "sttauth1234567"],
		["LH_GITHUB_SYNC_AUTH=ghsync12345678", "ghsync12345678"],
		["CUSTOM_OPENAI_API_KEY=custopenai1234", "custopenai1234"],
		['{"access_token":"atsecret12345"}', "atsecret12345"],
		['{"refreshToken":"rtsecret12345"}', "rtsecret12345"],
		['{"id_token":"idsecret12345"}', "idsecret12345"],
		['{"client_secret":"cssecret12345"}', "cssecret12345"],
		['{"apiKey":"aksecret12345"}', "aksecret12345"],
		['{"code_verifier":"cvsecret12345"}', "cvsecret12345"],
		['{"pat":"patsecret1234"}', "patsecret1234"],
		['{"password":"pwsecret12345"}', "pwsecret12345"],
		['{"passwd":"pwdsecret1234"}', "pwdsecret1234"],
	] as const;
	for (const [input, secret] of cases) {
		const out = redactLogText(input);
		assert.equal(out.includes(secret), false, `assignment secret leaked: ${out}`);
		assert.match(out, /\[REDACTED\]/);
	}
});

test("redacts GitHub Copilot tid tokens, JWTs, and known prefixes", () => {
	const copilot = "tid=0123456789abcdef;exp=1799999999;sku=free_edu;proxy-ep=proxy.individual.githubcopilot.com";
	assert.equal(redactLogText(copilot), "tid=[REDACTED]");

	const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
	assert.equal(redactLogText(`token ${jwt}`), "token [REDACTED]");

	const prefixed = [
		"ghp_1234567890abcdef12345678",
		"gho_1234567890abcdef12345678",
		"ghu_1234567890abcdef12345678",
		"ghs_1234567890abcdef12345678",
		"ghr_1234567890abcdef12345678",
		"github_pat_1234567890abcdef12345678",
		"sk-ant-api03-1234567890abcdef",
		"sk-proj-1234567890abcdef1234",
		"sk-or-v1-1234567890abcdef1234",
		"sk-1234567890abcdef12345678",
		"tvly-1234567890abcdef",
		"fc-1234567890abcdef",
		"hf_1234567890abcdef",
		"AIzaSyD1234567890abcdef12345",
		"gsk_1234567890abcdef",
		"xai-1234567890abcdef",
		"fw_1234567890abcdef",
		"nvapi-1234567890abcdef",
		"AKIAIOSFODNN7EXAMPLE",
		"ASIAIOSFODNN7EXAMPLE",
	];
	for (const tok of prefixed) {
		assert.equal(redactLogText(`key=${tok}`), "key=[REDACTED]", `prefix not redacted: ${tok}`);
	}
});

test("redacts OS home-directory usernames and email addresses", () => {
	assert.equal(
		redactLogText("/Users/alice/Library/Application Support/mLearn/logs/main.log"),
		"/Users/<USER>/Library/Application Support/mLearn/logs/main.log",
	);
	assert.equal(
		redactLogText("/home/bob/.config/mLearn/logs/main.log"),
		"/home/<USER>/.config/mLearn/logs/main.log",
	);
	assert.equal(
		redactLogText("C:\\Users\\carol\\AppData\\Roaming\\mLearn\\logs\\main.log"),
		"C:\\Users\\<USER>\\AppData\\Roaming\\mLearn\\logs\\main.log",
	);
	assert.equal(
		redactLogText('{"path":"C:\\\\Users\\\\carol\\\\AppData\\\\Roaming"}'),
		'{"path":"C:\\\\Users\\\\<USER>\\\\AppData\\\\Roaming"}',
	);
	assert.equal(
		redactLogText("signed in as jane.doe+test@sub.example.com"),
		"signed in as [REDACTED_EMAIL]",
	);
});

test("preserves benign log lines without false positives", () => {
	const benign = [
		"server exited (code=0 signal=null)",
		"fetch failed: code=ECONNREFUSED",
		"usage inputTokens: 1234, totalTokens: 5678",
		'selected "Token Plan" in billing',
		"Authorization failed before request started",
		"request id 550e8400-e29b-41d4-a716-446655440000",
		"[2026-12-28T14:53:53.123Z] started",
		"importing @radix-ui/react-popper",
		"running next@16.4.6",
	];
	for (const line of benign) {
		assert.equal(redactLogText(line), line, `false positive on: ${line}`);
	}
});

test("readRedactedLogTail handles missing, empty, oversized byte tail, and oversized line count", async (t) => {
	const dir = scratchDir(t);

	const missing = await readRedactedLogTail(path.join(dir, "missing.log"));
	assert.deepEqual(missing, { status: "empty" });

	const emptyFile = path.join(dir, "empty.log");
	fs.writeFileSync(emptyFile, "   \n\t\n");
	assert.deepEqual(await readRedactedLogTail(emptyFile), { status: "empty" });

	// > 100 KB file with clean line boundary
	const bigFile = path.join(dir, "big.log");
	const linePrefix = "2026-12-28T00:00:00.000Z INFO line-";
	const bigLines: string[] = [];
	for (let i = 0; i < 2000; i++) {
		bigLines.push(`${linePrefix}${String(i).padStart(4, "0")} ${"x".repeat(70)}`);
	}
	bigLines.push("2026-12-28T00:00:01.000Z ERROR OPENAI_API_KEY=sk-1234567890abcdef12345678");
	fs.writeFileSync(bigFile, bigLines.join("\n") + "\n");
	const bigResult = await readRedactedLogTail(bigFile);
	assert.equal(bigResult.status, "ok");
	if (bigResult.status === "ok") {
		const outLines = bigResult.text.split("\n");
		assert.ok(outLines.length <= MAX_LOG_TAIL_LINES, `expected <= ${MAX_LOG_TAIL_LINES} lines, got ${outLines.length}`);
		assert.ok(outLines[0].startsWith(linePrefix), `expected clean line boundary, got: ${outLines[0]}`);
		assert.ok(bigResult.text.includes("[REDACTED]"));
		assert.equal(bigResult.text.includes("sk-1234567890abcdef12345678"), false);
	}

	// > 1000 short lines capped to last 1000 lines
	const manyFile = path.join(dir, "many.log");
	const manyLines = Array.from({ length: 1500 }, (_, i) => `entry-${i}`);
	fs.writeFileSync(manyFile, manyLines.join("\n") + "\n");
	const manyResult = await readRedactedLogTail(manyFile);
	assert.equal(manyResult.status, "ok");
	if (manyResult.status === "ok") {
		const outLines = manyResult.text.split("\n");
		assert.equal(outLines.length, MAX_LOG_TAIL_LINES);
		assert.equal(outLines[0], "entry-500");
		assert.equal(outLines[outLines.length - 1], "entry-1499");
	}
});

test("100 KB adversarial input completes in under 50 ms", () => {
	const adversarial = [
		"Authorization: " + "a".repeat(2000),
		"Bearer " + "b".repeat(2000),
		"https://" + "u".repeat(500) + ":" + "p".repeat(500) + "@example.com",
		"eyJ" + "a".repeat(500) + ".eyJ" + "b".repeat(500) + "." + "c".repeat(500),
		"-----BEGIN " + "A".repeat(40) + "PRIVATE KEY-----" + "x".repeat(4000),
		"tid=" + "a".repeat(200) + ";k=".repeat(100),
		"user" + ".a".repeat(100) + "@example",
	].join("\n");
	const repeated = adversarial.repeat(Math.ceil((100 * 1024) / adversarial.length)).slice(0, 100 * 1024);
	const start = performance.now();
	redactLogText(repeated);
	const elapsed = performance.now() - start;
	assert.ok(elapsed < 50, `expected < 50 ms, took ${elapsed.toFixed(2)} ms`);
});
