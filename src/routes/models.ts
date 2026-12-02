import { Hono } from "hono";

export const models = new Hono();

/**
 * Cline recommended-models feed — a thin proxy over the new-api gateway.
 *
 * The client's `cline` provider builds its model picker from this endpoint
 * (see sdk/packages/llms/src/catalog/catalog-cline-recommended.ts): it GETs
 * `${apiBaseUrl}/api/v1/ai/cline/recommended-models` and reads the `free`
 * bucket to populate the `cline` catalog. Two contract quirks matter here:
 *
 *  1. The client sends NO bearer token on this request (buildClineClientHeaders
 *     only sets client-type/version/platform), so we cannot resolve a per-user
 *     bound key. We authenticate to new-api with a server-side token instead.
 *  2. The client JSON-parses the body straight into ClineRecommendedModelsPayload,
 *     so this returns the RAW payload — NOT the {success,data} envelope.
 *
 * new-api `/v1/models` is behind TokenAuth (relay-router.go), which accepts a
 * regular API token (sk-...), NOT the admin "system access token". Configure a
 * dedicated sk- token via NEWAPI_MODELS_TOKEN (falls back to NEWAPI_ADMIN_TOKEN).
 */

const CACHE_TTL_MS = Number(process.env.NEWAPI_MODELS_CACHE_TTL_MS ?? 60_000);
const UPSTREAM_TIMEOUT_MS = Number(process.env.NEWAPI_MODELS_TIMEOUT_MS ?? 15_000);

type RecommendedEntry = { id: string; name?: string; description?: string };

// Module-level cache; the model list changes rarely, so a short TTL keeps the
// gateway from being hammered on every client launch/picker open.
let cache: { at: number; free: RecommendedEntry[] } | null = null;

function gatewayBase(): string {
	return (
		process.env.NEWAPI_BASE_URL ??
		process.env.NEWAPI_CLIENT_BASE_URL ??
		""
	)
		.trim()
		.replace(/\/+$/, "");
}

function modelsToken(): string {
	return (process.env.NEWAPI_MODELS_TOKEN ?? process.env.NEWAPI_ADMIN_TOKEN ?? "")
		.trim();
}

/** Fetch the gateway's model ids and map them to recommended-model entries. */
async function fetchGatewayModels(): Promise<RecommendedEntry[]> {
	const base = gatewayBase();
	const key = modelsToken();
	if (!base || !key) return [];

	const res = await fetch(`${base}/v1/models`, {
		headers: { authorization: `Bearer ${key}` },
		signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
	});
	if (!res.ok) {
		throw new Error(`new-api /v1/models -> HTTP ${res.status}`);
	}

	const body = (await res.json()) as { data?: Array<{ id?: string }> };
	const seen = new Set<string>();
	const out: RecommendedEntry[] = [];
	for (const m of body.data ?? []) {
		const id = m.id?.trim();
		if (!id || seen.has(id)) continue;
		seen.add(id);
		out.push({ id, name: id });
	}
	return out;
}

models.get("/api/v1/ai/cline/recommended-models", async (c) => {
	const isFresh = cache !== null && Date.now() - cache.at < CACHE_TTL_MS;
	if (!isFresh) {
		try {
			const free = await fetchGatewayModels();
			cache = { at: Date.now(), free };
		} catch (err) {
			console.error("[auth-server] recommended-models fetch failed:", err);
			// Serve stale data if we have any; otherwise return an empty list so
			// the client falls back to its bundled catalog instead of erroring.
			if (!cache) cache = { at: 0, free: [] };
		}
	}
	return c.json({ free: cache!.free });
});
