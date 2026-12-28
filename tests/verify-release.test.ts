/**
 * The final release gate (scripts/verify-release.ts) — pure-function tests
 * plus CLI end-to-end runs, all offline against fixtures.
 * 17 assets: mac arm64+x64 dmg/zip + blockmaps, win NSIS exe + blockmap,
 * linux AppImage/deb/rpm/pacman, and the three latest*.yml feeds.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

import {
	checkRepo, checkVersion, expectedAssets, feedExpectations, isPlainAssetName, normalizeReleasePages,
	parseReleases, selectDraft, userFacingInstallers, verifyAssets, verifyConfigAssumptions,
	verifyMetadataFiles, verifyReleaseBody,
	type ReleaseAsset, type ReleaseRecord,
} from "../scripts/verify-release.ts";
import { renderReleaseBody } from "../scripts/render-release-body.ts";

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const script = path.join(repoRoot, "scripts", "verify-release.ts");
const VERSION = "0.2.0";
const TAG = `v${VERSION}`;

/** A base64-looking sha512 (the gate checks shape, not the actual digest). */
const sha512 = (seed: string) => Buffer.from(seed.padEnd(64, "0")).toString("base64");

function asset(id: number, name: string, overrides: Partial<ReleaseAsset> = {}): ReleaseAsset {
	return { id, name, size: 5000, state: "uploaded", ...overrides };
}

/** The complete, healthy 17-asset draft for a version. */
function healthyRelease(version: string, tagForm: "v" | "bare" = "v"): ReleaseRecord {
	const e = expectedAssets(version);
	return {
		id: 42,
		tag_name: tagForm === "v" ? `v${version}` : version,
		draft: true,
		assets: e.files.map((name, index) => asset(1000 + index, name)),
	};
}

/** The three update feeds as produced by electron-builder + merge-mac-feeds.mjs. */
function healthyFeeds(version: string, release: ReleaseRecord): Record<string, string> {
	const byName = new Map(release.assets.map((entry) => [entry.name, entry]));
	const feeds: Record<string, string> = {};
	for (const expectation of feedExpectations(expectedAssets(version))) {
		const files = expectation.urls.map((url) => {
			const found = byName.get(url);
			assert.ok(found, `fixture needs ${url}`);
			return `  - url: ${url}\n    sha512: ${sha512(url)}\n    size: ${found.size}\n`;
		});
		const first = expectation.urls[0]!;
		feeds[expectation.file] =
			`version: ${version}\nfiles:\n${files.join("")}` +
			`path: ${first}\nsha512: ${sha512(first)}\nreleaseDate: '2026-10-13T09:37:13.265Z'\n`;
	}
	return feeds;
}

describe("release gate — expected asset inventory", () => {
	it("is exactly the 17 verified builder outputs for the version", () => {
		assert.deepEqual(expectedAssets(VERSION).files, [
			"mLearn-0.2.0-arm64.dmg",
			"mLearn-0.2.0-arm64-mac.zip",
			"mLearn-0.2.0-x64.dmg",
			"mLearn-0.2.0-x64-mac.zip",
			"mLearn-0.2.0-x64-setup.exe",
			"mLearn-0.2.0-x86_64.AppImage",
			"mLearn-0.2.0-amd64.deb",
			"mLearn-0.2.0-x86_64.rpm",
			"mLearn-0.2.0-x64.pacman",
			"mLearn-0.2.0-arm64.dmg.blockmap",
			"mLearn-0.2.0-arm64-mac.zip.blockmap",
			"mLearn-0.2.0-x64.dmg.blockmap",
			"mLearn-0.2.0-x64-mac.zip.blockmap",
			"mLearn-0.2.0-x64-setup.exe.blockmap",
			"latest-mac.yml",
			"latest.yml",
			"latest-linux.yml",
		]);
	});

	it("accepts plain semver versions and nothing else", () => {
		assert.ok(checkVersion("1.2.3").ok);
		assert.ok(checkVersion("1.2.3-beta.1").ok);
		assert.ok(!checkVersion("1.2").ok);
		assert.ok(!checkVersion("0.2.0 ; rm -rf").ok);
		assert.ok(!checkVersion(undefined).ok);
	});
});

