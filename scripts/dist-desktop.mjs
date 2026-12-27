#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const ALLOWED_TARGETS = {
	linux: ["AppImage", "deb", "rpm", "pacman"],
	win: ["nsis"],
	mac: ["dmg", "zip"],
};

const HOST_PLATFORM_MAP = {
	linux: "linux",
	win: "win32",
	mac: "darwin",
};

const HOST_OS_LABEL = {
	linux: "Linux",
	win: "Windows",
	mac: "macOS",
};

const INSTALLER_EXTENSIONS = [".exe", ".dmg", ".zip", ".AppImage", ".deb", ".rpm", ".pacman"];
const METADATA_EXTENSIONS = [".blockmap", ".yml", ".yaml"];

function printUsage() {
	console.log(`Usage: node scripts/dist-desktop.mjs <linux|win|mac> [--targets a,b] [--skip-smoke]

Options:
  --targets <csv>   Comma-separated installer targets for the platform.
                    Defaults:
                      linux: ${ALLOWED_TARGETS.linux.join(",")}
                      win:   ${ALLOWED_TARGETS.win.join(",")}
                      mac:   ${ALLOWED_TARGETS.mac.join(",")}
  --skip-smoke      Skip smoke-provider-runtime.mjs and smoke-server.mjs --electron
  -h, --help        Show this help message and exit
`);
}

function fail(message) {
	console.error(`Error: ${message}`);
	process.exit(1);
}

function parseArgs(argv) {
	let platform = null;
	let targetsRaw = null;
	let skipSmoke = false;

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];

		if (arg === "--help" || arg === "-h") {
			printUsage();
			process.exit(0);
		}

		if (arg === "--skip-smoke") {
			skipSmoke = true;
			continue;
		}

		if (arg === "--targets") {
			if (i + 1 >= argv.length) {
				fail("Missing value for --targets.");
			}
			targetsRaw = argv[++i];
			continue;
		}

		if (arg.startsWith("--targets=")) {
			targetsRaw = arg.slice("--targets=".length);
			continue;
		}

		if (arg.startsWith("-")) {
			fail(`Unknown flag "${arg}". Run with --help for usage.`);
		}

		if (platform === null) {
			platform = arg;
		} else {
			fail(`Unexpected extra positional argument "${arg}". Run with --help for usage.`);
		}
	}

	if (!platform) {
		printUsage();
		fail("Missing required platform argument (<linux|win|mac>).");
	}

	if (!(platform in ALLOWED_TARGETS)) {
		fail(`Invalid platform "${platform}". Valid platforms: ${Object.keys(ALLOWED_TARGETS).join(", ")}.`);
	}

	const allowed = ALLOWED_TARGETS[platform];
	let targets;

	if (targetsRaw === null) {
		targets = [...allowed];
	} else {
		const parsed = targetsRaw
			.split(",")
			.map((t) => t.trim())
			.filter((t) => t.length > 0);

		if (parsed.length === 0) {
			fail(`--targets cannot be empty. Valid targets for "${platform}": ${allowed.join(", ")}.`);
		}

		const invalid = parsed.filter((t) => !allowed.includes(t));
		if (invalid.length > 0) {
			fail(
				`Invalid target(s) for "${platform}": ${invalid.join(", ")}. Valid targets: ${allowed.join(", ")}.`
			);
		}

		targets = parsed;
	}

	return { platform, targets, skipSmoke };
}

function hasExecutableInPath(cmd) {
	const pathValue = process.env.PATH || "";
	const dirs = pathValue.split(path.delimiter).filter(Boolean);

	for (const dir of dirs) {
		const candidate = path.join(dir, cmd);
		try {
			fs.accessSync(candidate, fs.constants.X_OK);
			return true;
		} catch {
			// continue searching
		}
	}

	return false;
}

function checkLinuxPreflight(targets) {
	const required = [];
	if (targets.includes("rpm")) {
		required.push("rpmbuild");
	}
	if (targets.includes("pacman")) {
		required.push("bsdtar", "xz");
	}

	const missing = required.filter((cmd) => !hasExecutableInPath(cmd));
	if (missing.length > 0) {
		console.error(`Error: Missing required Linux packaging tool(s): ${missing.join(", ")}`);
		console.error("Install them with:");
		console.error("  sudo apt-get install -y rpm xz-utils libarchive-tools");
		console.error("Or build a subset locally with:");
		console.error("  npm run desktop:dist:linux -- --targets AppImage,deb");
		process.exit(1);
	}
}

function checkResult(label, result) {
	if (result.error) {
		console.error(`Error running ${label}: ${result.error.message}`);
		process.exit(1);
	}
	if (result.status !== 0) {
		process.exit(result.status ?? 1);
	}
}

