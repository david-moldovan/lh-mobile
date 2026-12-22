import { emit } from "@/src/core";
import { dismissSyncConflicts, getSyncStatusSnapshot, isAppBusyForSync } from "@/src/server";

export const dynamic = "force-dynamic";

export async function POST() {
	await dismissSyncConflicts();
	emit("sync-changed", {});
	return Response.json(
		{ status: getSyncStatusSnapshot({ busy: isAppBusyForSync() }) },
		{ status: 200, headers: { "Cache-Control": "no-store" } },
	);
}
