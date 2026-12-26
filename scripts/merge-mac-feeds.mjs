/**
 * merge-mac-feeds.mjs — deterministic multi-arch macOS update feed merger.
 *
 * Merges the arm64 and x64 `latest-mac.yml` feeds produced by separate
 * electron-builder runners into a single `latest-mac.yml` for GitHub Releases.
 *
 * Ordering contract:
 *   files[0] = arm64 .zip  (backed by top-level path/sha512)
 *   files[1] = x64   .zip
 *   files[2] = arm64 .dmg
 *   files[3] = x64   .dmg
 *
 * Usage:
 *   node scripts/merge-mac-feeds.mjs <arm64-yml> <x64-yml> <out-yml>
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const yaml = require("js-yaml");

function isPlainObject(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseFeed(source, label) {
	let parsed;
	try {
		parsed = yaml.load(source);
	} catch (error) {
		throw new Error(`${label}: failed to parse YAML (${String(error)})`);
	}
	if (!isPlainObject(parsed)) {
		throw new Error(`${label}: top level must be a YAML mapping`);
	}
	if (typeof parsed.version !== "string" || parsed.version.trim() === "") {
		throw new Error(`${label}: version must be a non-empty string`);
	}
	if (!Array.isArray(parsed.files) || parsed.files.length === 0) {
		throw new Error(`${label}: files[] must be a non-empty array`);
	}
	const files = parsed.files.map((entry, index) => {
		if (!isPlainObject(entry)) {
			throw new Error(`${label}: files[${index}] must be a mapping`);
		}
		if (typeof entry.url !== "string" || entry.url.trim() === "") {
			throw new Error(`${label}: files[${index}].url must be a non-empty string`);
		}
		if (typeof entry.sha512 !== "string" || entry.sha512.trim() === "") {
			throw new Error(`${label}: files[${index}].sha512 must be a non-empty string`);
		}
		if (typeof entry.size !== "number" || !Number.isInteger(entry.size) || entry.size <= 0) {
			throw new Error(`${label}: files[${index}].size must be a positive integer`);
		}
		return { ...entry };
	});
	return {
		version: parsed.version,
		releaseDate: typeof parsed.releaseDate === "string" && parsed.releaseDate.trim() !== ""
			? parsed.releaseDate
			: undefined,
		files,
	};
}

function classifySlot(url) {
	if (/-arm64(?:-mac)?\.zip$/.test(url)) return "arm64Zip";
	if (/-x64(?:-mac)?\.zip$/.test(url)) return "x64Zip";
	if (/-arm64\.dmg$/.test(url)) return "arm64Dmg";
	if (/-x64\.dmg$/.test(url)) return "x64Dmg";
	return null;
}

function pickNewerReleaseDate(a, b) {
	if (a == null && b == null) return undefined;
	if (a == null) return b;
	if (b == null) return a;
	const ta = Date.parse(a);
	const tb = Date.parse(b);
	if (Number.isNaN(ta) && Number.isNaN(tb)) return a >= b ? a : b;
	if (Number.isNaN(ta)) return b;
	if (Number.isNaN(tb)) return a;
	return tb > ta ? b : a;
}

/**
 * Pure merger: accepts raw YAML text for the arm64 and x64 macOS feeds and
 * returns the merged YAML document string.
 */
export function mergeMacFeeds(arm64Yaml, x64Yaml) {
	const arm64 = parseFeed(arm64Yaml, "arm64 feed");
	const x64 = parseFeed(x64Yaml, "x64 feed");

	if (arm64.version !== x64.version) {
		throw new Error(`version mismatch: arm64 has "${arm64.version}", x64 has "${x64.version}"`);
	}

	const seenUrls = new Set();
	const slots = {
		arm64Zip: null,
		x64Zip: null,
		arm64Dmg: null,
		x64Dmg: null,
	};

	for (const entry of [...arm64.files, ...x64.files]) {
		if (seenUrls.has(entry.url)) {
			throw new Error(`duplicate file url: "${entry.url}"`);
		}
		seenUrls.add(entry.url);

		const slot = classifySlot(entry.url);
		if (slot == null) {
			throw new Error(`unrecognized macOS artifact url: "${entry.url}"`);
		}
		if (slots[slot] != null) {
			throw new Error(`duplicate entry for slot ${slot}: "${entry.url}" and "${slots[slot].url}"`);
		}
		slots[slot] = entry;
	}

	const requiredOrder = [
		["arm64Zip", "arm64 .zip"],
		["x64Zip", "x64 .zip"],
		["arm64Dmg", "arm64 .dmg"],
		["x64Dmg", "x64 .dmg"],
	];
	for (const [key, label] of requiredOrder) {
		if (slots[key] == null) {
			throw new Error(`missing required ${label} entry in merged macOS feed`);
		}
	}

	const files = [slots.arm64Zip, slots.x64Zip, slots.arm64Dmg, slots.x64Dmg];
	const releaseDate = pickNewerReleaseDate(arm64.releaseDate, x64.releaseDate);
	const merged = {
		version: arm64.version,
		files,
		path: files[0].url,
		sha512: files[0].sha512,
		...(releaseDate != null ? { releaseDate } : {}),
	};

	return yaml.dump(merged, { lineWidth: -1, noRefs: true });
}

function main(argv) {
	if (argv.length !== 3) {
		console.error("usage: node scripts/merge-mac-feeds.mjs <arm64-yml> <x64-yml> <out-yml>");
		return 1;
	}
	const [arm64Path, x64Path, outPath] = argv;
	try {
		const arm64Yaml = fs.readFileSync(arm64Path, "utf8");
		const x64Yaml = fs.readFileSync(x64Path, "utf8");
		const merged = mergeMacFeeds(arm64Yaml, x64Yaml);
		fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
		fs.writeFileSync(outPath, merged, "utf8");
		return 0;
	} catch (error) {
		console.error(`ERROR: ${error instanceof Error ? error.message : String(error)}`);
		return 1;
	}
}

const invokedAsCli = process.argv[1] != null && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedAsCli) process.exitCode = main(process.argv.slice(2));