describe("release gate — release-list parsing", () => {
	it("flattens gh --paginate --slurp pages and accepts a plain array", () => {
		const release = healthyRelease(VERSION);
		const paged = normalizeReleasePages([[release], [], [release]]);
		assert.ok(paged.ok);
		assert.deepEqual(paged.releases, [release, release]);
		const plain = normalizeReleasePages([release]);
		assert.ok(plain.ok);
		assert.deepEqual(plain.releases, [release]);
	});

	it("fails closed on a non-array document", () => {
		assert.ok(!normalizeReleasePages({ message: "Bad credentials" }).ok);
	});

	it("rejects malformed release entries and assets", () => {
		const bad = [{ id: 1, tag_name: "v0.2.0", draft: "yes", assets: [] }];
		assert.ok(!parseReleases(bad).ok);
		const badAssets = [{ id: 1, tag_name: "v0.2.0", draft: true, assets: [{ id: 1, name: "x", size: 1, state: "" }] }];
		assert.ok(!parseReleases(badAssets).ok);
		assert.ok(parseReleases([healthyRelease(VERSION)]).ok);
	});

	it("accepts string, null, or omitted body and rejects non-string/non-null body", () => {
		const base = healthyRelease(VERSION);
		assert.ok(parseReleases([{ ...base, body: "notes" }]).ok);
		assert.ok(parseReleases([{ ...base, body: null }]).ok);
		const withoutBody = { ...base };
		delete (withoutBody as Record<string, unknown>).body;
		assert.ok(parseReleases([withoutBody]).ok);
		assert.ok(!parseReleases([{ ...base, body: 123 }]).ok);
		assert.ok(!parseReleases([{ ...base, body: {} }]).ok);
	});
});

describe("release gate — release body verification", () => {
	const REPO = "david-moldovan/mlearn";

	it("userFacingInstallers returns the exact 7 setup filenames", () => {
		assert.deepEqual(userFacingInstallers(expectedAssets(VERSION)), [
			"mLearn-0.2.0-x64-setup.exe",
			"mLearn-0.2.0-arm64.dmg",
			"mLearn-0.2.0-x64.dmg",
			"mLearn-0.2.0-amd64.deb",
			"mLearn-0.2.0-x86_64.rpm",
			"mLearn-0.2.0-x64.pacman",
			"mLearn-0.2.0-x86_64.AppImage",
		]);
	});

	it("checkRepo accepts owner/repo and rejects malformed repo strings", () => {
		assert.ok(checkRepo(REPO).ok);
		for (const bad of ["no-slash", "a/b/c", "bad repo/x", "", "/repo", "owner/"]) {
			assert.ok(!checkRepo(bad).ok, bad);
		}
	});

	it("passes for a release whose body comes from renderReleaseBody", () => {
		const rendered = renderReleaseBody({ version: VERSION, tag: TAG, repo: REPO });
		assert.ok(rendered.ok);
		const release = {
			...healthyRelease(VERSION),
			body: rendered.body,
		};
		const verdict = verifyReleaseBody(release, expectedAssets(VERSION), TAG, REPO);
		assert.ok(verdict.ok, JSON.stringify(verdict, null, 2));
	});

	it("fails when body is undefined, null, or whitespace-only", () => {
		const expected = expectedAssets(VERSION);
		for (const body of [undefined, null, "", "   \n\t  "]) {
			const release: ReleaseRecord = { ...healthyRelease(VERSION), body: body as string | null | undefined };
			assert.equal(verifyReleaseBody(release, expected, TAG, REPO).ok, false);
		}
	});

	it("fails on .blockmap prefix collision", () => {
		const rendered = renderReleaseBody({ version: VERSION, tag: TAG, repo: REPO });
		assert.ok(rendered.ok);
		const collidingBody = rendered.body
			.replaceAll("mLearn-0.2.0-x64-setup.exe", "mLearn-0.2.0-x64-setup.exe.blockmap")
			.replaceAll("mLearn-0.2.0-arm64.dmg", "mLearn-0.2.0-arm64.dmg.blockmap");
		const release: ReleaseRecord = { ...healthyRelease(VERSION), body: collidingBody };
		const verdict = verifyReleaseBody(release, expectedAssets(VERSION), TAG, REPO);
		assert.equal(verdict.ok, false);
	});

	it("fails when an installer link is missing or points to the wrong repo or tag", () => {
		const expected = expectedAssets(VERSION);
		const rendered = renderReleaseBody({ version: VERSION, tag: TAG, repo: REPO });
		assert.ok(rendered.ok);
		const baseBody = rendered.body;

		const missing = baseBody.replaceAll("mLearn-0.2.0-amd64.deb", "removed");
		assert.equal(verifyReleaseBody({ ...healthyRelease(VERSION), body: missing }, expected, TAG, REPO).ok, false);

		const wrongRepo = baseBody.replaceAll(REPO, "other-owner/other-repo");
		assert.equal(verifyReleaseBody({ ...healthyRelease(VERSION), body: wrongRepo }, expected, TAG, REPO).ok, false);

		const wrongTag = baseBody.replaceAll(`/releases/download/${TAG}/`, "/releases/download/v0.1.9/");
		assert.equal(verifyReleaseBody({ ...healthyRelease(VERSION), body: wrongTag }, expected, TAG, REPO).ok, false);
	});
});

