import { Hono } from "hono";
import { findUserById } from "../db";
import { fail, ok } from "../envelope";
import { normalizeBearerToken, verifyAccessToken } from "../tokens";

export const account = new Hono();

/**
 * Consumed by sdk/packages/core/src/account/cline-account-service.ts.
 * Shape must match ClineAccountUser in core/src/account/types.ts:
 *   { id, email, displayName, photoUrl, createdAt, updatedAt, organizations }
 */
account.get("/api/v1/users/me", async (c) => {
	const token = normalizeBearerToken(c.req.header("authorization"));
	if (!token) return fail(401, "unauthorized");
	const claims = await verifyAccessToken(token);
	if (!claims) return fail(401, "invalid_token");
	const user = findUserById(claims.sub);
	if (!user || user.status !== "active") return fail(401, "invalid_token");
	return ok({
		id: user.id,
		email: user.email,
		displayName: user.name,
		photoUrl: "",
		createdAt: user.created_at,
		updatedAt: user.updated_at,
		organizations: [],
	});
});

/**
 * Model-gateway credentials for the logged-in user. The client reads this after
 * login and configures the OpenAI-compatible provider (base = new-api /v1,
 * apiKey = the admin-bound sk-... key). Returns bound:false when nothing is set.
 */
account.get("/api/v1/gateway/credentials", async (c) => {
	const token = normalizeBearerToken(c.req.header("authorization"));
	if (!token) return fail(401, "unauthorized");
	const claims = await verifyAccessToken(token);
	if (!claims) return fail(401, "invalid_token");
	const user = findUserById(claims.sub);
	if (!user || user.status !== "active") return fail(401, "invalid_token");
	const rawBase = (
		user.newapi_base ||
		process.env.NEWAPI_CLIENT_BASE_URL ||
		process.env.NEWAPI_BASE_URL ||
		""
	)
		.trim()
		.replace(/\/+$/, "");
	const apiKey = user.newapi_token?.trim() || "";
	if (!apiKey || !rawBase) return ok({ bound: false, baseUrl: null, apiKey: null });
	return ok({ bound: true, baseUrl: `${rawBase}/v1`, apiKey });
});

/**
 * Billing bridge to the new-api dashboard API — SERVER-SIDE ONLY.
 *
 * The Cline client never talks to new-api directly. It calls these auth-server
 * routes with its own bearer; we resolve the user, then use that user's
 * admin-bound new-api *access token* (系统访问令牌, scopes profile:read +
 * usage:read — NOT the sk- model key) to read the new-api backend and reshape
 * the answer into the Cline contract. The access token stays here and is never
 * returned to the client.
 *
 * Sources:
 *   /api/user/self -> data.quota (remaining, integer quota units)   [profile:read]
 *   /api/log/self  -> data.items[]: {model_name, quota, prompt_tokens,
 *                      completion_tokens, created_at, type, ...}      [usage:read]
 * new-api quota is an integer measured in 1/QUOTA_PER_UNIT USD (default 500000).
 * The Cline view formats every credit figure as `value / 1_000_000` with a "$"
 * prefix (formatCreditBalance), so the wire unit here is MICRO-DOLLARS
 * (1 USD = 1_000_000). On a missing token or upstream error we return 0 / an
 * empty list rather than failing, so the UI shows "$0.00" instead of logging out.
 */
const BILLING_TIMEOUT_MS = Number(process.env.NEWAPI_BILLING_TIMEOUT_MS ?? 15_000);
const QUOTA_PER_UNIT = Number(process.env.NEWAPI_QUOTA_PER_UNIT ?? 500_000) || 500_000;
const USAGE_PAGE_SIZE = Number(process.env.NEWAPI_USAGE_PAGE_SIZE ?? 50) || 50;

function quotaToMicroUsd(quota: number): number {
	return Math.round((quota / QUOTA_PER_UNIT) * 1_000_000);
}

function gatewayBase(): string {
	return (
		process.env.NEWAPI_BASE_URL ??
		process.env.NEWAPI_CLIENT_BASE_URL ??
		""
	)
		.trim()
		.replace(/\/+$/, "");
}

async function fetchSelfQuota(accessToken: string): Promise<number | null> {
	const base = gatewayBase();
	if (!base || !accessToken) return null;
	const res = await fetch(`${base}/api/user/self`, {
		headers: { authorization: `Bearer ${accessToken}` },
		signal: AbortSignal.timeout(BILLING_TIMEOUT_MS),
	});
	if (!res.ok) return null;
	const body = (await res.json()) as { success?: boolean; data?: { quota?: number } };
	if (!body.success || typeof body.data?.quota !== "number") return null;
	return body.data.quota;
}

