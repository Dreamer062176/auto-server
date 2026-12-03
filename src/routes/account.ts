import { Hono } from "hono";
import { ok, fail } from "../envelope";
import { authenticateAccess } from "../security";
import {
	credentials,
	microUsd,
	observe,
	publicBinding,
	personalModels,
} from "../gateway";
import { adminRequest, GatewayError } from "../newapi";
import type { UserRow } from "../db";

export const account = new Hono<{ Variables: { user: UserRow } }>();
const authenticate: import("hono").MiddlewareHandler<{
	Variables: { user: UserRow };
}> = async (c, next) => {
	const identity = await authenticateAccess(c.req.header("authorization"));
	if (!identity) return fail(401, "invalid_token");
	c.set("user", identity.user);
	c.header("cache-control", "no-store");
	const id = c.req.path.match(
		/^\/api\/v1\/users\/([^/]+)\/(balance|usages|payments)$/,
	)?.[1];
	if (id && decodeURIComponent(id) !== identity.user.id)
		return fail(403, "user_mismatch");
	await next();
};
account.use("/api/v1/users/*", authenticate);
account.use("/api/v1/gateway/*", authenticate);
account.get("/api/v1/users/me", (c) => {
	const u = c.get("user");
	return ok({
		id: u.id,
		email: u.email,
		displayName: u.name,
		photoUrl: "",
		createdAt: u.created_at,
		updatedAt: u.updated_at,
		organizations: [],
	});
});
account.get("/api/v1/gateway/credentials", async (c) =>
	ok(await credentials(c.get("user").id)),
);
account.get("/api/v1/gateway/status", async (c) => {
	const id = c.get("user").id;
	if (publicBinding(id).remoteUserId) await observe(id);
	return ok(publicBinding(id));
});
account.get("/api/v1/gateway/models", async (c) =>
	ok({ data: await personalModels(c.get("user").id) }),
);
account.get("/api/v1/users/:userId/balance", async (c) => {
	const remote = await observe(c.get("user").id);
	return ok({
		balance: microUsd(remote.quota),
		userId: c.get("user").id,
		quota: remote.quota,
		asOf: new Date().toISOString(),
	});
});
account.get("/api/v1/users/:userId/usages", async (c) => {
	const remote = await observe(c.get("user").id);
	const page = Number(c.req.query("page") ?? 1),
		size = Number(c.req.query("size") ?? 50);
	if (
		!Number.isSafeInteger(page) ||
		page < 1 ||
		page > 1000000 ||
		!Number.isSafeInteger(size) ||
		size < 1 ||
		size > 100
	)
		return fail(400, "invalid_pagination");
	const query = new URLSearchParams({
		username: remote.username,
		type: "2",
		p: String(page),
		page_size: String(size),
	});
	for (const name of ["start_timestamp", "end_timestamp"]) {
		const value = c.req.query(name);
		if (value !== undefined) {
			if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
				return fail(400, "invalid_time_range");
			query.set(name, value);
		}
	}
	if (
		query.has("start_timestamp") &&
		query.has("end_timestamp") &&
		Number(query.get("start_timestamp")) > Number(query.get("end_timestamp"))
	)
		return fail(400, "invalid_time_range");
	const model = c.req.query("model_name");
	if (model) query.set("model_name", model.slice(0, 200));
	const result = await adminRequest<{
		items: Record<string, unknown>[];
		total: number;
	}>(`/api/log/?${query}`);
	if (
		!Array.isArray(result?.items) ||
		!Number.isSafeInteger(result.total) ||
		result.total < 0
	)
		throw new GatewayError("gateway_invalid_response");
	const items = result.items.map((r) => {
		if (
			r.user_id !== remote.id ||
			r.username !== remote.username ||
			r.type !== 2
		)
			throw new GatewayError("gateway_log_user_mismatch");
		const quota = Number(r.quota),
			prompt = Number(r.prompt_tokens),
			completion = Number(r.completion_tokens),
			timestamp = Number(r.created_at);
		if (
			![quota, prompt, completion, timestamp, prompt + completion].every(
				Number.isSafeInteger,
			) ||
			prompt < 0 ||
			completion < 0 ||
			timestamp < 0 ||
			timestamp > 8640000000000
		)
			throw new GatewayError("gateway_invalid_usage");
		const credits = microUsd(quota);
		return {
			id: String(r.id),
			generationId: String(r.request_id || r.id),
			userId: c.get("user").id,
			organizationId: "",
			aiInferenceProviderName: "new-api",
			aiModelName: String(r.model_name ?? ""),
			aiModelTypeName: "",
			promptTokens: prompt,
			completionTokens: completion,
			totalTokens: prompt + completion,
			creditsUsed: credits,
			costUsd: credits / 1000000,
			createdAt: new Date(timestamp * 1000).toISOString(),
			operation: "chat",
			metadata: {},
		};
	});
	return ok({
		items,
		total: result.total,
		page,
		size,
		asOf: new Date().toISOString(),
	});
});
for (const endpoint of ["plan", "remote-config", "featurebase-token"])
	account.get(`/api/v1/users/me/${endpoint}`, () => ok(null));
account.get("/api/v1/users/:userId/payments", () =>
	ok({ paymentTransactions: [], items: [], total: 0, available: false }),
);
