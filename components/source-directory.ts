"use client";

import { useCallback, useEffect, useState } from "react";
import type { OrganizationAction, SourceDirectory } from "@/src/core";
import { useServerEvent, useServerResync } from "@/components/server-events";

let sharedDirectory: SourceDirectory | undefined;
let sharedInflight: Promise<void> | undefined;
let sharedVersion = 0;
let sharedSubscribers = new Set<() => void>();
let sharedMutationTail: Promise<unknown> = Promise.resolve();
let sharedFailure = "";

function publishSharedDirectory() {
	for (const listener of sharedSubscribers) listener();
}

function readSharedDirectory(): Promise<void> {
	if (sharedInflight) return sharedInflight;
	const version = ++sharedVersion;
	const task = fetch("/api/graph/sources", { cache: "no-store" })
		.then(async (response) => {
			if (!response.ok) throw new Error("Could not read folders.");
			const body = await response.json() as SourceDirectory;
			if (version === sharedVersion) {
				sharedDirectory = body;
				publishSharedDirectory();
			}
		})
		.catch(() => {
			// Keep the last good organization; a transient failure must not
			// collapse the list into a different shape.
		})
		.finally(() => {
			if (sharedInflight === task) sharedInflight = undefined;
		});
	sharedInflight = task;
	return task;
}

/**
 * The shared source organization (folders + placements), read and changed
 * through the existing /api/graph/sources route. The session sidebar and the
 * graph's folder filter use this; Chains keeps its own established reader
 * over the same route. Operation-based writes only — never whole-state.
 *
 * A failed read leaves `directory` undefined: callers fall back to their
 * folder-less presentation instead of failing.
 */
export function useSourceDirectory(enabled: boolean) {
	const [directory, setDirectory] = useState<SourceDirectory | undefined>(() => sharedDirectory);
	const [failure, setFailure] = useState(() => sharedFailure);

	const read = useCallback(async () => {
		await readSharedDirectory();
	}, []);

	useEffect(() => {
		if (!enabled) return;
		const sync = () => {
			setDirectory(sharedDirectory);
			setFailure(sharedFailure);
		};
		sharedSubscribers.add(sync);
		sync();
		if (!sharedDirectory) void readSharedDirectory();
		return () => {
			sharedSubscribers.delete(sync);
		};
	}, [enabled]);

	useServerEvent("sources-changed", () => { if (enabled) void readSharedDirectory(); });
	useServerEvent("chats-changed", () => { if (enabled) void readSharedDirectory(); });
	useServerResync(() => { if (enabled) void readSharedDirectory(); });

	const change = useCallback((action: OrganizationAction): Promise<string | undefined> => {
		const operation = sharedMutationTail.catch(() => {}).then(async () => {
			try {
				const response = await fetch("/api/graph/sources", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(action),
				});
				const body = await response.json() as { createdFolderId?: unknown; error?: unknown };
				if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : "Could not save folders.");
				// The acknowledgement describes the directory at commit time; a
				// later window's write may already be reflected in an SSE read.
				// Never install the POST snapshot. Reconcile with a fresh GET.
				sharedInflight = undefined;
				await readSharedDirectory();
				sharedFailure = "";
				publishSharedDirectory();
				return typeof body.createdFolderId === "string" ? body.createdFolderId : undefined;
			} catch (error) {
				sharedFailure = error instanceof Error ? error.message : String(error);
				publishSharedDirectory();
				throw error;
			}
		});
		sharedMutationTail = operation;
		return operation;
	}, []);

	return {
		directory,
		failure,
		clearFailure: () => { sharedFailure = ""; publishSharedDirectory(); },
		reportFailure: (msg: string) => { sharedFailure = msg; publishSharedDirectory(); },
		change,
	};
}
