import { DEFAULT_SYNC_BRANCH } from "@/src/core";
import { CustomBodyLimitError, readBoundedJson, readGithubSyncAuth, testGithubConnection } from "@/src/server";

export const dynamic = "force-dynamic";

const json = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
	try {
		const raw = await readBoundedJson(request, 32 * 1024, true);
		const body = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
		const saved = readGithubSyncAuth();

		const repo = typeof body.repo === "string" ? body.repo.trim() : (saved?.repo ?? "");
		const branch =
			typeof body.branch === "string"
				? (body.branch.trim() || DEFAULT_SYNC_BRANCH)
				: (saved?.branch || DEFAULT_SYNC_BRANCH);
		const pat = typeof body.pat === "string" && body.pat.trim() ? body.pat.trim() : (saved?.pat ?? "");

		const result = await testGithubConnection({ repo, branch, pat });
		return json(result);
	} catch (error) {
		if (error instanceof CustomBodyLimitError) return json({ ok: false, error: "Request body is too large." }, 413);
		if (error instanceof SyntaxError) return json({ ok: false, error: "Invalid JSON." }, 400);
		return json({ ok: false, error: error instanceof Error ? error.message : "Connection test failed." }, 500);
	}
}
