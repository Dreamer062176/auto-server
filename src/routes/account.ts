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
 * Stub endpoints for account UI sections that are not implemented yet.
 * The client treats {success:true,data:null} as "no data" without logging out.
 */
const nullData = (c: { json: (body: unknown) => Response }) =>
	c.json({ success: true, data: null });

account.get("/api/v1/users/me/plan", nullData);
account.get("/api/v1/users/me/remote-config", nullData);
account.get("/api/v1/users/me/featurebase-token", nullData);
account.get("/api/v1/users/:userId/balance", nullData);
account.get("/api/v1/users/:userId/usages", (c) =>
	c.json({ success: true, data: { items: [], total: 0 } }),
);
account.get("/api/v1/users/:userId/payments", (c) =>
	c.json({ success: true, data: { items: [], total: 0 } }),
);
