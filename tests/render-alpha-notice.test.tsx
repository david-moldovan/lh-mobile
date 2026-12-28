import React from "react";
import assert from "node:assert/strict";
import { it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import {
	ALPHA_NOTICE_DISMISSED_KEY,
	AlphaNoticeBody,
	alphaNoticeIssuesUrl,
	persistAlphaNoticeDismissed,
	readAlphaNoticeDismissed,
} from "../components/alpha-notice.tsx";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { StartupMessage } from "../components/startup-message.tsx";

it("readAlphaNoticeDismissed handles unset, true, false, and failing storage", () => {
	assert.equal(
		readAlphaNoticeDismissed({
			uiPreferences: { read: () => null },
		}),
		false,
	);
	assert.equal(
		readAlphaNoticeDismissed({
			uiPreferences: { read: (key) => (key === ALPHA_NOTICE_DISMISSED_KEY ? "true" : null) },
		}),
		true,
	);
	assert.equal(
		readAlphaNoticeDismissed({
			uiPreferences: { read: () => "false" },
		}),
		false,
	);
	assert.equal(
		readAlphaNoticeDismissed({
			uiPreferences: {
				read: () => {
					throw new Error("corrupt profile");
				},
			},
		}),
		true,
	);
	assert.equal(
		readAlphaNoticeDismissed({
			localStorage: {
				getItem: () => {
					throw new Error("storage blocked");
				},
			},
		}),
		true,
	);
});

it("persistAlphaNoticeDismissed prefers uiPreferences and falls back to localStorage", async () => {
	const uiWrites: Array<[string, string]> = [];
	const localWrites: Array<[string, string]> = [];

	persistAlphaNoticeDismissed({
		uiPreferences: {
			write: async (key, raw) => {
				uiWrites.push([key, raw]);
			},
		},
		localStorage: {
			setItem: (key, value) => {
				localWrites.push([key, value]);
			},
		},
	});
	assert.deepEqual(uiWrites, [[ALPHA_NOTICE_DISMISSED_KEY, "true"]]);
	assert.deepEqual(localWrites, []);

	assert.doesNotThrow(() => {
		persistAlphaNoticeDismissed({
			uiPreferences: {
				write: () => Promise.reject(new Error("read-only")),
			},
		});
	});
	await Promise.resolve();

	const fallbackWrites: Array<[string, string]> = [];
	persistAlphaNoticeDismissed({
		localStorage: {
			setItem: (key, value) => {
				fallbackWrites.push([key, value]);
			},
		},
	});
	assert.deepEqual(fallbackWrites, [[ALPHA_NOTICE_DISMISSED_KEY, "true"]]);
});

it("alphaNoticeIssuesUrl strips trailing slashes, links to /issues, and returns null when empty", () => {
	assert.equal(alphaNoticeIssuesUrl("https://github.com/example/mlearn/"), "https://github.com/example/mlearn/issues");
	assert.equal(alphaNoticeIssuesUrl("https://github.com/example/mlearn///"), "https://github.com/example/mlearn/issues");
	assert.equal(alphaNoticeIssuesUrl("https://github.com/example/mlearn"), "https://github.com/example/mlearn/issues");
	assert.equal(alphaNoticeIssuesUrl(""), null);
	assert.equal(alphaNoticeIssuesUrl("   "), null);
	assert.equal(alphaNoticeIssuesUrl(undefined), null);
});

it("AlphaNoticeBody renders alpha copy, privacy reminder, controls, and /issues link", () => {
	const html = renderToStaticMarkup(
		<AlphaNoticeBody
			issuesUrl="https://github.com/example/mlearn/issues"
			headingId="alpha-heading"
			onDismiss={() => "closed"}
		/>,
	);
	const { document } = parseHTML(`<html><body>${html}</body></html>`);
	const text = document.body.textContent ?? "";

	assert.equal(document.querySelector("#alpha-heading")?.tagName, "H2");
	assert.match(text, /alpha/i);
	assert.match(text, /API keys/i);
	assert.match(text, /private data/i);

	const link = document.querySelector("a");
	assert.ok(link);
	assert.equal(link.getAttribute("href"), "https://github.com/example/mlearn/issues");
	assert.equal(link.getAttribute("href")?.includes("/issues/new"), false);
	assert.equal(link.getAttribute("target"), "_blank");
	assert.equal(link.getAttribute("rel"), "noopener noreferrer");

	const buttons = [...document.querySelectorAll("button")];
	assert.ok(buttons.some((button) => button.textContent?.trim() === "Got it"));
	assert.ok(document.querySelector('button[aria-label="Close alpha notice"]'));
});

it("StartupMessage renders empty markup when suppressed under SSR", () => {
	const html = renderToStaticMarkup(
		<InteractionLayersProvider>
			<StartupMessage suppressed />
		</InteractionLayersProvider>,
	);
	assert.equal(html, "");
});
