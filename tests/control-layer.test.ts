import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";

const dir = mkdtempSync(join(tmpdir(), "auth-control-tests-"));
const adminToken = "test-admin-pat-only-one";
// The administrator account that owns the PAT and the shared wallet pool.
const adminRemoteId = 1;
let nextUserId = 40,
	nextTokenId = 500,
	poolQuota = 0,
	loseCreate = false,
	failLogs = false,
	wrongLogs = false,
	manageProof = true;
let revealWithPrefix = false;
// Legacy per-user new-api accounts (kept only for the manual-binding fallback).
const remoteUsers = new Map<
	number,
	{ id: number; username: string; status: number; role: number; quota: number }
>();
const keys = new Map<string, number>(); // legacy sk- -> remote user id
// Per-key wallet model: every API key lives under the admin account and its
// RemainQuota is the individual budget. The sk- string is deterministic so the
// data-plane mock can attribute requests back to the owning token.
interface MockToken {
	id: number;
	name: string;
	status: number;
	remain_quota: number;
	used_quota: number;
	unlimited_quota: boolean;
	expired_time: number;
	group: string;
	model_limits_enabled: boolean;
	model_limits: string;
	allow_ips: string | null;
	cross_group_retry: boolean;
	allow_user_quota_query: boolean;
}
const tokens = new Map<number, MockToken>();
// The upstream masked view carries every mutable field the server echoes
// back on a full UpdateToken write.
const masked = (t: MockToken) => ({ ...t });
const seen: { path: string; auth: string; query: URLSearchParams }[] = [];
const upstream = Bun.serve({
	hostname: "127.0.0.1",
	port: 0,
	async fetch(req) {
		const u = new URL(req.url),
			auth = req.headers.get("authorization") ?? "";
		seen.push({ path: u.pathname, auth, query: u.searchParams });
		const ok = (data: unknown) => Response.json({ success: true, data });
		// ---------- data plane: personal key lists models and streams ----------
		if (u.pathname === "/v1/models" || u.pathname === "/v1/chat/completions") {
			const bearer = auth.replace("Bearer ", "");
			const tokenMatch = bearer.match(/^sk-token-(\d+)$/);
			const tokenId = tokenMatch ? Number(tokenMatch[1]) : undefined;
			const token = tokenId != null ? tokens.get(tokenId) : undefined;
			const legacyId = keys.get(bearer);
			const legacyOk =
				legacyId != null && remoteUsers.get(legacyId)?.status === 1;
			if (token?.status !== 1 && !legacyOk)
				return new Response("denied", { status: 401 });
			const modelId = token?.status === 1 ? token.id : legacyId!;
			if (u.pathname === "/v1/models")
				return Response.json({
					data: [{ id: `model-${modelId}` }, { id: `model-${modelId}` }],
				});
			const body = (await req.json()) as { model: string };
			if (body.model !== `model-${modelId}`)
				return new Response("unknown model", { status: 400 });
			return new Response(
				'data: {"choices":[{"delta":{"content":"fixture reply"}}]}\n\ndata: [DONE]\n\n',
				{ headers: { "content-type": "text/event-stream" } },
			);
		}
		// ---------- control plane: everything below needs the admin PAT ----------
		if (auth !== `Bearer ${adminToken}`)
			return new Response("denied", { status: 403 });
		if (u.pathname === "/api/user/self")
			return ok({ id: adminRemoteId, quota: poolQuota });
		// ---------- per-key wallet endpoints ----------
		if (u.pathname === "/api/token/search")
			return ok({
				items: [...tokens.values()]
					.filter((t) => t.name.includes(u.searchParams.get("keyword") ?? ""))
					.map(masked),
				total: tokens.size,
			});
		if (u.pathname === "/api/token/" && req.method === "GET")
			return ok({ items: [...tokens.values()].map(masked), total: tokens.size });
		if (u.pathname === "/api/token/" && req.method === "POST") {
			const b = (await req.json()) as any;
			const token: MockToken = {
				id: ++nextTokenId,
				name: String(b.name),
				status: 1,
				remain_quota: Number(b.remain_quota) || 0,
				used_quota: 0,
				unlimited_quota: !!b.unlimited_quota,
				expired_time: Number(b.expired_time),
				group: String(b.group ?? ""),
				model_limits_enabled: !!b.model_limits_enabled,
				model_limits: String(b.model_limits ?? ""),
				allow_ips: b.allow_ips ? String(b.allow_ips) : null,
				cross_group_retry: !!b.cross_group_retry,
				// Mirrors new-api AddToken: an omitted quota-query flag defaults
				// to enabled, so a server that stops sending false regresses here.
				allow_user_quota_query:
					b.allow_user_quota_query === undefined
						? true
						: !!b.allow_user_quota_query,
			};
			tokens.set(token.id, token);
			if (loseCreate) {
				loseCreate = false;
				return new Response("lost reply", { status: 503 });
			}
			return ok(undefined);
		}
		if (u.pathname === "/api/token/" && req.method === "PUT") {
			const b = (await req.json()) as any;
			const token = tokens.get(Number(b.id));
			if (!token) return new Response("not found", { status: 404 });
			// Faithful to UpdateToken: enabling an exhausted/expired row is
			// rejected against the STORED values, on both write branches.
			if (Number(b.status) === 1 && token.status !== 1) {
				if (token.status === 4 && token.remain_quota <= 0 && !token.unlimited_quota)
					return Response.json(
						{ success: false, message: "token quota is exhausted" },
						{ status: 403 },
					);
				if (token.status === 3 && token.expired_time !== -1)
					return Response.json(
						{ success: false, message: "token has expired" },
						{ status: 403 },
					);
			}
			if (u.searchParams.get("status_only") === "1") {
				token.status = Number(b.status);
			} else {
				// Full update copies the request over the row, zeroing anything
				// the client failed to echo back.
				token.name = String(b.name);
				token.expired_time = Number(b.expired_time);
				token.remain_quota = Number(b.remain_quota) || 0;
				token.unlimited_quota = !!b.unlimited_quota;
				token.group = String(b.group ?? "");
				token.model_limits_enabled = !!b.model_limits_enabled;
				token.model_limits = String(b.model_limits ?? "");
				token.allow_ips = b.allow_ips ? String(b.allow_ips) : null;
				token.cross_group_retry = !!b.cross_group_retry;
				if (b.allow_user_quota_query !== undefined)
					token.allow_user_quota_query = !!b.allow_user_quota_query;
				token.status = Number(b.status);
			}
			return ok(masked(token));
		}
		const reveal = u.pathname.match(/^\/api\/token\/(\d+)\/key$/);
		if (reveal && req.method === "POST")
			return tokens.has(Number(reveal[1]))
				? ok({ key: `${revealWithPrefix ? "sk-" : ""}token-${reveal[1]}` })
				: new Response("not found", { status: 404 });
		const tokenId = u.pathname.match(/^\/api\/token\/(\d+)$/)?.[1];
		if (tokenId)
			return tokens.has(Number(tokenId))
				? ok(masked(tokens.get(Number(tokenId))!))
				: new Response("not found", { status: 404 });
		// ---------- legacy user endpoints (manual-binding fallback + probe) ----------
		if (u.pathname === "/api/user/search")
			return ok({
				items: [...remoteUsers.values()].filter((x) =>
					x.username.includes(u.searchParams.get("keyword") ?? ""),
				),
				total: remoteUsers.size,
			});
		if (u.pathname === "/api/user/" && req.method === "POST") {
			const b = (await req.json()) as any;
			const user = {
				id: ++nextUserId,
				username: b.username,
				status: 1,
				role: 1,
				quota: 750000,
			};
			remoteUsers.set(user.id, user);
			return ok(undefined);
		}
		if (u.pathname === "/api/user/" && req.method === "GET")
			return ok({ items: [...remoteUsers.values()], total: remoteUsers.size });
		if (u.pathname === "/api/user/manage") {
			const b = (await req.json()) as any;
			// Funding the shared pool must always succeed; only legacy account
			// enable/disable is gated behind the step-up proof flag for the probe.
			if (b.action === "add_quota") {
				poolQuota += Number(b.value) || 0;
				return ok({});
			}
			if (manageProof)
				return Response.json(
					{ success: false, code: "SECURITY_PROOF_REQUIRED" },
					{ status: 403 },
				);
			const target = remoteUsers.get(b.id);
			if (target) target.status = b.action === "disable" ? 2 : 1;
			return ok({});
		}
		const userId = u.pathname.match(/^\/api\/user\/(\d+)$/)?.[1];
		if (userId)
			return remoteUsers.has(Number(userId))
				? ok(remoteUsers.get(Number(userId)))
				: new Response("not found", { status: 404 });
		if (u.pathname === "/api/log/") {
			if (failLogs) return new Response("bad gateway", { status: 503 });
			const tokenName = u.searchParams.get("token_name");
			if (tokenName) {
				const token = [...tokens.values()].find((x) => x.name === tokenName);
				return ok({
					total: 7,
					items: token
						? [
								{
									id: 1,
									token_id: wrongLogs ? 999 : token.id,
									token_name: token.name,
									user_id: adminRemoteId,
									username: "admin",
									type: 2,
									quota: 25000,
									model_name: `model-${token.id}`,
									prompt_tokens: 10,
									completion_tokens: 20,
									created_at: 1700000000,
									request_id: "request-1",
									other: { secret: "must-not-leak" },
									channel: 99,
								},
							]
						: [],
				});
			}
			const remote = [...remoteUsers.values()].find(
				(x) => x.username === u.searchParams.get("username"),
			);
			return ok({
				total: 7,
				items: remote
					? [
							{
								id: 1,
								user_id: wrongLogs ? 999 : remote.id,
								username: remote.username,
								type: 2,
								quota: 25000,
								model_name: `model-${remote.id}`,
								prompt_tokens: 10,
								completion_tokens: 20,
								created_at: 1700000000,
								request_id: "request-1",
								other: { secret: "must-not-leak" },
								channel: 99,
							},
						]
					: [],
			});
		}
		return new Response("missing", { status: 404 });
	},
});
process.env.NODE_ENV = "test";
process.env.CREDENTIAL_ENCRYPTION_SECRET =
	"test-encryption-" + crypto.randomUUID();