function runNpm(args, env) {
	let result;
	if (process.env.npm_execpath) {
		result = spawnSync(process.execPath, [process.env.npm_execpath, ...args], {
			cwd: repoRoot,
			env,
			stdio: "inherit",
		});
	} else if (process.platform === "win32") {
		result = spawnSync("npm.cmd", args, {
			cwd: repoRoot,
			env,
			stdio: "inherit",
			shell: true,
		});
	} else {
		result = spawnSync("npm", args, {
			cwd: repoRoot,
			env,
			stdio: "inherit",
		});
	}
	checkResult(`npm ${args.join(" ")}`, result);
}

function runNode(args, env) {
	const result = spawnSync(process.execPath, args, {
		cwd: repoRoot,
		env,
		stdio: "inherit",
	});
	checkResult(`node ${args.join(" ")}`, result);
}

function runElectronBuilder(args, env) {
	const ebCli = createRequire(import.meta.url).resolve("electron-builder/cli.js");
	const result = spawnSync(process.execPath, [ebCli, ...args], {
		cwd: repoRoot,
		env,
		stdio: "inherit",
	});
	checkResult(`electron-builder ${args.join(" ")}`, result);
}

function formatMB(bytes) {
	return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function printArtifactSummary(distDir) {
	if (!fs.existsSync(distDir)) {
		console.log("\nNo dist/ directory found.");
		return;
	}

	const entries = fs.readdirSync(distDir, { withFileTypes: true }).filter((entry) => entry.isFile());
	const installers = [];
	const metadata = [];

	for (const entry of entries) {
		const name = entry.name;
		if (INSTALLER_EXTENSIONS.some((ext) => name.endsWith(ext))) {
			const stat = fs.statSync(path.join(distDir, name));
			installers.push({ name, size: stat.size });
		} else if (METADATA_EXTENSIONS.some((ext) => name.endsWith(ext))) {
			metadata.push(name);
		}
	}

	console.log("\n=== Build Artifacts Summary ===");
	if (installers.length > 0) {
		console.log("Installers:");
		for (const item of installers) {
			console.log(`  - ${item.name} (${formatMB(item.size)})`);
		}
	} else {
		console.log("Installers: (none found)");
	}

	if (metadata.length > 0) {
		console.log("Metadata:");
		for (const name of metadata) {
			console.log(`  - ${name}`);
		}
	}
}

function main() {
	const { platform, targets, skipSmoke } = parseArgs(process.argv.slice(2));

	const expectedHostPlatform = HOST_PLATFORM_MAP[platform];
	if (process.platform !== expectedHostPlatform) {
		fail(
			`Cannot build "${platform}" installers on "${process.platform}". Run this script on ${HOST_OS_LABEL[platform]} or use GitHub Actions.`
		);
	}

	if (platform === "linux") {
		checkLinuxPreflight(targets);
	}

	// Clean build directories
	const rmOpts = { recursive: true, force: true, maxRetries: 3, retryDelay: 200 };
	for (const rel of [".next/standalone", "dist"]) {
		const fullPath = path.join(repoRoot, rel);
		console.log(`Cleaning ${rel}...`);
		fs.rmSync(fullPath, rmOpts);
	}

	// Preserve existing NODE_OPTIONS and ensure --max-old-space-size is set
	const env = { ...process.env };
	if (!env.NODE_OPTIONS || !env.NODE_OPTIONS.includes("--max-old-space-size")) {
		env.NODE_OPTIONS = env.NODE_OPTIONS
			? `${env.NODE_OPTIONS} --max-old-space-size=4096`
			: "--max-old-space-size=4096";
	}

	// Build pipeline
	runNpm(["run", "build"], env);

	if (!skipSmoke) {
		runNode(["scripts/smoke-provider-runtime.mjs"], env);
	}

	runNode(["scripts/build-server.mjs"], env);

	if (!skipSmoke) {
		runNode(["scripts/smoke-server.mjs", "--electron"], env);
	}

	if (platform === "linux") {
		runElectronBuilder(["--linux", ...targets, "--x64", "--publish", "never"], env);
	} else if (platform === "win") {
		runElectronBuilder(["--win", ...targets, "--x64", "--publish", "never"], env);
	} else if (platform === "mac") {
		const macArch = process.arch === "arm64" ? "--arm64" : "--x64";
		runElectronBuilder(
			[
				"--mac",
				...targets,
				macArch,
				"--publish",
				"never",
				"-c.mac.notarize=false",
				"-c.mac.icon=build/icon.icns",
			],
			{ ...env, CSC_IDENTITY_AUTO_DISCOVERY: "false" }
		);
	}

	printArtifactSummary(path.join(repoRoot, "dist"));
}

main();
