import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";

const dir = mkdtempSync(join(tmpdir(), "auth-control-tests-"));
const adminToken = "test-admin-pat-only-one";
let nextId = 40,
	loseCreate = false,
	failLogs = false,
	wrongLogs = false,
	manageProof = true;
const remoteUsers = new Map<
	number,
	{ id: number; username: string; status: number; role: number; quota: number }
>();
const keys = new Map<string, number>();
const seen: { path: string; auth: string; query: URLSearchParams }[] = [];
const upstream = Bun.serve({
	hostname: "127.0.0.1",
	port: 0,
	async fetch(req) {
		const u = new URL(req.url),
			auth = req.headers.get("authorization") ?? "";
		seen.push({ path: u.pathname, auth, query: u.searchParams });
		const ok = (data: unknown) => Response.json({ success: true, data });
		if (u.pathname === "/v1/models") {
			const id = keys.get(auth.replace("Bearer ", ""));
			return id && remoteUsers.get(id)?.status === 1
				? Response.json({
						data: [{ id: `model-${id}` }, { id: `model-${id}` }],
					})
				: new Response("denied", { status: 401 });
		}
		if (u.pathname === "/v1/chat/completions") {
			const id = keys.get(auth.replace("Bearer ", ""));
			if (!id || remoteUsers.get(id)?.status !== 1)
				return new Response("denied", { status: 401 });
			const body = (await req.json()) as { model: string };
			if (body.model !== `model-${id}`)
				return new Response("unknown model", { status: 400 });
			return new Response(
				'data: {"choices":[{"delta":{"content":"fixture reply"}}]}\n\ndata: [DONE]\n\n',
				{ headers: { "content-type": "text/event-stream" } },
			);
		}
		if (auth !== `Bearer ${adminToken}`)
			return new Response("denied", { status: 403 });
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
				id: ++nextId,
				username: b.username,
				status: 1,
				role: 1,
				quota: 750000,
			};
			remoteUsers.set(user.id, user);
			if (loseCreate) {
				loseCreate = false;
				return new Response("lost reply", { status: 503 });
			}
			return ok(undefined);
		}
		if (u.pathname === "/api/user/" && req.method === "GET")
			return ok({ items: [...remoteUsers.values()], total: remoteUsers.size });
		if (u.pathname === "/api/user/manage") {
			if (manageProof)
				return Response.json(
					{ success: false, code: "SECURITY_PROOF_REQUIRED" },
					{ status: 403 },
				);
			const b = (await req.json()) as any;
			remoteUsers.get(b.id)!.status = b.action === "disable" ? 2 : 1;
			return ok({});
		}
		const id = u.pathname.match(/^\/api\/user\/(\d+)$/)?.[1];
		if (id)
			return remoteUsers.has(Number(id))
				? ok(remoteUsers.get(Number(id)))
				: new Response("not found", { status: 404 });
		if (u.pathname === "/api/log/") {
			if (failLogs) return new Response("bad gateway", { status: 503 });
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
process.env.BASE_URL = "http://localhost";
process.env.NEWAPI_TIMEOUT_MS = "1000";
const { app } = await import("../src/app");
const store = await import("../src/db");
const gateway = await import("../src/gateway");
const gs = await import("../src/gateway-store");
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
	remoteId = 0;

describe("admin interface contracts", () => {
	test("account pages expose separate workflows and safe deletion destination", async () => {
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
		expect(binding).toContain('placeholder="sk-..." required');
		expect(binding).toContain("ownership_confirmed");
		expect(binding).not.toContain('name="access_token"');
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
			.run(Date.now() + store.WEB_SESSION_TTL_MS - 16 * 60 * 1000, stale);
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

describe("single system token control layer", () => {
	test("creates once, returns password once, stores mapping and no plaintext password", async () => {
		const r = await call(
			`/admin/users/${user.id}/provision?format=json`,
			"POST",
			{},
			adminHeaders,
		);
		expect(r.json.data.operation.state).toBe("succeeded");
		expect(r.json.data.initialPassword).toBeString();
		remoteId = gs.bindingFor(user.id).remote_id!;
		key = `sk-personal-${remoteId}`;
		keys.set(key, remoteId);
		const again = await call(
			`/admin/users/${user.id}/provision?format=json`,
			"POST",
			{},
			adminHeaders,
		);
		expect(again.json.data.initialPassword).toBeUndefined();
		expect(remoteUsers.size).toBe(1);
		expect(
			JSON.stringify(store.db.query("SELECT * FROM gateway_operations").all()),
		).not.toContain(r.json.data.initialPassword);
	});
	test("lost create response recovers by exact stable username without a duplicate", async () => {
		loseCreate = true;
		const r = await gateway.provision(other.id, admin.id);
		expect(r.operation.state).toBe("retryable_error");
		const count = remoteUsers.size;
		const recovered = await gateway.runOperation(r.operation.id);
		expect(recovered.operation.state).toBe("succeeded");
		expect(recovered.initialPassword).toBeUndefined();
		expect(remoteUsers.size).toBe(count);
	});
	test("binding requires ownership confirmation, is unique and encrypted", async () => {
		let r = await call(
			`/admin/users/${user.id}/gateway?format=json`,
			"POST",
			{ newapi_user_id: remoteId, token: key },
			adminHeaders,
		);
		expect(r.status).toBe(400);
		r = await call(
			`/admin/users/${user.id}/gateway?format=json`,
			"POST",
			{ newapi_user_id: remoteId, token: key, ownership_confirmed: true },
			adminHeaders,
		);
		expect(r.status).toBe(200);
		const b = gs.bindingFor(user.id);
		expect(b.key_cipher).not.toContain(key);
		expect(vault.unseal(b.key_cipher!, user.id)).toBe(key);
		expect(() => vault.unseal(b.key_cipher!, other.id)).toThrow();
		const collision = await call(
			`/admin/users/${other.id}/gateway?format=json`,
			"POST",
			{ newapi_user_id: remoteId, token: key, ownership_confirmed: true },
			adminHeaders,
		);
		expect(collision.status).toBe(409);
		const page = await app.request(
			`http://localhost/admin/users/${user.id}/gateway`,
			{ headers: adminHeaders },
		);
		const html = await page.text();
		expect(html).not.toContain(key);
		expect(html).not.toContain('name="access_token"');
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
	test("balance and paged usage use only administrator PAT and mapped identity", async () => {
		const headers = { authorization: `Bearer ${token}` };
		const b = await call(
			`/api/v1/users/${user.id}/balance`,
			"GET",
			undefined,
			headers,
		);
		expect(b.json.data.balance).toBe(1500000);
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
		expect(last.query.get("username")).toBe(gs.bindingFor(user.id).username);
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
	test("model feed uses personal key; anonymous compatibility has no global models", async () => {
		expect(
			(
				await call("/api/v1/gateway/models", "GET", undefined, {
					authorization: `Bearer ${token}`,
				})
			).json.data.data,
		).toEqual([{ id: `model-${remoteId}`, name: `model-${remoteId}` }]);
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
				model: `model-${remoteId}`,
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
	test("disable blocks local sessions immediately and exposes remote verification pending", async () => {
		const pair = await oauth(user.id);
		const r = await call(
			`/admin/users/${user.id}/status?format=json`,
			"POST",
			{ status: "disabled" },
			adminHeaders,
		);
		expect(r.json.data.localStatus).toBe("disabled");
		expect(r.json.data.operation.state).toBe("waiting_verification");
		expect(remoteUsers.get(remoteId)!.status).toBe(1);
		expect(
			(
				await call("/api/v1/users/me", "GET", undefined, {
					authorization: `Bearer ${pair.accessToken}`,
				})
			).status,
		).toBe(401);
		remoteUsers.get(remoteId)!.status = 2;
		const done = await call(
			`/admin/gateway/operations/${r.json.data.operation.id}/reconcile?format=json`,
			"POST",
			{},
			adminHeaders,
		);
		expect(done.json.data.operation.state).toBe("succeeded");
		const enabling = await gateway.changeStatus(user.id, admin.id, "active");
		expect(enabling.localStatus).toBe("disabled");
		expect(enabling.operation!.state).toBe("waiting_verification");
		await gateway.changeStatus(user.id, admin.id, "disabled");
		const stale = await gateway.runOperation(enabling.operation!.id);
		expect(stale.operation.state).toBe("superseded");
		expect(store.findUserById(user.id)!.status).toBe("disabled");
		manageProof = false;
		const enabled = await gateway.changeStatus(user.id, admin.id, "active");
		expect(enabled.localStatus).toBe("active");
		manageProof = true;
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
	});
	test("resource unpublishing disables existing downloads and includes version", async () => {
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
		expect(
			(await call("/marketplace/catalog.json")).json.entries[0].version,
		).toBe("1.2.3");
		expect(
			(await app.request("http://localhost/marketplace/files/skill/demo"))
				.status,
		).toBe(200);
		store.setResourceEnabled("skill", "demo", false);
		expect(
			(await app.request("http://localhost/marketplace/files/skill/demo"))
				.status,
		).toBe(404);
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
	test("blank key removes only key binding and keeps account mapping", async () => {
		const cookie = `sid=${store.createWebSession(admin.id)}`;
		const r = await call(
			`/admin/users/${user.id}/gateway?format=json`,
			"POST",
			{ newapi_user_id: remoteId, token: "" },
			{ cookie },
		);
		expect(r.status).toBe(200);
		expect(gs.bindingFor(user.id).remote_id).toBe(remoteId);
		expect(gs.bindingFor(user.id).key_cipher).toBeNull();
		const pair = await oauth(user.id);
		expect(
			(
				await call("/api/v1/gateway/credentials", "GET", undefined, {
					authorization: `Bearer ${pair.accessToken}`,
				})
			).json.data.bound,
		).toBe(false);
		await gateway.bindGateway(user.id, admin.id, {
			remoteId,
			key,
			confirmed: true,
		});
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
   legacy.db.close();
   const current=await import(${JSON.stringify(currentRoot + "/src/db.ts")});
   const g=await import(${JSON.stringify(currentRoot + "/src/gateway-store.ts")});
   const b=g.bindingFor(user.id);
   console.log(JSON.stringify({users:current.listUsers().length,live:current.activeOAuthSession('old-session',user.id),state:b.state,resource:!!current.findResource('skill','old-skill'),rawPreserved:current.findUserById(user.id).newapi_token==='sk-legacy-only'}));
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
			users: 1,
			live: true,
			state: "migration_required",
			resource: true,
			rawPreserved: true,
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
