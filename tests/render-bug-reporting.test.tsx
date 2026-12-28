import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderWithInteractionLayers as renderToStaticMarkup } from "./interaction-layer-render.tsx";
import { BugReportingSection, type BugReportBridge } from "../components/settings/bug-reporting-section.tsx";
import { SettingsDialogBody } from "../components/settings/settings-dialog.tsx";

const HOMEPAGE = "https://github.com/david-moldovan/mlearn";

describe("BugReportingSection SSR", () => {
	it("web mode renders links and Copy diagnostics while hiding desktop-only log actions", () => {
		const html = renderToStaticMarkup(
			<BugReportingSection version="0.4.2" homepage={HOMEPAGE} desktopBridge={null} />,
		);

		assert.ok(html.includes('data-testid="bug-report-link"'));
		assert.ok(html.includes('data-testid="browse-issues-link"'));
		assert.ok(html.includes('data-testid="security-advisory-link"'));
		assert.ok(html.includes(`${HOMEPAGE}/issues/new?template=bug_report.yml`));
		assert.ok(html.includes(`${HOMEPAGE}/issues`));
		assert.ok(html.includes(`${HOMEPAGE}/security/advisories/new`));
		assert.ok(html.includes('data-testid="row-copy-diagnostics"'));

		assert.ok(!html.includes('data-testid="row-copy-logs"'));
		assert.ok(!html.includes('data-testid="row-open-logs-folder"'));
		assert.ok(!html.includes("Logs are redacted on copy"));
	});

	it("desktop mode shows Copy logs, Open logs folder, and review-before-posting note", () => {
		const fakeBridge: BugReportBridge = {
			getDiagnosticsInfo: async () => ({ os: "Linux", release: "6.8.0", arch: "x64", installation: "AppImage" }),
			readLogsTail: async () => ({ status: "ok", text: "log line" }),
			openLogsFolder: async () => {},
		};
		const html = renderToStaticMarkup(
			<BugReportingSection version="0.4.2" homepage={HOMEPAGE} desktopBridge={fakeBridge} />,
		);

		assert.ok(html.includes('data-testid="row-copy-diagnostics"'));
		assert.ok(html.includes('data-testid="row-copy-logs"'));
		assert.ok(html.includes('data-testid="row-open-logs-folder"'));
		assert.ok(html.includes("Logs are redacted on copy, but review them before posting publicly."));
	});
});

describe("SettingsDialogBody nav ordering", () => {
	it("places Bug reporting right after General and before Core plugins", () => {
		const html = renderToStaticMarkup(<SettingsDialogBody onClose={() => {}} />);
		const generalIdx = html.indexOf('data-testid="settings-nav-general"');
		const bugIdx = html.indexOf('data-testid="settings-nav-bug-reporting"');
		const corePluginsIdx = html.indexOf('data-testid="settings-nav-core-plugins"');

		assert.ok(generalIdx >= 0, "general nav item missing");
		assert.ok(bugIdx > generalIdx, "bug-reporting should follow general");
		assert.ok(corePluginsIdx > bugIdx, "core-plugins should follow bug-reporting");
	});
});
