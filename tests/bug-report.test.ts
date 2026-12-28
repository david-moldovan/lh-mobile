import assert from "node:assert/strict";
import { describe, it, afterEach } from "node:test";
import {
	browserDiagnosticsInfo,
	bugReportUrl,
	desktopDiagnosticsInfo,
	formatDiagnostics,
	githubIssuesUrl,
	normalizeHomepage,
	securityAdvisoryUrl,
} from "../lib/bug-report.ts";

const originalNavigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");

function setNavigator(value: unknown) {
	Object.defineProperty(globalThis, "navigator", {
		value,
		configurable: true,
		writable: true,
	});
}

afterEach(() => {
	if (originalNavigatorDescriptor) {
		Object.defineProperty(globalThis, "navigator", originalNavigatorDescriptor);
	} else {
		delete (globalThis as { navigator?: unknown }).navigator;
	}
});

describe("URL builders", () => {
	it("normalizes trailing slashes and whitespace", () => {
		assert.equal(normalizeHomepage("https://github.com/david-moldovan/mlearn///  "), "https://github.com/david-moldovan/mlearn");
		assert.equal(normalizeHomepage("   "), "");
	});

	it("returns issues and security advisory URLs or null when homepage is empty", () => {
		assert.equal(githubIssuesUrl("https://github.com/david-moldovan/mlearn/"), "https://github.com/david-moldovan/mlearn/issues");
		assert.equal(securityAdvisoryUrl("https://github.com/david-moldovan/mlearn/"), "https://github.com/david-moldovan/mlearn/security/advisories/new");
		assert.equal(githubIssuesUrl(""), null);
		assert.equal(securityAdvisoryUrl("   "), null);
	});

	it("prefills only template, version, operating_system, and installation", () => {
		const info = desktopDiagnosticsInfo("0.4.2", {
			os: "Linux",
			release: "6.8.0",
			arch: "x64",
			installation: "AppImage",
		});
		const rawUrl = bugReportUrl("https://github.com/david-moldovan/mlearn///", info);
		assert.ok(rawUrl);
		const url = new URL(rawUrl);
		assert.equal(url.origin + url.pathname, "https://github.com/david-moldovan/mlearn/issues/new");
		assert.deepEqual(
			[...url.searchParams.keys()].sort(),
			["installation", "operating_system", "template", "version"],
		);
		assert.equal(url.searchParams.get("template"), "bug_report.yml");
		assert.equal(url.searchParams.get("version"), "0.4.2");
		assert.equal(url.searchParams.get("operating_system"), "Linux 6.8.0 (x64)");
		assert.equal(url.searchParams.get("installation"), "AppImage");
		assert.equal(url.searchParams.get("description"), null);
		assert.equal(url.searchParams.get("reproduction"), null);
		assert.equal(url.searchParams.get("provider_model"), null);
		assert.equal(url.searchParams.get("transcript_excerpt"), null);
		assert.equal(url.searchParams.get("screenshots"), null);
	});

	it("returns null for bugReportUrl when homepage is empty", () => {
		const info = browserDiagnosticsInfo("0.4.2");
		assert.equal(bugReportUrl("", info), null);
		assert.equal(bugReportUrl("///", info), null);
	});
});

describe("diagnostics helpers", () => {
	it("formats desktop diagnostics including AppImage and handles missing fields cleanly", () => {
		assert.deepEqual(
			desktopDiagnosticsInfo("1.2.3", {
				os: "Linux",
				release: "6.11.0",
				arch: "x64",
				installation: "AppImage",
			}),
			{
				version: "1.2.3",
				operatingSystem: "Linux 6.11.0 (x64)",
				arch: "x64",
				installation: "AppImage",
				runtime: "desktop",
			},
		);

		assert.deepEqual(
			desktopDiagnosticsInfo("", {
				os: "macOS",
				release: "",
				arch: "",
				installation: "",
			}),
			{
				version: "unknown",
				operatingSystem: "macOS",
				arch: "unknown",
				installation: "Desktop app",
				runtime: "desktop",
			},
		);
	});

	it("detects browser platform from userAgentData, platform, userAgent, or falls back to Browser", () => {
		setNavigator({ userAgentData: { platform: "Linux" }, platform: "Linux x86_64", userAgent: "Mozilla/5.0" });
		assert.equal(browserDiagnosticsInfo("0.4.2").operatingSystem, "Linux");

		setNavigator({ platform: "MacIntel", userAgent: "Mozilla/5.0" });
		assert.equal(browserDiagnosticsInfo("0.4.2").operatingSystem, "MacIntel");

		setNavigator({ platform: "", userAgent: "CustomAgent/1.0" });
		assert.equal(browserDiagnosticsInfo("0.4.2").operatingSystem, "CustomAgent/1.0");

		setNavigator({ platform: "", userAgent: "" });
		assert.deepEqual(browserDiagnosticsInfo(""), {
			version: "unknown",
			operatingSystem: "Browser",
			arch: "unknown",
			installation: "Web / self-hosted",
			runtime: "web",
		});
	});

	it("formats plain-text diagnostics summary", () => {
		const text = formatDiagnostics(desktopDiagnosticsInfo("0.4.2", {
			os: "Linux",
			release: "6.8.0",
			arch: "arm64",
			installation: "AppImage",
		}));
		assert.equal(
			text,
			[
				"Version: 0.4.2",
				"Operating system: Linux 6.8.0 (arm64)",
				"Arch: arm64",
				"Installation: AppImage",
				"Runtime: desktop",
			].join("\n"),
		);
	});
});
