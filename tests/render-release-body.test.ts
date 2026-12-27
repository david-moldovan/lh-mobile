/**
 * Unit and CLI tests for scripts/render-release-body.ts.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

import { renderReleaseBody } from "../scripts/render-release-body.ts";
import { expectedAssets, userFacingInstallers, verifyReleaseBody } from "../scripts/verify-release.ts";

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const script = path.join(repoRoot, "scripts", "render-release-body.ts");
const tsxImport = require.resolve("tsx");
const VERSION = "0.2.0";
const TAG = `v${VERSION}`;
const REPO = "david-moldovan/mlearn";

describe("renderReleaseBody", () => {
	it("links all 7 user-facing installers and passes verifyReleaseBody", () => {
		const result = renderReleaseBody({ version: VERSION, tag: TAG, repo: REPO });
		assert.ok(result.ok);

		const expected = expectedAssets(VERSION);
		for (const name of userFacingInstallers(expected)) {
			const url = `https://github.com/${REPO}/releases/download/${TAG}/${name}`;
			assert.ok(result.body.includes(`](${url})`), `missing direct link for ${name}`);
		}

		const verified = verifyReleaseBody(
			{ id: 1, tag_name: TAG, draft: true, body: result.body, assets: [] },
			expected,
			TAG,
			REPO,
		);
		assert.ok(verified.ok);
	});

	it("includes the 2-bullet Gatekeeper and SmartScreen note", () => {
		const result = renderReleaseBody({ version: VERSION, tag: TAG, repo: REPO });
		assert.ok(result.ok);
		assert.ok(result.body.includes("- **macOS (ad-hoc signed):**"));
		assert.ok(result.body.includes("xattr -cr /Applications/mLearn.app"));
		assert.ok(result.body.includes("- **Windows (unsigned):**"));
		assert.ok(result.body.includes("**More info → Run anyway**"));
	});

	it("keeps updater zips, blockmaps, and feeds inside <details> and out of ## Downloads", () => {
		const result = renderReleaseBody({ version: VERSION, tag: TAG, repo: REPO });
		assert.ok(result.ok);

		const detailsStart = result.body.indexOf("<details>");
		assert.ok(detailsStart > 0);
		const downloadsPart = result.body.slice(0, detailsStart);
		const detailsPart = result.body.slice(detailsStart);
		const expected = expectedAssets(VERSION);

		for (const file of [
			expected.mac.zipArm64,
			expected.mac.zipX64,
			"*.blockmap",
			expected.win.feed,
			expected.mac.feed,
			expected.linux.feed,
		]) {
			assert.ok(!downloadsPart.includes(file), `${file} must not appear in Downloads section`);
			assert.ok(detailsPart.includes(file), `${file} must appear in <details> section`);
		}
	});

	it("handles generatedNotes with heading, without heading, and when empty or omitted", () => {
		const withHeading = renderReleaseBody({
			version: VERSION,
			tag: TAG,
			repo: REPO,
			generatedNotes: "## What's Changed\n* Fix bug\n",
		});
		assert.ok(withHeading.ok);
		assert.equal(withHeading.body.match(/## What's Changed/g)?.length, 1);
		assert.ok(withHeading.body.includes("* Fix bug"));

		const withoutHeading = renderReleaseBody({
			version: VERSION,
			tag: TAG,
			repo: REPO,
			generatedNotes: "* Add feature",
		});
		assert.ok(withoutHeading.ok);
		assert.equal(withoutHeading.body.match(/## What's Changed/g)?.length, 1);
		assert.ok(withoutHeading.body.includes("## What's Changed\n\n* Add feature"));

		for (const empty of [undefined, "", "   \n\t  "]) {
			const res = renderReleaseBody({ version: VERSION, tag: TAG, repo: REPO, generatedNotes: empty });
			assert.ok(res.ok);
			assert.ok(!res.body.includes("## What's Changed"));
		}
	});

	it("rejects invalid semver, invalid repo, and tag/version mismatch", () => {
		assert.ok(!renderReleaseBody({ version: "0.2", tag: "v0.2", repo: REPO }).ok);
		assert.ok(!renderReleaseBody({ version: VERSION, tag: TAG, repo: "not-a-repo" }).ok);
		assert.ok(!renderReleaseBody({ version: VERSION, tag: "v0.2.1", repo: REPO }).ok);
	});
});

describe("render-release-body CLI", () => {
	function runCli(args: string[]) {
		return spawnSync(process.execPath, ["--import", tsxImport, script, ...args], {
			cwd: repoRoot,
			encoding: "utf8",
		});
	}

	it("succeeds with --tag, --version, and populated or empty --notes-file", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mlearn-release-body-"));
		try {
			const notesPath = path.join(dir, "notes.md");
			fs.writeFileSync(notesPath, "## What's Changed\n* Shipped\n");
			const populated = runCli(["--tag", TAG, "--version", VERSION, "--notes-file", notesPath]);
			assert.equal(populated.status, 0, populated.stderr);
			assert.ok(populated.stdout.includes("## Downloads"));
			assert.ok(populated.stdout.includes("* Shipped"));

			const emptyPath = path.join(dir, "empty.md");
			fs.writeFileSync(emptyPath, "");
			const empty = runCli(["--tag", TAG, "--version", VERSION, "--notes-file", emptyPath]);
			assert.equal(empty.status, 0, empty.stderr);
			assert.ok(empty.stdout.includes("## Downloads"));
			assert.ok(!empty.stdout.includes("## What's Changed"));
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("fails closed when --notes-file does not exist", () => {
		const missing = path.join(os.tmpdir(), "mlearn-nonexistent-notes-file.md");
		const res = runCli(["--tag", TAG, "--version", VERSION, "--notes-file", missing]);
		assert.equal(res.status, 1);
		assert.ok(res.stderr.includes("cannot read notes file"));
	});

	it("fails closed on unknown flag or unexpected positional argument", () => {
		const unknown = runCli(["--tag", TAG, "--version", VERSION, "--unknown"]);
		assert.equal(unknown.status, 1);
		assert.ok(unknown.stderr.includes("unknown option: --unknown"));

		const positional = runCli(["--tag", TAG, "--version", VERSION, "extra"]);
		assert.equal(positional.status, 1);
		assert.ok(positional.stderr.includes("unexpected positional argument: extra"));
	});
});