describe("release gate — draft selection (fail-closed, existing tag matching)", () => {
	it("selects the single draft carrying the v-tag", () => {
		const selection = selectDraft([healthyRelease(VERSION)], TAG, VERSION);
		assert.ok(selection.ok && selection.release.id === 42 && selection.warnings.length === 0);
	});

	it("still matches the legacy unprefixed tag form but reports the hazard", () => {
		const selection = selectDraft([healthyRelease(VERSION, "bare")], TAG, VERSION);
		assert.ok(selection.ok);
		assert.equal(selection.warnings.length, 1);
		assert.match(selection.warnings[0]!, /unprefixed tag "0.2.0"/);
		assert.match(selection.warnings[0]!, /SECOND draft/);
	});

	it("fails when nothing matches", () => {
		const selection = selectDraft([healthyRelease("0.1.0")], TAG, VERSION);
		assert.ok(!selection.ok);
		assert.match(selection.errors.join("\n"), /no release matches/);
	});

	it("fails when the match is already published — never modifies it", () => {
		const published = { ...healthyRelease(VERSION), draft: false };
		const selection = selectDraft([published], TAG, VERSION);
		assert.ok(!selection.ok);
		assert.match(selection.errors.join("\n"), /already published/);
	});

	it("fails on ambiguous v-tag + bare-version drafts", () => {
		const selection = selectDraft([healthyRelease(VERSION), healthyRelease(VERSION, "bare")], TAG, VERSION);
		assert.ok(!selection.ok);
		assert.match(selection.errors.join("\n"), /2 releases match/);
	});
});

describe("release gate — packaging-config drift guard", () => {
	const yaml = require("js-yaml") as { load(source: string): unknown };
	const realConfig = yaml.load(fs.readFileSync(path.join(repoRoot, "electron-builder.yml"), "utf8"));
	const realPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));

	it("accepts the repository's real configuration", () => {
		const verdict = verifyConfigAssumptions(realConfig, realPkg);
		assert.ok(verdict.ok, JSON.stringify(verdict, null, 2));
	});

	const drifts: Array<[string, (config: Record<string, unknown>) => void]> = [
		["linux artifactName", (config) => { (config.linux as Record<string, unknown>).artifactName = "${name}-${version}-${arch}.${ext}"; }],
		["win artifactName", (config) => { (config.win as Record<string, unknown>).artifactName = "${productName}-${version}-setup.${ext}"; }],
		["mac artifactName", (config) => { (config.mac as Record<string, unknown>).artifactName = "${productName}-${version}.${ext}"; }],
		["dmg artifactName", (config) => { (config.dmg as Record<string, unknown>).artifactName = "${productName}-${version}.${ext}"; }],
		["mac identity", (config) => { (config.mac as Record<string, unknown>).identity = "Developer ID"; }],
		["mac notarize", (config) => { (config.mac as Record<string, unknown>).notarize = true; }],
		["top-level artifactName", (config) => { config.artifactName = "${name}-${version}.${ext}"; }],
		["productName", (config) => { config.productName = "learnharness"; }],
		["mac targets", (config) => { (config.mac as Record<string, unknown>).target = [{ target: "dmg", arch: ["arm64"] }]; }],
		["win target", (config) => { (config.win as Record<string, unknown>).target = [{ target: "appx", arch: ["x64"] }]; }],
		["linux targets", (config) => { (config.linux as Record<string, unknown>).target = [{ target: "AppImage", arch: ["x64"] }]; }],
		["publish provider", (config) => { config.publish = [{ provider: "github", owner: "david-moldovan", repo: "mlearn", releaseType: "prerelease" }]; }],
		["publish repo", (config) => { config.publish = [{ provider: "github", owner: "other", repo: "mlearn", releaseType: "draft" }]; }],
		["package name", () => { /* pkg checked below */ }],
	];
	for (const [label, mutate] of drifts) {
		it(`fails when ${label} drifts (expectations must be re-derived)`, () => {
			const config = structuredClone(realConfig) as Record<string, unknown>;
			mutate(config);
			const pkg = label === "package name" ? { ...realPkg, name: "other" } : realPkg;
			const verdict = verifyConfigAssumptions(config, pkg);
			assert.ok(!verdict.ok);
			assert.match(verdict.errors.join("\n"), /expected names no longer hold|would not land in the draft|no longer "mlearn"|productName is |ad-hoc signing|expected false/);
		});
	}
});

