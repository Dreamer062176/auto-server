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
	const pb = publicBinding(id);
	try {
		if (pb.tokenId || pb.remoteUserId) await observe(id);
	} catch (e) {
		// Upstream failures must not hide the locally cached binding state.
		if (!(e instanceof GatewayError)) throw e;
	}
	return ok(pb);
});
account.get("/api/v1/gateway/models", async (c) =>
	// Field is `models`, not a nested `data`, so the envelope decodes to
	// `{ success, data: { models: [...] } }` for clients.
	ok({ models: await personalModels(c.get("user").id) }),
);
account.get("/api/v1/users/:userId/balance", async (c) => {
	const userId = c.get("user").id,
		asOf = new Date().toISOString();
	try {
		const state = await observe(userId);
		return ok({
			balance: microUsd(state.quota),
			userId,
			quota: state.quota,
			asOf,
		});
	} catch (e) {
		// Unbound users and upstream failures degrade to zero instead of
		// breaking the client account page.
		if (!(e instanceof GatewayError)) throw e;
		return ok({
			balance: 0,
			userId,
			quota: 0,
			degraded: true,
			reason: e.code,
			asOf,
		});
	}
});
account.get("/api/v1/users/:userId/usages", async (c) => {
	const userId = c.get("user").id;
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
	const asOf = new Date().toISOString();
	const degraded = (reason: string) =>
		ok({
			items: [],
			total: 0,
			page,
			size,
			degraded: true,
			reason,
			asOf,
		});
	let state: Awaited<ReturnType<typeof observe>>;
	try {
		state = await observe(userId);
	} catch (e) {
		if (!(e instanceof GatewayError)) throw e;
		return degraded(e.code);
	}
	const query = new URLSearchParams({ type: "2", p: String(page), page_size: String(size) });
	// A per-key wallet attributes usage by token_name; a legacy user binding
	// still filters by its new-api username.
	if (state.kind === "token") query.set("token_name", state.name);
	else query.set("username", state.name);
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
	let result: { items: Record<string, unknown>[]; total: number };
	try {
		result = await adminRequest<{
			items: Record<string, unknown>[];
			total: number;
		}>(`/api/log/?${query}`);
		if (
			!Array.isArray(result?.items) ||
			!Number.isSafeInteger(result.total) ||
			result.total < 0
		)
			throw new GatewayError("gateway_invalid_response");
	} catch (e) {
		if (!(e instanceof GatewayError)) throw e;
		return degraded(e.code);
	}
	// A single malformed row skips itself instead of failing the whole page.
	let skipped = 0;
	const items = result.items
		.map((r) => {
			const ownerOk =
				state.kind === "token"
					? r.token_name === state.name && r.token_id === state.id
					: r.user_id === state.id && r.username === state.name;
			if (!ownerOk || r.type !== 2) return null;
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
				return null;
			let credits: number;
			try {
				credits = microUsd(quota);
			} catch {
				return null;
			}
			return {
				id: String(r.id),
				generationId: String(r.request_id || r.id),
				userId,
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
		})
		.filter((item) => {
			if (!item) skipped += 1;
			return !!item;
		});
	return ok({ items, total: result.total, page, size, skipped, asOf });
});
for (const endpoint of ["plan", "remote-config", "featurebase-token"])
	account.get(`/api/v1/users/me/${endpoint}`, () => ok(null));
account.get("/api/v1/users/:userId/payments", () =>
	ok({ paymentTransactions: [], items: [], total: 0, available: false }),
);
