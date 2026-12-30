import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	firstSourceTextParts,
	freezeOwnedJsonData,
	projectView,
	restoreMathEscapes,
	transformMathDelimiters,
	type LhMessage,
} from "../src/core/index.ts";
import { recoverDocumentLayout } from "../src/core/content-reader.ts";
import { stripClientTransportSignatures } from "../src/server/chats.ts";
import { SessionModel } from "../components/session-core.ts";
import {
	clampWindowStart,
	INITIAL_TAIL_ROWS,
	initialWindowStart,
	rowIndexForMessageId,
} from "../components/transcript-window.ts";
import {
	cacheChatListShells,
	cacheGraphSessionTitles,
	chatIdFromPathname,
	clearChatShellCache,
	consumeStaleChatPrefetch,
	getCachedChatShell,
	markChatPrefetchStale,
	recordChatPrefetched,
	updateCachedChatTitle,
	wasChatRecentlyPrefetched,
} from "../components/chat-shell-cache.ts";

function assistantMsg(id: string, content: unknown[]): LhMessage {
	return {
		id,
		role: "assistant",
		content,
		api: "anthropic-messages",
		provider: "anthropic",
		model: "claude-sonnet-4-5",
		usage: { input: 10, output: 20, cacheRead: 0, cacheWrite: 0, totalTokens: 30, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
		stopReason: "stop",
		timestamp: 1,
	} as LhMessage;
}

describe("stripClientTransportSignatures", () => {
	it("strips opaque server-only signature fields without mutating the source messages", () => {
		const original: LhMessage[] = [
			{ id: "u1", role: "user", content: "Hello", timestamp: 0 },
			assistantMsg("a1", [
				{ type: "thinking", thinking: "Plan step", thinkingSignature: "sig_think_123" },
				{ type: "text", text: "Answer text", textSignature: "sig_text_456" },
				{ type: "toolCall", id: "tc1", name: "quiz", arguments: {}, thoughtSignature: "sig_tool_789" },
			]),
		];
		const stripped = stripClientTransportSignatures(original);
		assert.notEqual(stripped, original);
		assert.equal(stripped[0], original[0]);
		const blocks = (stripped[1] as unknown as { content: Array<Record<string, unknown>> }).content;
		assert.equal(blocks[0]!.thinking, "Plan step");
		assert.equal("thinkingSignature" in blocks[0]!, false);
		assert.equal(blocks[1]!.text, "Answer text");
		assert.equal("textSignature" in blocks[1]!, false);
		assert.equal("thoughtSignature" in blocks[2]!, false);

		// Source messages on disk remain completely untouched
		const origBlocks = (original[1] as unknown as { content: Array<Record<string, unknown>> }).content;
		assert.equal(origBlocks[0]!.thinkingSignature, "sig_think_123");
		assert.equal(origBlocks[1]!.textSignature, "sig_text_456");
		assert.equal(origBlocks[2]!.thoughtSignature, "sig_tool_789");
	});

	it("returns the same array when no assistant blocks carry signature fields", () => {
		const clean: LhMessage[] = [
			{ id: "u1", role: "user", content: "Hi", timestamp: 0 },
			assistantMsg("a1", [{ type: "text", text: "Plain reply" }]),
		];
		assert.equal(stripClientTransportSignatures(clean), clean);
	});
});

describe("freezeOwnedJsonData & SessionModel view cache", () => {
	it("freezes owned JSON trees deeply in place and preserves view identity across selectedModel changes", () => {
		const parsed = JSON.parse(JSON.stringify([
			{ id: "u1", role: "user", content: "Teach me matrices", timestamp: 1 },
			assistantMsg("a1", [{ type: "text", text: "A matrix is a linear map." }]),
		])) as LhMessage[];
		const frozen = freezeOwnedJsonData(parsed);
		assert.equal(frozen, parsed);
		assert.equal(Object.isFrozen(frozen), true);
		assert.equal(Object.isFrozen(frozen[1]), true);

		const model = new SessionModel({ chatId: "c1", initialMessages: frozen });
		const stateA = model.getState(undefined);
		const stateB = model.getState("anthropic:claude-sonnet-4-5");
		assert.equal(stateA.messages, stateB.messages);
		assert.equal(stateA.nativeMessages, stateB.nativeMessages);
		assert.equal(stateA.canonicalMessages, stateB.canonicalMessages);
		assert.equal(stateA.nativeMessages, frozen);
	});
});

describe("transcript-window helpers", () => {
	it("keeps small transcripts unwindowed and clamps windowStart safely", () => {
		assert.equal(initialWindowStart(0), 0);
		assert.equal(initialWindowStart(INITIAL_TAIL_ROWS), 0);
		assert.equal(initialWindowStart(INITIAL_TAIL_ROWS + 5), 5);
		assert.equal(clampWindowStart(10, 4), 0);
		assert.equal(clampWindowStart(20, 22), 22 - INITIAL_TAIL_ROWS);
		assert.equal(clampWindowStart(5, 22), 5);
	});

	it("locates target rows by message id, step-start sourceMessageId, and text part id", () => {
		const native: LhMessage[] = [
			{ id: "u1", role: "user", content: "First", timestamp: 1 },
			assistantMsg("a1", [{ type: "text", text: "Intro explanation" }]),
			assistantMsg("a2", [{ type: "text", text: "Second step" }]),
			{ id: "u2", role: "user", content: "Followup", timestamp: 4 },
			assistantMsg("a3", [{ type: "text", text: "Latest reply" }]),
		];
		const view = projectView(native);
		const rows = view.map((message) => ({ message }));
		const sourceText = firstSourceTextParts(view);
		assert.equal(rowIndexForMessageId(rows, "u1", sourceText), 0);
		assert.equal(rowIndexForMessageId(rows, "a1", sourceText), 1);
		assert.equal(rowIndexForMessageId(rows, "a2", sourceText), 1);
		assert.equal(rowIndexForMessageId(rows, "a3", sourceText), 3);
		assert.equal(rowIndexForMessageId(rows, "nonexistent", sourceText), -1);
	});
});

describe("chat-shell-cache", () => {
	it("caches sidebar and graph chrome metadata without clobbering richer fields", () => {
		clearChatShellCache();
		cacheChatListShells([
			{
				id: "chat-1",
				title: "Linear Algebra",
				createdAt: "2026-01-01T00:00:00Z",
				updatedAt: "2026-01-01T00:00:00Z",
				kind: "teach",
				messageCount: 12,
				phase: "teach",
				pendingQuestion: false,
				pendingProblem: false,
				busy: false,
				compacting: false,
			},
		]);
		cacheGraphSessionTitles({ "chat-1": "Linear Algebra", "chat-2": "Calculus" });
		assert.deepEqual(getCachedChatShell("chat-1"), { title: "Linear Algebra", kind: "teach", phase: "teach" });
		assert.deepEqual(getCachedChatShell("chat-2"), { title: "Calculus" });

		updateCachedChatTitle("chat-1", "Linear Algebra II");
		assert.deepEqual(getCachedChatShell("chat-1"), { title: "Linear Algebra II", kind: "teach", phase: "teach" });
		assert.equal(chatIdFromPathname("/chat/chat-1"), "chat-1");
		assert.equal(chatIdFromPathname("/chat/new"), null);
		assert.equal(chatIdFromPathname("/"), null);
	});

	it("tracks recent full prefetches and consumes staleness markers once", () => {
		clearChatShellCache();
		recordChatPrefetched("chat-1", 1000);
		assert.equal(wasChatRecentlyPrefetched("chat-1", 15_000, 5000), true);
		assert.equal(wasChatRecentlyPrefetched("chat-1", 15_000, 20_000), false);

		markChatPrefetchStale("chat-1");
		assert.equal(wasChatRecentlyPrefetched("chat-1", 15_000, 5000), false);
		assert.equal(consumeStaleChatPrefetch("chat-1"), true);
		assert.equal(consumeStaleChatPrefetch("chat-1"), false);
	});
});

describe("math/content reader fast paths", () => {
	it("preserves exact outputs for plain, dollar-math, and legacy delimiter strings", () => {
		assert.equal(transformMathDelimiters("Plain prose with $x^2 + y^2 = 1$"), "Plain prose with $x^2 + y^2 = 1$");
		assert.equal(transformMathDelimiters("Legacy \\(x + 1\\) inline"), "Legacy $$x + 1$$ inline");
		assert.equal(recoverDocumentLayout("No escaped newlines here $x+1$"), "No escaped newlines here $x+1$");
		assert.equal(restoreMathEscapes("Plain\ntext without math"), "Plain\ntext without math");
	});
});
