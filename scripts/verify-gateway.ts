/**
 * End-to-end verification of the manual model-gateway (new-api) binding flow.
 * Requires a running server with a bootstrapped admin account.
 *
 *   PORT=8790 DB_PATH=verify.db ADMIN_EMAIL=admin@test.local ADMIN_PASSWORD=adminpass123 bun run src/index.ts
 *   BASE_URL_SMOKE=http://127.0.0.1:8790 bun run scripts/verify-gateway.ts
 */
const BASE = (process.env.BASE_URL_SMOKE ?? "http://127.0.0.1:8787").replace(/\/$/, "");
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? "admin@test.local";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "adminpass123";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean) {
	if (cond) {
		passed++;
		console.log(`  ok  - ${name}`);
	} else {
		failed++;
		console.log(`FAIL  - ${name}`);
	}
}

/** POST /login and return the raw "sid=..." cookie for any account. */
async function loginAs(email: string, password: string): Promise<string> {
	const form = new FormData();
	form.set("email", email);
	form.set("password", password);
	form.set("next", "/admin");
	const res = await fetch(`${BASE}/login`, { method: "POST", body: form, redirect: "manual" });
	const cookies = res.headers.getSetCookie?.() ?? [];
	const sid = cookies.map((c) => c.split(";")[0]).find((c) => c.startsWith("sid="));
	if (!sid) throw new Error(`login(${email}) did not set sid cookie (status ${res.status})`);
	return sid;
}

/** Walk the standard OAuth authorization-code flow to obtain a user access token. */
async function userAccessToken(email: string, password: string): Promise<string> {
	const sid = await loginAs(email, password);
	const redirectUri = "http://127.0.0.1:48801/auth";
	const az = await fetch(
		`${BASE}/api/v1/auth/authorize?redirect_uri=${encodeURIComponent(redirectUri)}`,
		{ headers: { cookie: sid }, redirect: "manual" },
	);
	const loc = az.headers.get("location") ?? "";
	const code = new URL(loc).searchParams.get("code") ?? "";
	if (!code) throw new Error(`authorize did not return a code (status ${az.status}, loc=${loc})`);
	const tok = await fetch(`${BASE}/api/v1/auth/token`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ grant_type: "authorization_code", code, redirect_uri: redirectUri }),
	});
	const json = (await tok.json()) as { success?: boolean; data?: { accessToken?: string } };
	const accessToken = json.data?.accessToken ?? "";
	if (!accessToken) throw new Error(`token exchange failed (status ${tok.status})`);
	return accessToken;
}

async function main() {
	console.log(`[verify-gateway] target ${BASE}`);
	const adminCookie = await loginAs(ADMIN_EMAIL, ADMIN_PASSWORD);
	check("admin login => sid cookie", !!adminCookie);

	// unique email for this run
	const email = `gw-${Date.now()}@test.local`;
	const password = "userpass123";

	// 1. admin creates the account (JSON so we get the id back)
	const createForm = new FormData();
	createForm.set("email", email);
	createForm.set("name", "Gateway Tester");
	createForm.set("password", password);
	const created = (await (
		await fetch(`${BASE}/admin/users/create?format=json`, {
			method: "POST",
			headers: { cookie: adminCookie },
			body: createForm,
		})
	).json()) as { success?: boolean; data?: { id?: string } };
	const userId = created.data?.id ?? "";
	check("admin created user => id returned", !!userId);

	// 2. before binding, the user's gateway credentials must be bound:false
	const preToken = await userAccessToken(email, password);
	const preRes = (await (
		await fetch(`${BASE}/api/v1/gateway/credentials`, {
			headers: { authorization: `Bearer ${preToken}` },
		})
	).json()) as { data?: { bound?: boolean; apiKey?: string | null } };
	check("unbound user => bound:false, no apiKey", preRes.data?.bound === false && !preRes.data?.apiKey);

	// 3. admin binds a pre-created new-api key
	const TOKEN = "sk-test-0123456789abcdef";
	const BIND_BASE = "http://test-gw.local";
	const bindForm = new FormData();
	bindForm.set("token", TOKEN);
	bindForm.set("base", BIND_BASE);
	bindForm.set("newapi_user_id", "42");
	const bind = await fetch(`${BASE}/admin/users/${userId}/gateway?format=json`, {
		method: "POST",
		headers: { cookie: adminCookie },
		body: bindForm,
	});
	check("admin bind gateway => 200", bind.status === 200);

	// 4. GET the admin gateway page renders the form (mask, not raw key)
	const page = await (await fetch(`${BASE}/admin/users/${userId}/gateway`, { headers: { cookie: adminCookie } })).text();
	check("gateway page shows bound form", page.includes("模型网关绑定") && page.includes("已绑定"));
	check("gateway page masks raw token", !page.includes(TOKEN) && page.includes("sk-te"));

	// 5. after binding, a fresh credentials fetch returns the exact key + /v1 base
	const creds = (await (
		await fetch(`${BASE}/api/v1/gateway/credentials`, {
			headers: { authorization: `Bearer ${preToken}` },
		})
	).json()) as { data?: { bound?: boolean; baseUrl?: string; apiKey?: string } };
	check("bound => credentials.bound true", creds.data?.bound === true);
	check("bound => apiKey is the sk token", creds.data?.apiKey === TOKEN);
	check("bound => baseUrl points to <base>/v1", creds.data?.baseUrl === `${BIND_BASE}/v1`);

	// 6. credentials endpoint requires auth
	const noAuth = await fetch(`${BASE}/api/v1/gateway/credentials`);
	check("no token => 401", noAuth.status === 401);

	// 7. unbind (empty token) => bound:false again
	const unbindForm = new FormData();
	unbindForm.set("token", "");
	await fetch(`${BASE}/admin/users/${userId}/gateway?format=json`, {
		method: "POST",
		headers: { cookie: adminCookie },
		body: unbindForm,
	});
	const afterUnbind = (await (
		await fetch(`${BASE}/api/v1/gateway/credentials`, {
			headers: { authorization: `Bearer ${preToken}` },
		})
	).json()) as { data?: { bound?: boolean } };
	check("unbind => bound:false again", afterUnbind.data?.bound === false);

	console.log(`\n[verify-gateway] ${passed} passed, ${failed} failed`);
	process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