describe("release gate — asset inventory", () => {
	it("passes a complete draft and names every deviation", () => {
		assert.ok(verifyAssets(healthyRelease(VERSION), expectedAssets(VERSION)).ok);
		const release = healthyRelease(VERSION);
		release.assets = release.assets.filter((entry) => entry.name !== "mLearn-0.2.0-x64-setup.exe.blockmap");
		release.assets.push(asset(9999, "mLearn-0.2.0-x64.AppImage"));
		release.assets.push(asset(9998, "mLearn-0.1.0-x64-setup.exe"));
		release.assets.push(asset(9997, "mLearn-0.2.0-arm64.dmg", { size: 0 }));
		release.assets.push(asset(9996, "mLearn-0.2.0-arm64.dmg", { state: "starter" }));
		const verdict = verifyAssets(release, expectedAssets(VERSION));
		assert.ok(!verdict.ok);
		const joined = verdict.errors.join("\n");
		assert.match(joined, /x64-setup\.exe\.blockmap: missing/);
		assert.match(joined, /x64\.AppImage: unexpected/);
		assert.match(joined, /0\.1\.0-x64-setup\.exe: unexpected/);
		assert.match(joined, /duplicate asset name/);
		assert.match(joined, /zero-size/);
		assert.match(joined, /state is "starter"/);
	});
});

describe("release gate — updater reference hygiene", () => {
	it("accepts bare asset names only", () => {
		assert.ok(isPlainAssetName("mLearn-0.2.0-arm64.dmg"));
		for (const bad of ["", ".", "..", "../mLearn.zip", "dist/mLearn.zip", "https://evil.example/app.zip",
			"http://evil.example/app.zip", "file:///etc/passwd", "C:\\app.zip", "~x/app.zip", "app.zip?q=1", "app.zip#x"]) {
			assert.equal(isPlainAssetName(bad), false, bad);
		}
	});
});

