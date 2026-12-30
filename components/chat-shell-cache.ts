import type { ChatListItem, Phase3 } from "@/src/core";

export interface ChatShellSummary {
	title: string;
	kind?: "teach" | "practice";
	phase?: Phase3;
}

const shellCache = new Map<string, ChatShellSummary>();
const prefetchedChats = new Map<string, number>();
const stalePrefetchedChats = new Set<string>();

/** Seed the lightweight shell cache from the sidebar's chat list. */
export function cacheChatListShells(chats: readonly ChatListItem[]): void {
	for (const chat of chats) {
		shellCache.set(chat.id, {
			title: chat.title,
			kind: chat.kind ?? "teach",
			phase: chat.phase,
		});
	}
}

/** Seed titles from the graph snapshot without clobbering richer sidebar metadata. */
export function cacheGraphSessionTitles(sessions: Readonly<Record<string, string>> | null | undefined): void {
	if (!sessions) return;
	for (const [id, title] of Object.entries(sessions)) {
		const existing = shellCache.get(id);
		if (existing) {
			if (existing.title !== title) shellCache.set(id, { ...existing, title });
		} else {
			shellCache.set(id, { title });
		}
	}
}

/** Patch a single chat's cached title (e.g. after inline or header rename). */
export function updateCachedChatTitle(id: string, title: string): void {
	const existing = shellCache.get(id);
	shellCache.set(id, existing ? { ...existing, title } : { title });
}

/** Read cached header chrome metadata for instant route-transition rendering. */
export function getCachedChatShell(id: string | null | undefined): ChatShellSummary | undefined {
	return id ? shellCache.get(id) : undefined;
}

/** Parse a chatId from a `/chat/<id>` pathname. */
export function chatIdFromPathname(pathname: string | null | undefined): string | null {
	if (!pathname || !pathname.startsWith("/chat/")) return null;
	const raw = pathname.slice("/chat/".length).split("/")[0];
	if (!raw || raw === "new") return null;
	try {
		return decodeURIComponent(raw);
	} catch {
		return raw;
	}
}

/** Record that a chat route was full-prefetched into Next's client router cache. */
export function recordChatPrefetched(id: string, now = Date.now()): void {
	prefetchedChats.set(id, now);
	stalePrefetchedChats.delete(id);
}

/** Return true if a chat was full-prefetched recently and has not been invalidated. */
export function wasChatRecentlyPrefetched(id: string, ttlMs = 15_000, now = Date.now()): boolean {
	if (stalePrefetchedChats.has(id)) return false;
	const at = prefetchedChats.get(id);
	return at !== undefined && now - at < ttlMs;
}

/**
 * Mark a prefetched chat stale when server events report a mutation (turn start/settle,
 * compaction, or record change). If Next's client segment cache still serves the
 * prefetched payload on open, Chat consumes this flag and syncs once in the background.
 */
export function markChatPrefetchStale(id: string): void {
	if (prefetchedChats.has(id)) {
		prefetchedChats.delete(id);
		stalePrefetchedChats.add(id);
	}
}

/** Consume the stale-prefetch marker on Chat mount; returns true if a background sync is owed. */
export function consumeStaleChatPrefetch(id: string): boolean {
	return stalePrefetchedChats.delete(id);
}

/** Clear all cached shell/prefetch state (for tests). */
export function clearChatShellCache(): void {
	shellCache.clear();
	prefetchedChats.clear();
	stalePrefetchedChats.clear();
}
