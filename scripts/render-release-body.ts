/**
 * render-release-body.ts — renders the Markdown body for a GitHub Release.
 *
 * Produces a clean Downloads table linking the 7 human-facing setup installers,
 * short Gatekeeper / SmartScreen notes, optional generated release notes, and
 * a collapsible <details> block listing auto-update / metadata files.
 *
 * CLI:
 *   tsx scripts/render-release-body.ts --tag <tag> [--repo <owner/repo>] [--version <semver>] [--notes-file <path>]
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

import { checkRepo, checkVersion, expectedAssets } from "./verify-release.ts";

export type RenderReleaseBodyInput = {
	version: string;
	tag: string;
	repo: string;
	generatedNotes?: string;
};

const DEFAULT_REPO = "david-moldovan/mlearn";

export function renderReleaseBody(
	input: RenderReleaseBodyInput,
): { ok: true; body: string } | { ok: false; errors: string[] } {
	const errors: string[] = [];
	const checkedVersion = checkVersion(input.version);
	if (!checkedVersion.ok) errors.push(...checkedVersion.errors);
	const checkedRepo = checkRepo(input.repo);
	if (!checkedRepo.ok) errors.push(...checkedRepo.errors);
	if (checkedVersion.ok && input.tag !== `v${checkedVersion.version}`) {
		errors.push(`tag ${input.tag} does not equal "v" + version ("v${checkedVersion.version}")`);
	}
	if (errors.length > 0 || !checkedVersion.ok || !checkedRepo.ok) {
		return { ok: false, errors };
	}

	const version = checkedVersion.version;
	const repo = checkedRepo.repo;
	const tag = input.tag;
	const expected = expectedAssets(version);
	const dl = (name: string) => `https://github.com/${repo}/releases/download/${tag}/${name}`;

	const downloadsSection = [
		"## Downloads",
		"",
		"Download and run the setup installer for your platform:",
		"",
		"| Platform | Architecture | Installer | Notes |",
		"| --- | --- | --- | --- |",
		`| **Windows** | x64 | [\`${expected.win.exe}\`](${dl(expected.win.exe)}) | Per-user NSIS setup |`,
		`| **macOS** | Apple Silicon (\`arm64\`) | [\`${expected.mac.dmgArm64}\`](${dl(expected.mac.dmgArm64)}) | Open and drag to Applications |`,
		`| **macOS** | Intel (\`x64\`) | [\`${expected.mac.dmgX64}\`](${dl(expected.mac.dmgX64)}) | Open and drag to Applications |`,
		`| **Linux** | x64 (Debian / Ubuntu) | [\`${expected.linux.deb}\`](${dl(expected.linux.deb)}) | Debian, Ubuntu, Mint, Pop!_OS |`,
		`| **Linux** | x64 (Fedora / RHEL / openSUSE) | [\`${expected.linux.rpm}\`](${dl(expected.linux.rpm)}) | Fedora, RHEL, Rocky, openSUSE |`,
		`| **Linux** | x64 (Arch) | [\`${expected.linux.pacman}\`](${dl(expected.linux.pacman)}) | Arch, Manjaro, EndeavourOS, CachyOS |`,
		`| **Linux** | x64 (Universal) | [\`${expected.linux.appImage}\`](${dl(expected.linux.appImage)}) | \`chmod +x\` and run directly |`,
		"",
		"- **macOS (ad-hoc signed):** If Gatekeeper blocks first launch, open **System Settings → Privacy & Security → Open Anyway**, or run `xattr -cr /Applications/mLearn.app`.",
		"- **Windows (unsigned):** If SmartScreen prompts, click **More info → Run anyway**.",
	].join("\n");

	const sections = [downloadsSection];

	const trimmedNotes = (input.generatedNotes ?? "").trim();
	if (trimmedNotes.length > 0) {
		sections.push(trimmedNotes.startsWith("## ") ? trimmedNotes : `## What's Changed\n\n${trimmedNotes}`);
	}

	const metadataSection = [
		"<details>",
		"<summary>Auto-update &amp; metadata files (you can ignore these when downloading manually)</summary>",
		"",
		"The remaining release assets are used automatically by in-app updates (`electron-updater`):",
		`- \`${expected.mac.zipArm64}\`, \`${expected.mac.zipX64}\` — macOS auto-updater payloads (Squirrel.Mac)`,
		"- `*.blockmap` — differential update maps",
		`- \`${expected.win.feed}\`, \`${expected.mac.feed}\`, \`${expected.linux.feed}\` — update feeds and SHA-512 checksums`,
		"",
		"</details>",
	].join("\n");

	sections.push(metadataSection);

	return { ok: true, body: `${sections.join("\n\n")}\n` };
}

function usage(): string {
	return "usage: render-release-body.ts --tag <tag> [--repo <owner/repo>] [--version <semver>] [--notes-file <path>]";
}

function main(argv: string[]): number {
	let tag: string | undefined;
	let repo = DEFAULT_REPO;
	let version: string | undefined;
	let notesFile: string | undefined;

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i]!;
		if (arg === "--tag") {
			tag = argv[++i];
			if (tag == null || tag === "") {
				console.error("ERROR: --tag needs a value");
				return 1;
			}
		} else if (arg === "--repo") {
			const value = argv[++i];
			if (value == null || value === "") {
				console.error("ERROR: --repo needs a value");
				return 1;
			}
			repo = value;
		} else if (arg === "--version") {
			version = argv[++i];
			if (version == null || version === "") {
				console.error("ERROR: --version needs a value");
				return 1;
			}
		} else if (arg === "--notes-file") {
			notesFile = argv[++i];
			if (notesFile == null || notesFile === "") {
				console.error("ERROR: --notes-file needs a value");
				return 1;
			}
		} else if (arg.startsWith("-")) {
			console.error(`ERROR: unknown option: ${arg}`);
			console.error(usage());
			return 1;
		} else {
			console.error(`ERROR: unexpected positional argument: ${arg}`);
			console.error(usage());
			return 1;
		}
	}

	if (tag == null) {
		console.error("ERROR: --tag is required");
		console.error(usage());
		return 1;
	}

	if (version == null) {
		try {
			const pkg = JSON.parse(fs.readFileSync("package.json", "utf8")) as { version?: unknown };
			if (typeof pkg.version !== "string") {
				console.error("ERROR: package.json has no string version");
				return 1;
			}
			version = pkg.version;
		} catch (error) {
			console.error(`ERROR: cannot read package.json: ${String(error)}`);
			return 1;
		}
	}

	let generatedNotes: string | undefined;
	if (notesFile != null) {
		try {
			generatedNotes = fs.readFileSync(notesFile, "utf8");
		} catch (error) {
			console.error(`ERROR: cannot read notes file ${notesFile}: ${String(error)}`);
			return 1;
		}
	}

	const rendered = renderReleaseBody({ version, tag, repo, generatedNotes });
	if (!rendered.ok) {
		for (const error of rendered.errors) console.error(`ERROR: ${error}`);
		return 1;
	}

	process.stdout.write(rendered.body);
	return 0;
}

const invokedAsCli = process.argv[1] != null && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedAsCli) process.exitCode = main(process.argv.slice(2));