describe("release gate — update feeds", () => {
	it("accepts the healthy feeds for the complete draft", () => {
		const release = healthyRelease(VERSION);
		const verdict = verifyMetadataFiles(healthyFeeds(VERSION, release), release, expectedAssets(VERSION));
		assert.ok(verdict.ok, JSON.stringify(verdict, null, 2));
	});

	it("accepts arbitrary Linux entry order in latest-linux.yml", () => {
		const release = healthyRelease(VERSION);
		const e = expectedAssets(VERSION);
		const feeds = healthyFeeds(VERSION, release);
		feeds["latest-linux.yml"] = [
			`version: ${VERSION}`,
			"files:",
			`  - url: ${e.linux.pacman}`,
			`    sha512: ${sha512(e.linux.pacman)}`,
			"    size: 5000",
			`  - url: ${e.linux.rpm}`,
			`    sha512: ${sha512(e.linux.rpm)}`,
			"    size: 5000",
			`  - url: ${e.linux.deb}`,
			`    sha512: ${sha512(e.linux.deb)}`,
			"    size: 5000",
			`  - url: ${e.linux.appImage}`,
			`    sha512: ${sha512(e.linux.appImage)}`,
			"    size: 5000",
			`path: ${e.linux.pacman}`,
			`sha512: ${sha512(e.linux.pacman)}`,
			"releaseDate: '2026-10-13T09:37:13.265Z'",
		].join("\n") + "\n";
		const verdict = verifyMetadataFiles(feeds, release, expectedAssets(VERSION));
		assert.ok(verdict.ok, JSON.stringify(verdict, null, 2));
	});

	type Mutation = (feeds: Record<string, string>, release: ReleaseRecord) => void;
	const mutations: Array<[string, Mutation, RegExp]> = [
		["wrong version in latest.yml", (feeds) => { feeds["latest.yml"] = feeds["latest.yml"]!.replace(`version: ${VERSION}`, "version: 0.3.0"); }, /latest\.yml: version is "0\.3\.0"/],
		["path traversal in a reference", (feeds, release) => {
			const e = expectedAssets(VERSION);
			feeds["latest.yml"] = feeds["latest.yml"]!.replace(`url: ${e.win.exe}`, "url: ../../dist/app.exe");
			void release;
		}, /latest\.yml: files\[0\]\.url is not a bare asset name/],
		["absolute-URL reference", (feeds) => {
			const e = expectedAssets(VERSION);
			feeds["latest.yml"] = feeds["latest.yml"]!.replace(`url: ${e.win.exe}`, "url: https://evil.example/app.exe");
		}, /is not a bare asset name/],
		["reference to an asset the release does not hold", (feeds) => {
			const e = expectedAssets(VERSION);
			feeds["latest.yml"] = feeds["latest.yml"]!.replace(`url: ${e.win.exe}`, "url: mLearn-0.1.0-x64-setup.exe");
		}, /references "mLearn-0\.1\.0-x64-setup\.exe" which is not an asset/],
		["size disagreeing with the uploaded asset", (feeds) => {
			const e = expectedAssets(VERSION);
			feeds["latest.yml"] = feeds["latest.yml"]!.replace("size: 5000", "size: 4999");
			void e;
		}, /size 4999 ≠ release asset size 5000/],
		["mac arm64 ZIP not first", (feeds) => {
			const e = expectedAssets(VERSION);
			feeds["latest-mac.yml"] = feeds["latest-mac.yml"]!.replace(
				`files:\n  - url: ${e.mac.zipArm64}\n    sha512: ${sha512(e.mac.zipArm64)}\n    size: 5000\n  - url: ${e.mac.zipX64}\n    sha512: ${sha512(e.mac.zipX64)}\n    size: 5000\n`,
				`files:\n  - url: ${e.mac.zipX64}\n    sha512: ${sha512(e.mac.zipX64)}\n    size: 5000\n  - url: ${e.mac.zipArm64}\n    sha512: ${sha512(e.mac.zipArm64)}\n    size: 5000\n`,
			).replace(`path: ${e.mac.zipArm64}\nsha512: ${sha512(e.mac.zipArm64)}\n`, `path: ${e.mac.zipX64}\nsha512: ${sha512(e.mac.zipX64)}\n`);
		}, /files\[0\] must be/],
		["mac x64 dmg before x64 zip (both zips must precede dmgs)", (feeds) => {
			const e = expectedAssets(VERSION);
			feeds["latest-mac.yml"] = feeds["latest-mac.yml"]!.replace(
				`  - url: ${e.mac.zipX64}\n    sha512: ${sha512(e.mac.zipX64)}\n    size: 5000\n  - url: ${e.mac.dmgArm64}\n    sha512: ${sha512(e.mac.dmgArm64)}\n    size: 5000\n`,
				`  - url: ${e.mac.dmgArm64}\n    sha512: ${sha512(e.mac.dmgArm64)}\n    size: 5000\n  - url: ${e.mac.zipX64}\n    sha512: ${sha512(e.mac.zipX64)}\n    size: 5000\n`,
			);
		}, /leading entries must be/],
		["mac legacy path pointing away from files[0]", (feeds) => {
			const e = expectedAssets(VERSION);
			feeds["latest-mac.yml"] = feeds["latest-mac.yml"]!.replace(`path: ${e.mac.zipArm64}`, `path: ${e.mac.dmgArm64}`);
		}, /top-level path is/],
		["mac legacy sha512 not matching files[0]", (feeds) => {
			feeds["latest-mac.yml"] = feeds["latest-mac.yml"]!.replace(`sha512: ${sha512("mLearn-0.2.0-arm64-mac.zip")}\nreleaseDate`, `sha512: ${sha512("tampered")}\nreleaseDate`);
		}, /top-level sha512 does not match/],
		["missing rpm entry in latest-linux.yml", (feeds) => {
			const e = expectedAssets(VERSION);
			feeds["latest-linux.yml"] = feeds["latest-linux.yml"]!.replace(
				`  - url: ${e.linux.rpm}\n    sha512: ${sha512(e.linux.rpm)}\n    size: 5000\n`, "",
			);
		}, /must reference exactly/],
		["extra entry in latest.yml", (feeds) => {
			const e = expectedAssets(VERSION);
			feeds["latest.yml"] = feeds["latest.yml"]!.replace("path:", `  - url: ${e.mac.zipArm64}\n    sha512: ${sha512(e.mac.zipArm64)}\n    size: 5000\npath:`);
		}, /must reference exactly/],
		["garbage sha512", (feeds) => {
			const e = expectedAssets(VERSION);
			feeds["latest.yml"] = feeds["latest.yml"]!.replace(`sha512: ${sha512(e.win.exe)}`, "sha512: deadbeef");
		}, /sha512 is not a base64 digest/],
		["unparseable feed", (feeds) => { feeds["latest.yml"] = "\tversion: [unclosed"; }, /does not parse as YAML/],
		["non-mapping feed", (feeds) => { feeds["latest.yml"] = "- just\n- a\n- list\n"; }, /top level is not a mapping/],
		["feed not downloaded", (feeds) => { delete feeds["latest-linux.yml"]; }, /not downloaded/],
	];
	for (const [label, mutate, pattern] of mutations) {
		it(`fails on ${label}`, () => {
			const release = healthyRelease(VERSION);
			const feeds = healthyFeeds(VERSION, release);
			mutate(feeds, release);
			const verdict = verifyMetadataFiles(feeds, release, expectedAssets(VERSION));
			assert.ok(!verdict.ok, `expected failure for: ${label}`);
			assert.match(verdict.errors.join("\n"), pattern);
		});
	}
});

