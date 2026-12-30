import type { ComponentProps } from "react";
import type { ChatSettings, DispatchJobStatus, LhMessage, ModelsSettings, SessionPricing, SideChatThread, TurnUsage } from "@/src/core";
import type { ComposerModelDisplay } from "./model-picker";
import type { GraphRead, SessionCoverage } from "./extraction-coverage";

export interface SessionSeed {
	messages: LhMessage[];
	jobs: DispatchJobStatus[];
	modelDisplay: ComponentProps<typeof ComposerModelDisplay>["seed"];
	turns?: TurnUsage[];
	pricing?: SessionPricing;
	chatSettings?: ChatSettings;
	modelsSettings?: ModelsSettings | null;
	graphRead?: GraphRead;
	coverage?: SessionCoverage | null;
	sideThreads?: { threads: SideChatThread[]; answering: Record<string, string> };
}

// Pass the JSON text through Flight, not the native object graph. The client
// must start with the same values as a GET JSON read; Flight's object reviver
// and large-text encoding have different semantics. Job and model display
// seeds also join by identity with transcript and settings reads.
export function serializeSessionSeed(seed: SessionSeed): string {
	return JSON.stringify(seed);
}

import { freezeOwnedJsonData } from "@/src/core";

export function parseSessionSeed(json: string): SessionSeed {
	const seed = JSON.parse(json) as SessionSeed;
	if (Array.isArray(seed.messages)) freezeOwnedJsonData(seed.messages);
	return seed;
}
