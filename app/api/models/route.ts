import { modelCatalogHttp, refreshConnectionCatalog, refreshModelCatalog } from "@/src/server";
import type { ModelCatalogHttpRefreshResponse } from "@/src/core";

const headers = { "Cache-Control": "no-store" };

/**
 * The model picker's data (model-control wave): pi-ai's configured-provider
 * catalog as client-safe DTOs — id/name/cost/context/modality plus each
 * model's supported thinking levels. Reads bundled and locally saved
 * metadata; the existing connection catalogs still refresh independently.
 */
const CONNECTION_REFRESH_TTL_MS = 60_000;
const gModels = globalThis as typeof globalThis & { __lhModelsLastRefreshAt?: number; __lhModelsRefreshing?: boolean };

export async function GET() {
	// This response already refreshes its catalog readers. Still publish connection
	// status/authority changes, but don't invalidate the read that requested them.
	const now = Date.now();
	const last = gModels.__lhModelsLastRefreshAt ?? 0;
	if (last === 0) {
		await refreshConnectionCatalog(undefined, { notifyCatalogReaders: false });
		gModels.__lhModelsLastRefreshAt = Date.now();
	} else if (now - last >= CONNECTION_REFRESH_TTL_MS && !gModels.__lhModelsRefreshing) {
		gModels.__lhModelsRefreshing = true;
		void refreshConnectionCatalog(undefined, { notifyCatalogReaders: true })
			.finally(() => {
				gModels.__lhModelsLastRefreshAt = Date.now();
				gModels.__lhModelsRefreshing = false;
			});
	}
	return Response.json(modelCatalogHttp(), { headers });
}

/** Only this explicit action may contact pi.dev. The API Proxy guards it. */
export async function POST() {
	let outcome;
	try { outcome = await refreshModelCatalog(); }
	catch { return Response.json({ error: "Model catalog refresh failed" }, { status: 502, headers }); }
	return Response.json({ outcome, catalog: modelCatalogHttp() } satisfies ModelCatalogHttpRefreshResponse, { headers });
}