describe("release gate — workflow wiring", () => {
	const yaml = require("js-yaml") as { load(source: string): any };
	const workflow = yaml.load(fs.readFileSync(path.join(repoRoot, ".github", "workflows", "release.yml"), "utf8"));
	const publish = workflow.jobs.publish;
	const verify = workflow.jobs.verify;

	it("publish merges mac feeds and uploads after draft + package, only on tag pushes", () => {
		assert.ok(publish);
		assert.deepEqual(publish.needs, ["draft", "package"]);
		assert.equal(publish.if, "github.event_name == 'push'");
		assert.deepEqual(publish.permissions, { contents: "write" });
		assert.equal(workflow.jobs.package.permissions, undefined);
		assert.ok(publish.steps.some((step: any) => step.run?.includes("merge-mac-feeds.mjs")));
		assert.ok(publish.steps.some((step: any) => step.run?.includes("gh release upload")));
	});

	it("can see drafts after publish job, only on real tag pushes", () => {
		assert.ok(verify);
		assert.equal(verify.needs, "publish");
		assert.equal(verify.if, "github.event_name == 'push'");
		// GitHub's release-list API hides drafts from read-only tokens.
		assert.deepEqual(verify.permissions, { contents: "write" });
		assert.equal(verify.env?.GH_TOKEN, undefined);
	});

	it("exposes the elevated token only to the two API-reading steps", () => {
		const readers = ["List every release, drafts included", "Download the three update feeds"];
		for (const step of verify.steps) {
			if (readers.includes(step.name)) assert.equal(step.env?.GH_TOKEN, "${{ github.token }}");
			else assert.equal(step.env?.GH_TOKEN, undefined, String(step.name ?? step.uses));
		}
		assert.equal(verify.steps.filter((step: any) => step.env?.GH_TOKEN).length, 2);
	});

	it("uses only implicit GET requests, never release-mutating commands", () => {
		const calls: string[] = verify.steps.flatMap((step: any) =>
			(step.run ?? "").split("\n").filter((line: string) => /^\s*gh\s/.test(line)),
		);
		assert.equal(calls.length, 2);
		for (const call of calls) {
			assert.match(call, /^\s*gh api /);
			assert.doesNotMatch(call, /(?:\s|^)(?:--(?:method|input|field|raw-field)(?:[=\s]|$)|-[XfF])/);
		}
	});

	it("publish generates notes, renders body, and updates draft release body without getReleaseByTag", () => {
		const genNotes = publish.steps.find((step: any) => step.name === "Generate release notes");
		const renderBody = publish.steps.find((step: any) => step.name === "Render release body");
		const updateBody = publish.steps.find((step: any) => step.name === "Update draft release body");
		assert.ok(genNotes);
		assert.match(genNotes.with?.script ?? "", /generateReleaseNotes/);
		assert.ok(renderBody);
		assert.match(renderBody.run ?? "", /render-release-body\.ts/);
		assert.match(renderBody.run ?? "", /--tag "\$GITHUB_REF_NAME"/);
		assert.match(renderBody.run ?? "", /--repo "\$GITHUB_REPOSITORY"/);
		assert.match(renderBody.run ?? "", /--notes-file "\$RUNNER_TEMP\/generated-notes\.md"/);
		assert.ok(updateBody);
		const updateScript = updateBody.with?.script ?? "";
		assert.match(updateScript, /listReleases/);
		assert.match(updateScript, /updateRelease/);
		assert.match(updateScript, /tag_name:\s*matches\[0\]\.tag_name/);
		assert.match(updateScript, /!matches\[0\]\.draft/);
		assert.doesNotMatch(updateScript, /getReleaseByTag/);
	});

	it("checks out the tagged revision and runs select + verify", () => {
		const checkout = verify.steps.find((step: any) => step.uses?.startsWith("actions/checkout"));
		assert.deepEqual(checkout.with, { ref: "${{ github.sha }}", "persist-credentials": false });
		const select = verify.steps.find((step: any) => step.run?.includes("verify-release.ts select"));
		const final = verify.steps.find((step: any) => step.run?.includes("verify-release.ts verify"));
		assert.ok(select && final);
		assert.match(final.run, /--tag "\$GITHUB_REF_NAME"/);
		assert.match(final.run, /--check-body/);
		assert.match(final.run, /--repo "\$GITHUB_REPOSITORY"/);
		// The gate's own job: nothing here may create, edit, publish, or delete.
		for (const step of verify.steps) {
			assert.equal(step.run?.includes("create") ?? false, false, String(step.name));
		}
	});

	it("download step fetches exactly the three update feeds from the selected draft", () => {
		const download = verify.steps.find((step: any) => step.name === "Download the three update feeds");
		assert.ok(download);
		for (const feed of ["latest-mac.yml", "latest.yml", "latest-linux.yml"]) assert.ok(download.run.includes(feed));
		assert.match(download.run, /releases\/assets\/\$id/);
	});
});

