/** Shared bug-report URL builders and diagnostics formatting. */

export const APP_HOMEPAGE = process.env.LH_HOMEPAGE ?? "";
export const APP_VERSION = process.env.LH_VERSION ?? "";

export type DesktopDiagnosticsRaw = {
	os: string;
	release: string;
	arch: string;
	installation: string;
};

export type DiagnosticsInfo = {
	version: string;
	operatingSystem: string;
	arch: string;
	installation: string;
	runtime: "desktop" | "web";
};

export function normalizeHomepage(homepage: string): string {
	return homepage.trim().replace(/\/+$/, "");
}

export function githubIssuesUrl(homepage: string): string | null {
	const base = normalizeHomepage(homepage);
	return base ? `${base}/issues` : null;
}

export function securityAdvisoryUrl(homepage: string): string | null {
	const base = normalizeHomepage(homepage);
	return base ? `${base}/security/advisories/new` : null;
}

export function desktopDiagnosticsInfo(
	version: string,
	raw: DesktopDiagnosticsRaw,
): DiagnosticsInfo {
	const osPart = [raw.os.trim(), raw.release.trim()].filter(Boolean).join(" ");
	const arch = raw.arch.trim();
	const operatingSystem = osPart && arch
		? `${osPart} (${arch})`
		: osPart || (arch ? `(${arch})` : "unknown");

	return {
		version: version.trim() || "unknown",
		operatingSystem,
		arch: arch || "unknown",
		installation: raw.installation.trim() || "Desktop app",
		runtime: "desktop",
	};
}

function detectBrowserPlatform(): string {
	if (typeof navigator === "undefined") return "Browser";
	const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
	const platform = nav.userAgentData?.platform?.trim() || navigator.platform?.trim();
	if (platform) return platform;
	const ua = navigator.userAgent?.trim();
	if (ua) return ua;
	return "Browser";
}

export function browserDiagnosticsInfo(version: string): DiagnosticsInfo {
	return {
		version: version.trim() || "unknown",
		operatingSystem: detectBrowserPlatform(),
		arch: "unknown",
		installation: "Web / self-hosted",
		runtime: "web",
	};
}

export function bugReportUrl(homepage: string, info: DiagnosticsInfo): string | null {
	const base = normalizeHomepage(homepage);
	if (!base) return null;
	const params = new URLSearchParams({
		template: "bug_report.yml",
		version: info.version,
		operating_system: info.operatingSystem,
		installation: info.installation,
	});
	return `${base}/issues/new?${params.toString()}`;
}

export function formatDiagnostics(info: DiagnosticsInfo): string {
	return [
		`Version: ${info.version}`,
		`Operating system: ${info.operatingSystem}`,
		`Arch: ${info.arch}`,
		`Installation: ${info.installation}`,
		`Runtime: ${info.runtime}`,
	].join("\n");
}
