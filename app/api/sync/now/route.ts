import { getSyncStatusSnapshot, isAppBusyForSync, readGithubSyncAuth, runManualSync } from "@/src/server";

export const dynamic = "force-dynamic";

const json = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST() {
	const auth = readGithubSyncAuth();
	if (!auth?.enabled || !auth.repo.trim() || !auth.pat.trim()) {
		return json({ ok: false, error: "Sync is not enabled or configured." }, 400);
	}
	if (isAppBusyForSync()) {
		return json(
			{
				ok: false,
				busy: true,
				error: "Wait for active turns or background tasks to finish before syncing.",
			},
			409,
		);
	}
	const result = await runManualSync();
	const status = getSyncStatusSnapshot({ busy: isAppBusyForSync() });
	return json(
		{
			ok: result.ok,
			...(result.error ? { error: result.error } : {}),
			result,
			status,
		},
		result.ok ? 200 : (result.offline ? 503 : 422),
	);
}
