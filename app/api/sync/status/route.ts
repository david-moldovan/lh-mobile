import { getSyncStatusSnapshot, isAppBusyForSync } from "@/src/server";

export const dynamic = "force-dynamic";

export async function GET() {
	return Response.json(getSyncStatusSnapshot({ busy: isAppBusyForSync() }), {
		headers: { "Cache-Control": "no-store" },
	});
}
