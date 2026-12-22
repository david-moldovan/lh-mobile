import { hasAnyTurnRunning } from "../turn-liveness.ts";
import { hasAnyCompactionInFlight } from "../compaction.ts";
import { sideChats } from "../side-chat.ts";
import { hasActiveJobWork } from "../jobs.ts";
import { extractionStatuses } from "../../agent/subagents/extraction.ts";
import { pluginWorkerActivities } from "../plugin-worker-activity.ts";

interface PluginRuntimeGlobal {
	__lhPlugins?: {
		host?: {
			hasActiveUpdates?: () => boolean;
		};
	};
}

/** True when any active foreground turn, compaction, side-chat run, job work,
 *  extraction, plugin worker, or plugin update is running in this process.
 *  Checks plugin host updates without forcing plugin initialization. */
export function isAppBusyForSync(): boolean {
	if (hasAnyTurnRunning()) return true;
	if (hasAnyCompactionInFlight()) return true;
	if (sideChats.hasActiveRuns()) return true;
	if (hasActiveJobWork()) return true;
	if (extractionStatuses().length > 0) return true;
	if (pluginWorkerActivities().length > 0) return true;
	const g = globalThis as typeof globalThis & PluginRuntimeGlobal;
	if (g.__lhPlugins?.host?.hasActiveUpdates?.() === true) return true;
	return false;
}