process.env.DB_PATH = join(dir, "test.db");
process.env.RESOURCES_DIR = join(dir, "resources");
process.env.APP_SECRET = "test-app-secret-" + crypto.randomUUID();
process.env.NEWAPI_BASE_URL = upstream.url.origin;
process.env.NEWAPI_CLIENT_BASE_URL = upstream.url.origin;
process.env.NEWAPI_ADMIN_TOKEN = adminToken;
process.env.NEWAPI_KEY_INITIAL_QUOTA = "750000";
process.env.BASE_URL = "http://localhost";
process.env.NEWAPI_TIMEOUT_MS = "1000";
const { app } = await import("../src/app");
const store = await import("../src/db");
const gateway = await import("../src/gateway");
const gs = await import("../src/gateway-store");
const newapi = await import("../src/newapi");
const vault = await import("../src/vault");
const hash = await Bun.password.hash("test-pass-123");
const admin = store.createUser("admin@test.local", hash, "Admin");
store.setUserRole(admin.id, "admin");
const adminCookie = `sid=${store.createWebSession(admin.id)}`;
const user = store.createUser("a@test.local", hash, "A");
const other = store.createUser("b@test.local", hash, "B");
async function call(
	path: string,
	method = "GET",
	body?: unknown,
	headers: Record<string, string> = {},
) {
	const response = await app.request("http://localhost" + path, {
		method,
		headers: {
			...headers,
			...(body === undefined ? {} : { "content-type": "application/json" }),
		},
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	return {
		status: response.status,
		json: (await response.json()) as any,
		response,
	};
}
async function oauth(userId: string) {
	const redirect = "http://127.0.0.1:48801/auth",
		code = store.createAuthCode(userId, redirect);
	const r = await call("/api/v1/auth/token", "POST", {
		grant_type: "authorization_code",
		code,
		redirect_uri: redirect,
	});
	expect(r.status).toBe(200);
	return r.json.data;
}
const adminHeaders = { cookie: adminCookie };
let token = "",
	refresh = "",
	key = "",
	tokenId = 0;

describe("admin interface contracts", () => {
	test("account pages expose auto-key workflow and safe deletion destination", async () => {
		const home = await app.request("http://localhost/admin", {
			headers: adminHeaders,
		});
		const html = await home.text();
		expect(home.headers.get("referrer-policy")).toBe("same-origin");
		expect(html).toContain('aria-current="page"');
		expect(html).toContain('href="/admin/users/new"');
		expect(html).toContain("打开档案");
		expect(html).not.toContain(adminToken);
		const detail = await (
			await app.request(`http://localhost/admin/users/${other.id}`, {
				headers: adminHeaders,
			})
		).text();
		expect(detail).toContain('data-success="/admin"');
		expect(detail).toContain("删除未关联的本地账号");
		const binding = await (
			await app.request(`http://localhost/admin/users/${other.id}/gateway`, {
				headers: adminHeaders,
			})
		).text();
		expect(binding).toContain("自动建钥");
		expect(binding).toContain(`action="/admin/users/${encodeURIComponent(other.id)}/provision"`);
		expect(binding).not.toContain(adminToken);
	});
	test("multipart resource validation returns actionable JSON without losing form context", async () => {
		for (const values of [
			{ type: "unknown", id: "demo", name: "Demo", args: "owner/repo" },
			{ type: "skill", id: "demo", name: "Demo", args: "" },
			{ type: "skill", id: "demo", name: "Demo", args: "owner/repo", env: "{" },
		]) {
			const form = new FormData();
			for (const [key, value] of Object.entries(values)) form.set(key, value);
			const r = await app.request(
				"http://localhost/admin/resources/save?format=json",
				{ method: "POST", headers: adminHeaders, body: form },
			);
			expect(r.status).toBe(400);
			expect(r.headers.get("content-type")).toContain("application/json");
			const error = (await r.json()) as any;
			expect(error.error).toBe("invalid_resource");
			expect(error.message).not.toBe("invalid_resource");
		}
	});
	test("reauthentication returns to deep admin paths and rejects external redirects", async () => {
		for (const [next, expected] of [
			[`/admin/users/${user.id}/gateway`, `/admin/users/${user.id}/gateway`],
			["/admin/resources?view=all", "/admin/resources?view=all"],
			["//evil.example", "/"],
			["/admin\\evil.example", "/"],
			["/administrator", "/"],
		]) {
			const form = new FormData();
			form.set("email", admin.email);
			form.set("password", "test-pass-123");
			form.set("next", next!);
			const r = await app.request("http://localhost/login", {
				method: "POST",
				body: form,
			});
			expect(r.status).toBe(302);
			expect(r.headers.get("location")).toBe(expected!);
		}
		const stale = store.createWebSession(admin.id);
		store.db
			.query("UPDATE sessions SET expires_at=? WHERE id=?")
			.run(
				Date.now() + store.WEB_SESSION_TTL_MS - 16 * 60 * 1000,
				store.hashToken(stale),
			);
		const r = await call(
			`/admin/users/${other.id}/password?format=json`,
			"POST",
			{ password: "changed-pass-123" },
			{ cookie: `sid=${stale}` },
		);
		expect(r.status).toBe(403);
		expect(r.json.error).toBe("admin_reauthentication_required");
	});
});

describe("per-key wallet control layer", () => {
	test("provisioning mints an admin-owned key, seals it and reaches ready", async () => {
		const r = await call(
			`/admin/users/${user.id}/provision?format=json`,
			"POST",
			{},
			adminHeaders,
		);
		expect(r.json.data.operation.state).toBe("succeeded");
		expect(r.json.data.initialPassword).toBeUndefined();
		const b = gs.bindingFor(user.id);
		tokenId = b.token_id!;
		expect(Number.isSafeInteger(tokenId) && tokenId > 0).toBe(true);
		expect(b.token_name).toStartWith("ac_");
		expect(b.state).toBe("ready");
		expect(b.key_cipher).toBeTruthy();
		expect(b.remote_id).toBeNull();
		expect(tokens.size).toBe(1);
		// The admin shared pool is funded once, matching the key's initial budget.
		expect(poolQuota).toBe(750000);
		key = vault.unseal(b.key_cipher!, user.id);
		expect(key).toBe(`sk-token-${tokenId}`);
		// The wallet key must never expose the admin shared pool balance.
		expect(tokens.get(tokenId)!.allow_user_quota_query).toBe(false);
		// Re-running provisioning is idempotent: no second key, no re-funding.
		const again = await call(
			`/admin/users/${user.id}/provision?format=json`,
			"POST",
			{},
			adminHeaders,
		);
		expect(again.json.data.operation.state).toBe("succeeded");
		expect(tokens.size).toBe(1);
		expect(poolQuota).toBe(750000);
		expect(JSON.stringify(store.db.query("SELECT * FROM gateway_operations").all())).not.toContain(
			adminToken,
		);
	});
	test("key reveal accepts raw and already-prefixed gateway keys", async () => {
		expect(await newapi.revealTokenKey(tokenId)).toBe(`sk-token-${tokenId}`);
		revealWithPrefix = true;
		try {
			expect(await newapi.revealTokenKey(tokenId)).toBe(`sk-token-${tokenId}`);
		} finally {
			revealWithPrefix = false;
		}
	});
	test("lost create response recovers by exact token name without a duplicate", async () => {
		loseCreate = true;
		const r = await gateway.provision(other.id, admin.id);
		expect(r.operation.state).toBe("retryable_error");
		expect(tokens.size).toBe(2); // the key was created despite the lost reply
		const before = tokens.size;
		const recovered = await gateway.runOperation(r.operation.id);
		expect(recovered.operation.state).toBe("succeeded");
		expect(tokens.size).toBe(before); // reused by name, never re-minted
		expect(gs.bindingFor(other.id).state).toBe("ready");
	});
	test("legacy manual binding seals a user-owned key for migration", async () => {
		const migrated = store.createUser("migrate@test.local", hash, "Migrate");
		remoteUsers.set(888, {
			id: 888,
			username: "legacy-owner",
			status: 1,
			role: 1,
			quota: 10,
		});
		const legacyKey = "sk-personal-888";
		keys.set(legacyKey, 888);
		let r = await call(
			`/admin/users/${migrated.id}/gateway?format=json`,
			"POST",
			{ newapi_user_id: 888, token: legacyKey },
			adminHeaders,
		);
		expect(r.status).toBe(400); // ownership confirmation is mandatory
		r = await call(
			`/admin/users/${migrated.id}/gateway?format=json`,
			"POST",
			{ newapi_user_id: 888, token: legacyKey, ownership_confirmed: true },
			adminHeaders,
		);
		expect(r.status).toBe(200);
		const b = gs.bindingFor(migrated.id);
		expect(b.token_id).toBeNull();
		expect(b.remote_id).toBe(888);
		expect(b.state).toBe("ready");
		expect(b.key_cipher).not.toContain(legacyKey);
		expect(vault.unseal(b.key_cipher!, migrated.id)).toBe(legacyKey);
		expect(() => vault.unseal(b.key_cipher!, other.id)).toThrow();
		const collision = await call(
			`/admin/users/${user.id}/gateway?format=json`,
			"POST",
			{ newapi_user_id: 888, token: legacyKey, ownership_confirmed: true },
			adminHeaders,
		);
		expect(collision.status).toBe(409);
		// A blank key clears only the secret, keeping the account mapping.
		const blank = await call(
			`/admin/users/${migrated.id}/gateway?format=json`,
			"POST",
			{ newapi_user_id: 888, token: "" },
			adminHeaders,
		);
		expect(blank.status).toBe(200);
		expect(gs.bindingFor(migrated.id).remote_id).toBe(888);
		expect(gs.bindingFor(migrated.id).key_cipher).toBeNull();
	});
	test("OAuth identity returns only own credentials; requires matching redirect and one-use code", async () => {
		const redirect = "http://127.0.0.1:48801/auth",
			code = store.createAuthCode(user.id, redirect);
		expect(
			(
				await call("/api/v1/auth/token", "POST", {
					grant_type: "authorization_code",
					code,
					redirect_uri: redirect + "?different",
				})
			).status,
		).toBe(400);
		const pair = await oauth(user.id);
		token = pair.accessToken;
		refresh = pair.refreshToken;
		const r = await call("/api/v1/gateway/credentials", "GET", undefined, {
			authorization: `Bearer workos:${token}`,
		});
		expect(r.json.data.apiKey).toBe(key);
		// The ready branch carries the same binding state fields as the
		// not-ready branch so clients can read one shape.
		expect(r.json.data.state).toBe("ready");
		expect(r.json.data.configured).toBe(true);
		expect(typeof r.json.data.version).toBe("number");
		expect(r.json.data.tokenId).toBe(tokenId);
		expect(r.response.headers.get("cache-control")).toBe("no-store");
		expect(
			(
				await call(`/api/v1/users/${other.id}/balance`, "GET", undefined, {
					authorization: `Bearer ${token}`,
				})
			).status,
		).toBe(403);
		expect((await call("/api/v1/gateway/credentials")).status).toBe(401);
	});
	test("balance and paged usage attribute to the token wallet, not the admin", async () => {
		const headers = { authorization: `Bearer ${token}` };
		const b = await call(
			`/api/v1/users/${user.id}/balance`,
			"GET",
			undefined,
			headers,
		);
		expect(b.json.data.balance).toBe(1500000);
		expect(b.json.data.quota).toBe(750000);
		const r = await call(
			`/api/v1/users/${user.id}/usages?page=2&size=1&username=someone-else`,
			"GET",
			undefined,
			headers,
		);
		expect(r.status).toBe(200);
		expect(r.json.data.total).toBe(7);
		expect(r.json.data.items[0].creditsUsed).toBe(50000);
		expect(JSON.stringify(r.json)).not.toContain("must-not-leak");
		const last = seen.filter((x) => x.path === "/api/log/").at(-1)!;
		expect(last.query.get("token_name")).toBe(
			gs.bindingFor(user.id).token_name,
		);
		expect(last.query.get("username")).toBeNull();
		expect(last.query.get("p")).toBe("2");
		expect(last.auth).toBe(`Bearer ${adminToken}`);
		failLogs = true;
		const failed = await call(
			`/api/v1/users/${user.id}/usages`,
			"GET",
			undefined,
			headers,
		);
		expect(failed.status).toBe(200);
		expect(failed.json.data.degraded).toBe(true);
		expect(failed.json.data.items).toEqual([]);
		expect(failed.json.data.reason).toBe("gateway_request_failed");
		const zeroed = await call(
			`/api/v1/users/${user.id}/balance`,
			"GET",
			undefined,
			headers,
		);
		expect(zeroed.json.data.balance).toBe(1500000);
		expect(zeroed.json.data.degraded).toBeUndefined();
		failLogs = false;
		wrongLogs = true;
		const mismatched = await call(
			`/api/v1/users/${user.id}/usages`,
			"GET",
			undefined,
			headers,
		);
		expect(mismatched.status).toBe(200);
		expect(mismatched.json.data.items).toEqual([]);
		expect(mismatched.json.data.skipped).toBe(1);
		wrongLogs = false;
		expect(gateway.microUsd(1)).toBe(2);
		expect(() => gateway.microUsd(Number.MAX_VALUE)).toThrow();
	});
	test("top up mirrors the admin pool and raises only this wallet", async () => {
		const headers = { authorization: `Bearer ${token}` };
		const poolBefore = poolQuota;
		const r = await call(
			`/admin/users/${user.id}/topup?format=json`,
			"POST",
			{ usd: "1.50" },
			adminHeaders,
		);
		expect(r.status).toBe(200);
		expect(r.json.data.quota).toBe(750000 + 750000); // $1.50 * 500000
		expect(tokens.get(tokenId)!.remain_quota).toBe(1500000);
		expect(poolQuota).toBe(poolBefore + 750000);
		const bal = await call(
			`/api/v1/users/${user.id}/balance`,
			"GET",
			undefined,
			headers,
		);
		expect(bal.json.data.balance).toBe(3000000);
		const bad = await call(
			`/admin/users/${user.id}/topup?format=json`,
			"POST",
			{ usd: "0" },
			adminHeaders,
		);
		expect(bad.status).toBe(400);
		expect(bad.json.error).toBe("invalid_topup_amount");
	});
	test("top up echoes real restrictions and revives an exhausted wallet in order", async () => {
		const t = tokens.get(tokenId)!;
		// Simulate an admin tightening this key out-of-band in the new-api UI.
		t.group = "vip";
		t.expired_time = 1_800_000_000;
		t.model_limits_enabled = true;
		t.model_limits = "claude-x,glm-y";
		t.allow_ips = "10.0.0.0/8";
		const before = t.remain_quota;
		const r = await call(
			`/admin/users/${user.id}/topup?format=json`,
			"POST",
			{ usd: "1" },
			adminHeaders,
		);
		expect(r.status).toBe(200);
		expect(t.remain_quota).toBe(before + 500000);
		// A full-row overwrite with defaults would have wiped all of these.
		expect(t.group).toBe("vip");
		expect(t.expired_time).toBe(1_800_000_000);
		expect(t.model_limits_enabled).toBe(true);
		expect(t.model_limits).toBe("claude-x,glm-y");
		expect(t.allow_ips).toBe("10.0.0.0/8");
		expect(t.allow_user_quota_query).toBe(false);
		// Exhausted wallets must be funded first, then enabled: a client that
		// flips the status inside the funded write is rejected by the mock.
		t.status = 4;
		t.remain_quota = 0;
		const back = await call(
			`/admin/users/${user.id}/topup?format=json`,
			"POST",
			{ usd: "0.5" },
			adminHeaders,
		);
		expect(back.status).toBe(200);
		expect(t.status).toBe(1);
		expect(t.remain_quota).toBe(250000);
	});
	test("model feed uses personal key; anonymous compatibility has no global models", async () => {
		expect(
			(
				await call("/api/v1/gateway/models", "GET", undefined, {
					authorization: `Bearer ${token}`,
				})
			).json.data.models,
		).toEqual([{ id: `model-${tokenId}`, name: `model-${tokenId}` }]);
		expect(
			(await call("/api/v1/ai/cline/recommended-models")).json.free,
		).toEqual([]);
		expect(
			seen
				.filter((x) => x.path === "/v1/models")
				.every((x) => x.auth !== `Bearer ${adminToken}`),
		).toBe(true);
	});
	test("issued personal connection completes streaming HTTP fixture contract", async () => {
		const connection = (
			await call("/api/v1/gateway/credentials", "GET", undefined, {
				authorization: `Bearer ${token}`,
			})
		).json.data;
		const response = await fetch(`${connection.baseUrl}/chat/completions`, {
			method: "POST",
			headers: {
				authorization: `Bearer ${connection.apiKey}`,
				"content-type": "application/json",
			},
			body: JSON.stringify({
				model: `model-${tokenId}`,
				messages: [{ role: "user", content: "test" }],
				stream: true,
			}),
		});
		expect(response.headers.get("content-type")).toContain("text/event-stream");
		expect(await response.text()).toContain("[DONE]");
		expect(
			(
				await fetch(`${connection.baseUrl}/chat/completions`, {
					method: "POST",
					headers: { authorization: `Bearer ${token}` },
				})
			).status,
		).toBe(401);
	});
	test("refresh rotation replay revokes access and the entire refresh chain", async () => {
		const r = await call("/api/v1/auth/refresh", "POST", {
			refreshToken: refresh,
			grantType: "refresh_token",
		});
		expect(r.status).toBe(200);
		expect(
			(await call("/api/v1/auth/refresh", "POST", { refreshToken: refresh }))
				.status,
		).toBe(401);
		expect(
			(
				await call("/api/v1/users/me", "GET", undefined, {
					authorization: `Bearer ${r.json.data.accessToken}`,
				})
			).status,
		).toBe(401);
		expect(
			(
				await call("/api/v1/auth/refresh", "POST", {
					refreshToken: r.json.data.refreshToken,
				})
			).status,
		).toBe(401);
	});
	test("disable flips the key status and re-enable restores access", async () => {
		const pair = await oauth(user.id);
		const r = await call(
			`/admin/users/${user.id}/status?format=json`,
			"POST",
			{ status: "disabled" },
			adminHeaders,
		);
		expect(r.json.data.localStatus).toBe("disabled");
		expect(r.json.data.operation.state).toBe("succeeded");
		expect(tokens.get(tokenId)!.status).toBe(2);
		expect(
			(
				await call("/api/v1/users/me", "GET", undefined, {
					authorization: `Bearer ${pair.accessToken}`,
				})
			).status,
		).toBe(401);
		// With the key disabled the sealed credential must refuse to surface, even
		// though the local binding still looks ready.
		let blocked = false;
		try {
			await gateway.credentials(user.id);
		} catch (e) {
			blocked =
				e instanceof newapi.GatewayError && e.code === "gateway_user_disabled";
		}
		expect(blocked).toBe(true);
		manageProof = false; // legacy manage stays available for user-owned bindings
		const enabled = await gateway.changeStatus(user.id, admin.id, "active");
		manageProof = true;
		expect(enabled.operation!.state).toBe("succeeded");
		expect(tokens.get(tokenId)!.status).toBe(1);
		expect(store.findUserById(user.id)!.status).toBe("active");
		const restored = await call("/api/v1/gateway/credentials", "GET", undefined, {
			authorization: `Bearer workos:${(await oauth(user.id)).accessToken}`,
		});
		expect(restored.json.data.apiKey).toBe(key);
	});
	test("logout and password reset invalidate access tokens", async () => {
		let pair = await oauth(user.id);
		expect(
			(
				await call(
					"/api/v1/auth/logout",
					"POST",
					{},
					{ authorization: `Bearer ${pair.accessToken}` },
				)
			).status,
		).toBe(200);
		expect(
			(
				await call("/api/v1/users/me", "GET", undefined, {
					authorization: `Bearer ${pair.accessToken}`,
				})
			).status,
		).toBe(401);
		pair = await oauth(user.id);
		store.updateUserPassword(user.id, hash);
		expect(
			(
				await call("/api/v1/users/me", "GET", undefined, {
					authorization: `Bearer ${pair.accessToken}`,
				})
			).status,
		).toBe(401);
	});
	test("cookie writes reject cross-origin and browser metadata without origin", async () => {
		expect(
			(
				await call(
					`/admin/users/${user.id}/status?format=json`,
					"POST",
					{ status: "disabled" },
					{ ...adminHeaders, origin: "https://evil.example" },
				)
			).status,
		).toBe(403);
		expect(
			(await call("/login", "POST", {}, { "sec-fetch-site": "same-origin" }))
				.status,
		).toBe(403);
		const r = await app.request("http://localhost/logout", {
			headers: adminHeaders,
		});
		expect(r.status).toBe(200);
		expect(store.findWebSession(adminCookie.slice(4))).not.toBeNull();
		await app.request("http://localhost/logout", {
			method: "POST",
			headers: adminHeaders,
		});
		expect(store.findWebSession(adminCookie.slice(4))).toBeNull();
		store.setUserRole(admin.id, "admin");
	});
	test("resource unpublishing disables existing downloads, requires auth, and includes version", async () => {
		await Bun.write(join(dir, "resources", "demo.txt"), "demo");
		store.upsertResource({
			type: "skill",
			id: "demo",
			name: "Demo",
			args: ["owner/repo"],
			version: "1.2.3",
			filePath: "demo.txt",
			enabled: true,
		});
		// Anonymous requests are rejected with 401.
		expect((await call("/marketplace/catalog.json")).status).toBe(401);
		expect(
			(await app.request("http://localhost/marketplace/files/skill/demo"))
				.status,
		).toBe(401);

		const pair = await oauth(user.id);
		const authHeaders = { authorization: `Bearer ${pair.accessToken}` };
		expect(
			(await call("/marketplace/catalog.json", "GET", undefined, authHeaders))
				.json.entries[0].version,
		).toBe("1.2.3");
		expect(
			(
				await app.request("http://localhost/marketplace/files/skill/demo", {
					headers: authHeaders,
				})
			).status,
		).toBe(200);
		store.setResourceEnabled("skill", "demo", false);
		expect(
			(
				await app.request("http://localhost/marketplace/files/skill/demo", {
					headers: authHeaders,
				})
			).status,
		).toBe(404);
	});
	test("manual API key configuration sets, replaces, and clears a user's key", async () => {
		const freshAdminHeaders = {
			cookie: `sid=${store.createWebSession(admin.id)}`,
			origin: "http://localhost",
		};
		const manualUser = store.createUser(
			"manual@example.com",
			await Bun.password.hash("manual-pass-123"),
			"Manual User",
		);
		const manualKey = "sk-manual-key-v1";
		keys.set(manualKey, 888);
		const setRes = await call(
			`/admin/users/${manualUser.id}/key?format=json`,
			"POST",
			{ api_key: manualKey },
			freshAdminHeaders,
		);
		expect(setRes.status).toBe(200);
		expect(setRes.json.data.state).toBe("ready");
		expect(setRes.json.data.hasKey).toBe(true);

		const pair = await oauth(manualUser.id);
		const credRes = await call("/api/v1/gateway/credentials", "GET", undefined, {
			authorization: `Bearer ${pair.accessToken}`,
		});
		expect(credRes.status).toBe(200);
		expect(credRes.json.data.bound).toBe(true);
		expect(credRes.json.data.apiKey).toBe(manualKey);

		const clearRes = await call(
			`/admin/users/${manualUser.id}/key?format=json`,
			"POST",
			{ api_key: "" },
			freshAdminHeaders,
		);
		expect(clearRes.status).toBe(200);
		expect(clearRes.json.data.hasKey).toBe(false);
		expect(clearRes.json.data.state).toBe("awaiting_key");
	});
	test("model allow-list updates token model_limits and hashes stored session/refresh tokens", async () => {
		const freshAdminHeaders = {
			cookie: `sid=${store.createWebSession(admin.id)}`,
			origin: "http://localhost",
		};
		const setModels = await call(
			`/admin/users/${user.id}/models?format=json`,
			"POST",
			{ models: "deepseek-chat\nclaude-sonnet-4-5" },
			freshAdminHeaders,
		);
		expect(setModels.status).toBe(200);
		expect(setModels.json.data.modelLimitsEnabled).toBe(true);
		expect(setModels.json.data.modelLimits).toEqual([
			"deepseek-chat",
			"claude-sonnet-4-5",
		]);
		expect(tokens.get(tokenId)!.model_limits_enabled).toBe(true);
		expect(tokens.get(tokenId)!.model_limits).toBe(
			"deepseek-chat,claude-sonnet-4-5",
		);

		const clearModels = await call(
			`/admin/users/${user.id}/models?format=json`,
			"POST",
			{ models: "" },
			freshAdminHeaders,
		);
		expect(clearModels.status).toBe(200);
		expect(clearModels.json.data.modelLimitsEnabled).toBe(false);
		expect(clearModels.json.data.modelLimits).toEqual([]);

		// Verify refresh tokens and web sessions are stored hashed, never plaintext.
		const rawSid = store.createWebSession(user.id);
		const sidRows = store.db
			.query("SELECT id FROM sessions WHERE id=?")
			.all(rawSid);
		expect(sidRows).toHaveLength(0);
		expect(store.findWebSession(rawSid)?.user_id).toBe(user.id);

		const pair = await oauth(user.id);
		const rtRows = store.db
			.query("SELECT token FROM refresh_tokens WHERE token=?")
			.all(pair.refreshToken);
		expect(rtRows).toHaveLength(0);
		expect(store.findRefreshToken(pair.refreshToken)?.user_id).toBe(user.id);
	});
	test("OAuth PKCE S256 enforces code_verifier on token exchange", async () => {
		const { createHash } = await import("node:crypto");
		const verifier = "a".repeat(48);
		const challenge = createHash("sha256")
			.update(verifier)
			.digest("base64url");
		const uri = "http://127.0.0.1:48801/auth";
		const sid = store.createWebSession(user.id);
		const authRes = await app.request(
			`http://localhost/api/v1/auth/authorize?redirect_uri=${encodeURIComponent(uri)}&code_challenge=${encodeURIComponent(challenge)}&code_challenge_method=S256&state=xyz`,
			{ headers: { cookie: `sid=${sid}` } },
		);
		expect(authRes.status).toBe(302);
		const redirected = new URL(authRes.headers.get("location")!);
		const code = redirected.searchParams.get("code")!;
		expect(redirected.searchParams.get("state")).toBe("xyz");

		// Missing or wrong verifier is rejected without burning the code.
		const bad = await call("/api/v1/auth/token", "POST", {
			grant_type: "authorization_code",
			code,
			redirect_uri: uri,
			code_verifier: "b".repeat(48),
		});
		expect(bad.status).toBe(400);

		// Matching verifier succeeds.
		const good = await call("/api/v1/auth/token", "POST", {
			grant_type: "authorization_code",
			code,
			redirect_uri: uri,
			code_verifier: verifier,
		});
		expect(good.status).toBe(200);
		expect(good.json.data.accessToken).toBeTruthy();
	});
	test("parallel refresh has one winner and revokes the reused session", async () => {
		const pair = await oauth(user.id);
		const replies = await Promise.all([
			call("/api/v1/auth/refresh", "POST", { refreshToken: pair.refreshToken }),
			call("/api/v1/auth/refresh", "POST", { refreshToken: pair.refreshToken }),
		]);
		expect(replies.map((r) => r.status).sort()).toEqual([200, 401]);
		const winner = replies.find((r) => r.status === 200)!;
		expect(
			(
				await call("/api/v1/users/me", "GET", undefined, {
					authorization: `Bearer ${winner.json.data.accessToken}`,
				})
			).status,
		).toBe(401);
	});
	test("authorization codes expire and successful exchange cannot replay", async () => {
		const uri = "http://127.0.0.1:48801/auth",
			code = store.createAuthCode(user.id, uri);
		store.db.query("UPDATE auth_codes SET expires_at=0 WHERE code=?").run(code);
		expect(
			(
				await call("/api/v1/auth/token", "POST", {
					grant_type: "authorization_code",
					code,
					redirect_uri: uri,
				})
			).status,
		).toBe(400);
		const fresh = store.createAuthCode(user.id, uri),
			body = {
				grant_type: "authorization_code",
				code: fresh,
				redirect_uri: uri,
			};
		expect((await call("/api/v1/auth/token", "POST", body)).status).toBe(200);
		expect((await call("/api/v1/auth/token", "POST", body)).status).toBe(400);
	});
	test("legacy binding is preserved and gated for explicit migration", () => {
		const legacy = store.createUser("legacy@test.local", hash, "Legacy");
		store.setGatewayBinding(legacy.id, {
			token: "sk-old-key",
			accessToken: "old-user-pat",
			newapiUserId: "999",
			base: "https://old.example",
		});
		const b = gs.bindingFor(legacy.id);
		expect(b.state).toBe("migration_required");
		expect(b.migration_note).toBe("different_gateway");
		expect(b.key_cipher).not.toContain("sk-old-key");
		expect(store.findUserById(legacy.id)!.newapi_access_token).toBe(
			"old-user-pat",
		);
	});
	test("legacy smoke scripts pass over local HTTP with isolated gateway", async () => {
		const server = Bun.serve({
			hostname: "127.0.0.1",
			port: 0,
			fetch: app.fetch,
		});
		try {
			for (const file of ["smoke.ts", "verify-resources.ts"]) {
				const child = Bun.spawn(
					[process.execPath, "--no-env-file", `scripts/${file}`],
					{
						cwd: process.cwd(),
						env: {
							...process.env,
							BASE_URL_SMOKE: server.url.origin,
							ADMIN_EMAIL: admin.email,
							ADMIN_PASSWORD: "test-pass-123",
						},
						stdout: "pipe",
						stderr: "pipe",
					},
				);
				const [stdout, stderr, exit] = await Promise.all([
					new Response(child.stdout).text(),
					new Response(child.stderr).text(),
					child.exited,
				]);
				await Bun.write(join(dir, file + ".log"), stdout + stderr);
				if (exit !== 0) console.error(file, stdout, stderr);
				expect(exit).toBe(0);
			}
		} finally {
			server.stop(true);
		}
	});
	test("upgrades a database initialized by the committed old server without losing data", async () => {
		const git = Bun.spawn(["git", "show", "HEAD:src/db.ts"], {
			cwd: process.cwd(),
			stdout: "pipe",
			stderr: "pipe",
		});
		const original = await new Response(git.stdout).text();
		expect(await git.exited).toBe(0);
		const legacyModule = join(dir, "committed-db.ts");
		await Bun.write(legacyModule, original);
		const target = join(dir, "preupgrade.db");
		const currentRoot = process.cwd().replaceAll("\\", "/");
		const code = `const legacy=await import(${JSON.stringify(legacyModule.replaceAll("\\", "/"))});
   const user=legacy.createUser('old@example.local',${JSON.stringify(hash)},'Old User');
   legacy.setGatewayBinding(user.id,{token:'sk-legacy-only',accessToken:'old-pat-only',newapiUserId:'88'});
   legacy.createRefreshToken(user.id,'old-session');
   legacy.upsertResource({type:'skill',id:'old-skill',name:'Old Skill',args:['owner/repo']});
   const gbUser=legacy.createUser('gb@example.local',${JSON.stringify(hash)},'GB');
   // Frozen snapshot of the committed gateway-store table: no wallet columns,
   // so the upgrade must survive the guarded ALTER path (ADD COLUMN UNIQUE
   // would crash SQLite on exactly this shape).
   legacy.db.run("CREATE TABLE gateway_bindings(user_id TEXT PRIMARY KEY REFERENCES users(id), remote_id INTEGER UNIQUE, username TEXT UNIQUE, key_cipher TEXT, version INTEGER NOT NULL DEFAULT 0, confirmed_by TEXT, confirmed_at TEXT, observed_status INTEGER, observed_at TEXT, state TEXT NOT NULL DEFAULT 'unprovisioned', migration_note TEXT, desired_status TEXT NOT NULL DEFAULT 'active')");
   legacy.db.run("INSERT INTO gateway_bindings(user_id,key_cipher,state,desired_status) VALUES(?,?,?,?)",gbUser.id,'old-cipher','ready','active');
   legacy.db.close();
   const current=await import(${JSON.stringify(currentRoot + "/src/db.ts")});
   const g=await import(${JSON.stringify(currentRoot + "/src/gateway-store.ts")});
   const b=g.bindingFor(user.id);
   const cols=current.db.query('PRAGMA table_info(gateway_bindings)').all().map(c=>c.name);
   const indexes=current.db.query("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='gateway_bindings' AND name IN ('gateway_bindings_token_id','gateway_bindings_token_name')").all();
   console.log(JSON.stringify({users:current.listUsers().length,live:current.activeOAuthSession('old-session',user.id),state:b.state,resource:!!current.findResource('skill','old-skill'),rawPreserved:current.findUserById(user.id).newapi_token==='sk-legacy-only',walletCols:cols.includes('token_id')&&cols.includes('token_name'),preWalletRow:current.db.query("SELECT token_id,key_cipher FROM gateway_bindings WHERE user_id=(SELECT id FROM users WHERE email='gb@example.local')").get(),walletIndexes:indexes.length}));
   current.revokeSessionRefreshTokens(user.id,'old-session');current.db.close();`;
		const child = Bun.spawn([process.execPath, "--no-env-file", "-e", code], {
			cwd: process.cwd(),
			env: { ...process.env, DB_PATH: target },
			stdout: "pipe",
			stderr: "pipe",
		});
		const [out, err, exit] = await Promise.all([
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
			child.exited,
		]);
		if (exit) console.error(err);
		expect(exit).toBe(0);
		expect(JSON.parse(out)).toEqual({
			users: 2,
			live: true,
			state: "migration_required",
			resource: true,
			rawPreserved: true,
			walletCols: true,
			preWalletRow: { token_id: null, key_cipher: "old-cipher" },
			walletIndexes: 2,
		});
		const again = Bun.spawn(
			[
				process.execPath,
				"--no-env-file",
				"-e",
				`const m=await import('./src/db.ts');console.log(m.db.query('SELECT revoked FROM oauth_sessions').get().revoked);m.db.close();`,
			],
			{
				cwd: process.cwd(),
				env: { ...process.env, DB_PATH: target },
				stdout: "pipe",
				stderr: "pipe",
			},
		);
		expect(await again.exited).toBe(0);
		expect((await new Response(again.stdout).text()).trim()).toBe("1");
	});
	test("additive schema and restart preserve users, ciphertext and revoked sessions", async () => {
		const expectedUsers = (
			store.db.query("SELECT COUNT(*) AS n FROM users").get() as { n: number }
		).n;
		const child = Bun.spawn(
			[
				process.execPath,
				"--no-env-file",
				"-e",
				`const {db}=await import('./src/db.ts');await import('./src/gateway-store.ts');console.log(db.query('SELECT COUNT(*) AS n FROM users').get().n);db.close();`,
			],
			{
				cwd: process.cwd(),
				env: { ...process.env },
				stdout: "pipe",
				stderr: "pipe",
			},
		);
		expect(await child.exited).toBe(0);
		expect(Number((await new Response(child.stdout).text()).trim())).toBe(
			expectedUsers,
		);
		const check = new Database(process.env.DB_PATH!, { readonly: true });
		expect(
			check
				.query("SELECT key_cipher FROM gateway_bindings WHERE user_id=?")
				.get(user.id),
		).toEqual({ key_cipher: gs.bindingFor(user.id).key_cipher });
		check.close();
	});
});
afterAll(() => {
	upstream.stop(true);
	store.db.close();
	console.log(`isolated evidence: ${dir}`);
});
