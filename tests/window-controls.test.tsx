import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { WindowControls } from "@/components/window-controls";
import { floatingViewport } from "@/components/floating-window";

const dom = parseHTML("<html><body></body></html>");
Object.assign(globalThis, {
	window: dom.window,
	document: dom.document,
	Element: dom.window.Element,
	HTMLElement: dom.window.HTMLElement,
	IS_REACT_ACT_ENVIRONMENT: true,
});

let root: Root | undefined;
let host: HTMLDivElement | undefined;

async function renderControls() {
	host = document.createElement("div");
	document.body.appendChild(host);
	root = createRoot(host);
	await act(async () => {
		root!.render(<WindowControls />);
	});
	return host;
}

afterEach(async () => {
	await act(async () => {
		root?.unmount();
	});
	host?.remove();
	root = undefined;
	host = undefined;
	delete window.lh;
});

describe("WindowControls", () => {
	it("returns null in web browsers without window.lh", async () => {
		const el = await renderControls();
		assert.equal(el.querySelector("[data-window-controls]"), null);
	});

	it("returns null on macOS (darwin)", async () => {
		window.lh = {
			platform: "darwin",
			expandWindow() {},
			windowControls: {
				minimize() {},
				toggleMaximize() {},
				close() {},
				isMaximized: async () => false,
				onMaximizedChange: () => () => {},
			},
		};
		const el = await renderControls();
		assert.equal(el.querySelector("[data-window-controls]"), null);
	});

	for (const platform of ["win32", "linux"] as const) {
		it(`renders and wires minimize, toggleMaximize, close, and maximize state on ${platform}`, async () => {
			const calls: string[] = [];
			let onChange: ((value: boolean) => void) | undefined;
			window.lh = {
				platform,
				expandWindow() {},
				windowControls: {
					minimize: () => calls.push("minimize"),
					toggleMaximize: () => calls.push("toggleMaximize"),
					close: () => calls.push("close"),
					isMaximized: async () => false,
					onMaximizedChange: (cb) => {
						onChange = cb;
						return () => {
							onChange = undefined;
						};
					},
				},
			};

			const el = await renderControls();
			const minBtn = el.querySelector<HTMLButtonElement>('button[aria-label="Minimize window"]');
			const maxBtn = el.querySelector<HTMLButtonElement>('button[aria-label="Maximize window"]');
			const closeBtn = el.querySelector<HTMLButtonElement>('button[aria-label="Close window"]');

			assert.ok(minBtn, "minimize button rendered");
			assert.ok(maxBtn, "maximize button rendered");
			assert.ok(closeBtn, "close button rendered");
			assert.equal(maxBtn.querySelectorAll("rect").length, 1, "single square when windowed");

			minBtn.click();
			maxBtn.click();
			closeBtn.click();
			assert.deepEqual(calls, ["minimize", "toggleMaximize", "close"]);

			await act(async () => {
				onChange?.(true);
			});
			const restoreBtn = el.querySelector<HTMLButtonElement>('button[aria-label="Restore window"]');
			assert.ok(restoreBtn, "switches label to Restore window when maximized");
			assert.ok(restoreBtn.querySelector("path"), "renders back square path when maximized");
		});
	}

	it("hydrates initial maximized state and unsubscribes on unmount", async () => {
		let unsubscribed = false;
		window.lh = {
			platform: "linux",
			expandWindow() {},
			windowControls: {
				minimize() {},
				toggleMaximize() {},
				close() {},
				isMaximized: async () => true,
				onMaximizedChange: () => () => { unsubscribed = true; },
			},
		};
		const el = await renderControls();
		assert.ok(el.querySelector('button[aria-label="Restore window"]'), "renders Restore when initially maximized");
		await act(async () => { root?.unmount(); });
		root = undefined;
		assert.equal(unsubscribed, true);
	});

	it("floatingViewport reserves custom window controls clearance on win32/linux without native WCO", () => {
		const fakeWin = {
			innerWidth: 1200,
			innerHeight: 800,
			navigator: {},
			document: {
				documentElement: {
					classList: { contains: (cls: string) => cls === "lh-electron" },
					dataset: { lhPlatform: "linux" },
				},
				querySelectorAll: () => [],
			},
			getComputedStyle: () => ({
				fontSize: "16px",
				getPropertyValue: (prop: string) => (prop === "--lh-wco-right" ? "7rem" : ""),
			}),
		} as unknown as Window;
		const vp = floatingViewport(fakeWin, true);
		assert.deepEqual(vp.windowControls, { width: 140, height: 72 });
	});
});
