/**
 * Unit and CLI tests for scripts/merge-mac-feeds.mjs (offline).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

import { mergeMacFeeds } from "../scripts/merge-mac-feeds.mjs";

const require = createRequire(import.meta.url);
const yaml = require("js-yaml") as { load(source: string): Record<string, any> };
const repoRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const script = path.join(repoRoot, "scripts", "merge-mac-feeds.mjs");

const sha512 = (seed: string) => Buffer.from(seed.padEnd(64, "0")).toString("base64");

function makeFeed(
	version: string,
	files: Array<{ url: string; size?: number; sha512?: string }>,
	releaseDate = "2026-10-13T09:00:00.000Z",
) {
	const lines = [`version: ${version}`, "files:"];
	for (const entry of files) {
		lines.push(
			`  - url: ${entry.url}`,
			`    sha512: ${entry.sha512 ?? sha512(entry.url)}`,
			`    size: ${entry.size ?? 12345}`,
		);
	}
	const first = files[0]!;
	lines.push(
		`path: ${first.url}`,
		`sha512: ${first.sha512 ?? sha512(first.url)}`,
		`releaseDate: '${releaseDate}'`,
	);
	return `${lines.join("\n")}\n`;
}

describe("mergeMacFeeds", () => {
	it("merges arm64 and x64 feeds in deterministic order with arm64 zip as top-level path/sha512", () => {
		const arm64Zip = "mLearn-1.0.0-arm64-mac.zip";
		const arm64Dmg = "mLearn-1.0.0-arm64.dmg";
		const x64Zip = "mLearn-1.0.0-x64-mac.zip";
		const x64Dmg = "mLearn-1.0.0-x64.dmg";

		// Intentionally put dmg before zip in inputs to verify sorting.
		const arm64Yaml = makeFeed("1.0.0", [{ url: arm64Dmg, size: 200 }, { url: arm64Zip, size: 100 }], "2026-10-13T09:00:00.000Z");
		const x64Yaml = makeFeed("1.0.0", [{ url: x64Dmg, size: 400 }, { url: x64Zip, size: 300 }], "2026-10-13T10:30:00.000Z");

		const merged = yaml.load(mergeMacFeeds(arm64Yaml, x64Yaml));
		assert.equal(merged.version, "1.0.0");
		assert.deepEqual(
			merged.files.map((f: { url: string }) => f.url),
			[arm64Zip, x64Zip, arm64Dmg, x64Dmg],
		);
		assert.equal(merged.path, arm64Zip);
		assert.equal(merged.sha512, sha512(arm64Zip));
		assert.equal(merged.releaseDate, "2026-10-13T10:30:00.000Z");
	});

	it("picks the newer releaseDate when arm64 is newer than x64", () => {
		const arm64Yaml = makeFeed(
			"1.0.0",
			[{ url: "mLearn-1.0.0-arm64-mac.zip" }, { url: "mLearn-1.0.0-arm64.dmg" }],
			"2026-11-01T12:00:00.000Z",
		);
		const x64Yaml = makeFeed(
			"1.0.0",
			[{ url: "mLearn-1.0.0-x64-mac.zip" }, { url: "mLearn-1.0.0-x64.dmg" }],
			"2026-10-01T12:00:00.000Z",
		);
		const merged = yaml.load(mergeMacFeeds(arm64Yaml, x64Yaml));
		assert.equal(merged.releaseDate, "2026-11-01T12:00:00.000Z");
	});

	it("refuses version mismatch between arm64 and x64 feeds", () => {
		const arm64Yaml = makeFeed("1.0.0", [{ url: "mLearn-1.0.0-arm64-mac.zip" }, { url: "mLearn-1.0.0-arm64.dmg" }]);
		const x64Yaml = makeFeed("1.0.1", [{ url: "mLearn-1.0.1-x64-mac.zip" }, { url: "mLearn-1.0.1-x64.dmg" }]);
		assert.throws(() => mergeMacFeeds(arm64Yaml, x64Yaml), /version mismatch/);
	});

	it("refuses missing required arm64/x64 zip or dmg entries", () => {
		const arm64Full = makeFeed("1.0.0", [{ url: "mLearn-1.0.0-arm64-mac.zip" }, { url: "mLearn-1.0.0-arm64.dmg" }]);
		const x64Full = makeFeed("1.0.0", [{ url: "mLearn-1.0.0-x64-mac.zip" }, { url: "mLearn-1.0.0-x64.dmg" }]);

		assert.throws(
			() => mergeMacFeeds(makeFeed("1.0.0", [{ url: "mLearn-1.0.0-arm64.dmg" }]), x64Full),
			/missing required arm64 \.zip/,
		);
		assert.throws(
			() => mergeMacFeeds(arm64Full, makeFeed("1.0.0", [{ url: "mLearn-1.0.0-x64.dmg" }])),
			/missing required x64 \.zip/,
		);
		assert.throws(
			() => mergeMacFeeds(makeFeed("1.0.0", [{ url: "mLearn-1.0.0-arm64-mac.zip" }]), x64Full),
			/missing required arm64 \.dmg/,
		);
		assert.throws(
			() => mergeMacFeeds(arm64Full, makeFeed("1.0.0", [{ url: "mLearn-1.0.0-x64-mac.zip" }])),
			/missing required x64 \.dmg/,
		);
	});

	it("refuses duplicate urls", () => {
		const arm64Yaml = makeFeed("1.0.0", [
			{ url: "mLearn-1.0.0-arm64-mac.zip" },
			{ url: "mLearn-1.0.0-arm64.dmg" },
		]);
		const x64Yaml = makeFeed("1.0.0", [
			{ url: "mLearn-1.0.0-arm64-mac.zip" },
			{ url: "mLearn-1.0.0-x64-mac.zip" },
			{ url: "mLearn-1.0.0-x64.dmg" },
		]);
		assert.throws(() => mergeMacFeeds(arm64Yaml, x64Yaml), /duplicate file url/);
	});

	it("refuses invalid YAML, non-object feeds, empty version, and malformed files[] entries", () => {
		const valid = makeFeed("1.0.0", [{ url: "mLearn-1.0.0-x64-mac.zip" }, { url: "mLearn-1.0.0-x64.dmg" }]);
		assert.throws(() => mergeMacFeeds("\tversion: [unclosed", valid), /failed to parse YAML/);
		assert.throws(() => mergeMacFeeds("- just\n- a\n- list\n", valid), /must be a YAML mapping/);
		assert.throws(() => mergeMacFeeds("version: ''\nfiles: []\n", valid), /version must be a non-empty string/);
		assert.throws(() => mergeMacFeeds("version: 1.0.0\nfiles: []\n", valid), /files\[\] must be a non-empty array/);
		assert.throws(
			() => mergeMacFeeds("version: 1.0.0\nfiles:\n  - url: mLearn-1.0.0-arm64-mac.zip\n    sha512: abc\n    size: 0\n", valid),
			/size must be a positive integer/,
		);
	});

	it("CLI merges input files into output path and creates parent directories", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mlearn-merge-feeds-"));
		try {
			const arm64Path = path.join(dir, "arm64.yml");
			const x64Path = path.join(dir, "x64.yml");
			const outPath = path.join(dir, "nested", "latest-mac.yml");
			fs.writeFileSync(
				arm64Path,
				makeFeed("2.0.0", [{ url: "mLearn-2.0.0-arm64-mac.zip" }, { url: "mLearn-2.0.0-arm64.dmg" }]),
			);
			fs.writeFileSync(
				x64Path,
				makeFeed("2.0.0", [{ url: "mLearn-2.0.0-x64-mac.zip" }, { url: "mLearn-2.0.0-x64.dmg" }]),
			);
			const result = spawnSync(process.execPath, [script, arm64Path, x64Path, outPath], { encoding: "utf8" });
			assert.equal(result.status, 0, result.stderr);
			const merged = yaml.load(fs.readFileSync(outPath, "utf8"));
			assert.equal(merged.version, "2.0.0");
			assert.deepEqual(
				merged.files.map((f: { url: string }) => f.url),
				[
					"mLearn-2.0.0-arm64-mac.zip",
					"mLearn-2.0.0-x64-mac.zip",
					"mLearn-2.0.0-arm64.dmg",
					"mLearn-2.0.0-x64.dmg",
				],
			);
			const badArgs = spawnSync(process.execPath, [script], { encoding: "utf8" });
			assert.equal(badArgs.status, 1);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});
