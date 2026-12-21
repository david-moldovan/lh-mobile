import { runQuitFlush } from "@/src/server";

export const dynamic = "force-dynamic";

const json = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST() {
	const outcome = await runQuitFlush();
	if (outcome.ok) {
		return json({ ok: true, skipped: outcome.skipped }, 200);
	}
	return json(
		{
			ok: false,
			skipped: false,
			error: outcome.error,
			offline: Boolean(outcome.offline),
		},
		503,
	);
}