describe("release gate — CLI (offline, repo config)", () => {
	// CLI fixtures follow the real package version; pure-core fixtures above
	// intentionally stay at 0.2.0. A release version bump must not break tests.
	const VERSION = (JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8")) as { version: string }).version;
	const TAG = `v${VERSION}`;
	const tsxImport = fileURLToPath(import.meta.resolve("tsx"));
	function run(args: string[], cwd = repoRoot) {
		return spawnSync(process.execPath, ["--import", tsxImport, script, ...args], {
			cwd, encoding: "utf8", timeout: 60_000,
		});
	}

	function workspace(tagForm: "v" | "bare" = "v", version = VERSION) {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "mlearn-release-gate-"));
		const release = healthyRelease(version, tagForm);
		fs.writeFileSync(path.join(root, "releases.json"), JSON.stringify([release]));
		fs.mkdirSync(path.join(root, "metadata"));
		for (const [name, content] of Object.entries(healthyFeeds(version, release))) {
			fs.writeFileSync(path.join(root, "metadata", name), content);
		}
		return { root, release };
	}

	it("select emits machine JSON for the workflow's download step", () => {
		const { root, release } = workspace();
		try {
			const result = run(["select", path.join(root, "releases.json"), "--tag", TAG]);
			assert.equal(result.status, 0, String(result.stderr));
			const report = JSON.parse(result.stdout) as {
				releaseId: number; tag: string; matchedTagName: string; warnings: string[];
				assets: Array<{ id: number; name: string; size: number; state: string }>;
			};
			assert.equal(report.releaseId, release.id);
			assert.equal(report.matchedTagName, TAG);
			assert.deepEqual(report.warnings, []);
			assert.deepEqual(report.assets.map((entry) => entry.name), expectedAssets(VERSION).files);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	it("verify passes the complete draft and exits 0", () => {
		const { root } = workspace();
		try {
			const result = run(["verify", path.join(root, "releases.json"), path.join(root, "metadata"), "--tag", TAG]);
			assert.equal(result.status, 0, String(result.stderr));
			assert.match(result.stdout, /17\/17 expected files present/);
			assert.ok(result.stdout.includes(`OK: draft for ${TAG} is complete`));
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	it("verify fails a draft with a missing blockmap and a stale asset", () => {
		const { root } = workspace();
		try {
			const release = healthyRelease(VERSION);
			release.assets = release.assets.filter((entry) => entry.name !== `mLearn-${VERSION}-arm64.dmg.blockmap`);
			release.assets.push(asset(9999, "mLearn-0.1.0-x64-setup.exe"));
			fs.writeFileSync(path.join(root, "releases.json"), JSON.stringify([release]));
			const result = run(["verify", path.join(root, "releases.json"), path.join(root, "metadata"), "--tag", TAG]);
			assert.equal(result.status, 1);
			assert.match(result.stderr, /arm64\.dmg\.blockmap: missing from the release/);
			assert.match(result.stderr, /0\.1\.0-x64-setup\.exe: unexpected asset/);
			assert.match(result.stderr, /do not publish/);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	it("verify fails closed when the tag disagrees with package.json", () => {
		const { root } = workspace();
		try {
			const wrongTag = TAG === "v0.3.0" ? "v0.2.0" : "v0.3.0";
			const result = run(["verify", path.join(root, "releases.json"), path.join(root, "metadata"), "--tag", wrongTag]);
			assert.equal(result.status, 1);
			assert.match(result.stderr, /does not equal "v" \+ package\.json version/);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	it("verify works after a package version bump without changing the tests", () => {
		const futureVersion = "12.3.4";
		const { root } = workspace("v", futureVersion);
		try {
			const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));
			fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ ...pkg, version: futureVersion }));
			fs.copyFileSync(path.join(repoRoot, "electron-builder.yml"), path.join(root, "electron-builder.yml"));
			const result = run(["verify", path.join(root, "releases.json"), path.join(root, "metadata"), "--tag", `v${futureVersion}`], root);
			assert.equal(result.status, 0, String(result.stderr));
			assert.ok(result.stdout.includes(`OK: draft for v${futureVersion} is complete`));
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	it("select warns loudly for the legacy unprefixed draft tag", () => {
		const { root } = workspace("bare");
		try {
			const result = run(["select", path.join(root, "releases.json"), "--tag", TAG]);
			assert.equal(result.status, 0, String(result.stdout));
			assert.ok(result.stderr.includes("WARNING:"));
			assert.ok(result.stderr.includes(`unprefixed tag "${VERSION}"`));
			const report = JSON.parse(result.stdout) as { warnings: string[] };
			assert.equal(report.warnings.length, 1);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	it("verify --check-body --repo passes when draft body is rendered", () => {
		const { root, release } = workspace();
		try {
			const rendered = renderReleaseBody({ version: VERSION, tag: TAG, repo: "david-moldovan/mlearn" });
			assert.ok(rendered.ok);
			const withBody = {
				...release,
				body: rendered.body,
			};
			fs.writeFileSync(path.join(root, "releases.json"), JSON.stringify([withBody]));
			const result = run([
				"verify", path.join(root, "releases.json"), path.join(root, "metadata"),
				"--tag", TAG, "--check-body", "--repo", "david-moldovan/mlearn",
			]);
			assert.equal(result.status, 0, String(result.stderr));
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	it("verify --check-body fails when draft body is missing or empty", () => {
		const { root } = workspace();
		try {
			const result = run([
				"verify", path.join(root, "releases.json"), path.join(root, "metadata"),
				"--tag", TAG, "--check-body",
			]);
			assert.notEqual(result.status, 0);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	it("fails closed on unknown flag", () => {
		const { root } = workspace();
		try {
			const result = run([
				"verify", path.join(root, "releases.json"), path.join(root, "metadata"),
				"--tag", TAG, "--check-bdy",
			]);
			assert.notEqual(result.status, 0);
			assert.match(result.stderr, /unknown option/i);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	it("fails closed on extra positional argument", () => {
		const { root } = workspace();
		try {
			const result = run([
				"verify", path.join(root, "releases.json"), path.join(root, "metadata"), "extra",
				"--tag", TAG,
			]);
			assert.notEqual(result.status, 0);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});
});