interface NewApiLogRow {
	id?: number;
	type?: number;
	model_name?: string;
	quota?: number;
	prompt_tokens?: number;
	completion_tokens?: number;
	created_at?: number;
	channel_name?: string;
	request_id?: string;
}

interface UsageItem {
	aiInferenceProviderName: string;
	aiModelName: string;
	aiModelTypeName: string;
	completionTokens: number;
	costUsd: number;
	createdAt: string;
	creditsUsed: number;
	generationId: string;
	id: string;
	metadata: { additionalProp1: string; additionalProp2: string; additionalProp3: string };
	operation?: string;
	organizationId: string;
	promptTokens: number;
	totalTokens: number;
	userId: string;
}

async function fetchSelfUsages(accessToken: string, userId: string): Promise<UsageItem[]> {
	const base = gatewayBase();
	if (!base || !accessToken) return [];
	const res = await fetch(`${base}/api/log/self?page=1&size=${USAGE_PAGE_SIZE}&type=2`, {
		headers: { authorization: `Bearer ${accessToken}` },
		signal: AbortSignal.timeout(BILLING_TIMEOUT_MS),
	});
	if (!res.ok) return [];
	const body = (await res.json()) as { success?: boolean; data?: { items?: NewApiLogRow[] } };
	if (!body.success) return [];
	return (body.data?.items ?? [])
		.filter((r) => r.type === 2) // consume rows only (LogTypeConsume)
		.map((r) => {
			const prompt = r.prompt_tokens ?? 0;
			const completion = r.completion_tokens ?? 0;
			return {
				aiInferenceProviderName: r.channel_name || "new-api",
				aiModelName: r.model_name || "unknown",
				aiModelTypeName: "",
				completionTokens: completion,
				costUsd: (r.quota ?? 0) / QUOTA_PER_UNIT,
				createdAt: new Date((r.created_at ?? 0) * 1000).toISOString(),
				creditsUsed: quotaToMicroUsd(r.quota ?? 0),
				generationId: r.request_id || String(r.id ?? ""),
				id: String(r.id ?? ""),
				metadata: { additionalProp1: "", additionalProp2: "", additionalProp3: "" },
				operation: "chat",
				organizationId: "",
				promptTokens: prompt,
				totalTokens: prompt + completion,
				userId,
			};
		});
}

account.get("/api/v1/users/:userId/balance", async (c) => {
	const token = normalizeBearerToken(c.req.header("authorization"));
	if (!token) return fail(401, "unauthorized");
	const claims = await verifyAccessToken(token);
	if (!claims) return fail(401, "invalid_token");
	const user = findUserById(claims.sub);
	if (!user || user.status !== "active") return fail(401, "invalid_token");
	const accessToken = user.newapi_access_token?.trim() || "";
	let balance = 0;
	if (accessToken) {
		try {
			const quota = await fetchSelfQuota(accessToken);
			if (quota !== null) balance = quotaToMicroUsd(quota);
		} catch (err) {
			console.error("[auth-server] balance fetch failed:", err);
		}
	}
	return ok({ balance, userId: user.id });
});

account.get("/api/v1/users/:userId/usages", async (c) => {
	const token = normalizeBearerToken(c.req.header("authorization"));
	if (!token) return fail(401, "unauthorized");
	const claims = await verifyAccessToken(token);
	if (!claims) return fail(401, "invalid_token");
	const user = findUserById(claims.sub);
	if (!user || user.status !== "active") return fail(401, "invalid_token");
	const accessToken = user.newapi_access_token?.trim() || "";
	let items: UsageItem[] = [];
	if (accessToken) {
		try {
			items = await fetchSelfUsages(accessToken, user.id);
		} catch (err) {
			console.error("[auth-server] usages fetch failed:", err);
		}
	}
	return ok({ items, total: items.length });
});

/**
 * Stub endpoints for account UI sections that are not implemented yet.
 * The client treats {success:true,data:null} as "no data" without logging out.
 */
const nullData = (c: { json: (body: unknown) => Response }) =>
	c.json({ success: true, data: null });

account.get("/api/v1/users/me/plan", nullData);
account.get("/api/v1/users/me/remote-config", nullData);
account.get("/api/v1/users/me/featurebase-token", nullData);
account.get("/api/v1/users/:userId/payments", (c) =>
	c.json({ success: true, data: { items: [], total: 0 } }),
);
