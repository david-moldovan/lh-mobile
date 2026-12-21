import { DEFAULT_SYNC_BRANCH, DEFAULT_SYNC_IDLE_MINUTES, emit, type SyncConfigPublic } from "@/src/core";
import {
	CustomBodyLimitError,
	getSyncStatusSnapshot,
	isAppBusyForSync,
	isValidBranchName,
	notifySyncConfigChanged,
	parseOwnerRepo,
	readBoundedJson,
	readGithubSyncAuth,
	resetSyncState,
	withSyncMutex,
	writeGithubSyncAuth,
	type GithubSyncAuth,
} from "@/src/server";

export const dynamic = "force-dynamic";

const json = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

function toPublicConfig(auth: GithubSyncAuth | undefined): SyncConfigPublic {
	return {
		enabled: auth?.enabled === true,
		repo: auth?.repo ?? "",
		branch: auth?.branch || DEFAULT_SYNC_BRANCH,
		idleMinutes: auth?.idleMinutes ?? DEFAULT_SYNC_IDLE_MINUTES,
		patPresent: Boolean(auth?.pat),
	};
}

export async function GET() {
	return json(toPublicConfig(readGithubSyncAuth()));
}

export async function PUT(request: Request) {
	if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
		return json({ error: "Expected JSON." }, 415);
	}
	try {
		const raw = await readBoundedJson(request, 32 * 1024);
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
			return json({ error: "Invalid sync configuration request." }, 400);
		}
		const body = raw as Record<string, unknown>;

		if (typeof body.repo === "string" && body.repo.trim() && !parseOwnerRepo(body.repo.trim())) {
			return json({ error: "Repository must be in owner/repo format." }, 400);
		}

		if (typeof body.branch === "string" && body.branch.trim() && !isValidBranchName(body.branch.trim())) {
			return json({ error: "Invalid branch name." }, 400);
		}

		if (body.idleMinutes !== undefined) {
			if (typeof body.idleMinutes !== "number" || !Number.isInteger(body.idleMinutes) || body.idleMinutes < 1 || body.idleMinutes > 1440) {
				return json({ error: "Idle minutes must be an integer between 1 and 1440." }, 400);
			}
		}

		const next = await withSyncMutex(() => {
			const existing = readGithubSyncAuth();

			const enabled = typeof body.enabled === "boolean" ? body.enabled : (existing?.enabled === true);
			const repo = typeof body.repo === "string" ? body.repo.trim() : (existing?.repo ?? "");
			const branchRaw = typeof body.branch === "string" ? body.branch.trim() : (existing?.branch ?? "");
			const branch = branchRaw || DEFAULT_SYNC_BRANCH;
			if (!isValidBranchName(branch)) {
				throw new Error("Invalid branch name.");
			}

			const idleMinutes = typeof body.idleMinutes === "number"
				? body.idleMinutes
				: (existing?.idleMinutes ?? DEFAULT_SYNC_IDLE_MINUTES);

			let pat = existing?.pat ?? "";
			if (body.clearPat === true) {
				pat = "";
			} else if (typeof body.pat === "string" && body.pat.trim().length > 0) {
				pat = body.pat.trim();
			}

			const updated: GithubSyncAuth = { enabled, repo, branch, idleMinutes, pat };
			const targetChanged =
				(existing?.repo ?? "") !== repo ||
				(existing?.branch || DEFAULT_SYNC_BRANCH) !== branch;
			if (targetChanged) resetSyncState();

			writeGithubSyncAuth(updated);
			return updated;
		});

		notifySyncConfigChanged();
		emit("sync-changed", {});

		return json({
			config: toPublicConfig(next),
			status: getSyncStatusSnapshot({ busy: isAppBusyForSync() }),
		});
	} catch (error) {
		if (error instanceof CustomBodyLimitError) return json({ error: "Sync configuration request is too large." }, 413);
		if (error instanceof SyntaxError) return json({ error: "Invalid JSON." }, 400);
		return json({ error: error instanceof Error ? error.message : "Unable to save sync configuration." }, 500);
	}
}
