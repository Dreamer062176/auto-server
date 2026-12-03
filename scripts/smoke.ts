/**
 * Contract smoke test against a running auth-server (bun run start).
 * Verifies the exact envelope/flows the Cline desktop client expects:
 *   register -> authorize (cookie) -> code -> token -> refresh rotation
 *   -> reuse detection -> users/me (incl. workos: prefix tolerance).
 *
 * Usage: bun run smoke            (server must already be running on :8787)
 */

const BASE = process.env.BASE_URL_SMOKE ?? "http://127.0.0.1:8787";
const REDIRECT_URI = "http://127.0.0.1:48801/auth";

let passed = 0;
function check(label: string, cond: boolean): void {
	if (!cond) throw new Error(`FAIL: ${label}`);
	passed += 1;
	console.log(`  ✔ ${label}`);
}

function decodeJwt(token: string): Record<string, unknown> {
	const parts = token.split(".");
	if (parts.length !== 3)
		throw new Error(`not a JWT: ${token.slice(0, 20)}...`);
	return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
}

const email = `smoke-${Date.now()}@example.com`;
const password = "smoke-pass-123";
let cookie = "";

// 1) register (form POST, capture sid cookie, follow nothing)
{
	const res = await fetch(`${BASE}/register`, {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({ email, password, name: "冒烟测试", next: "/" }),
		redirect: "manual",
	});
	check("register => 302", res.status === 302);
	const setCookie = res.headers.get("set-cookie") ?? "";
	check("register => sid cookie issued", setCookie.includes("sid="));
	cookie = setCookie.split(";")[0] ?? "";
}

// 2) authorize with cookie => 302 to loopback callback with ?code=
let code = "";
{
	const res = await fetch(
		`${BASE}/api/v1/auth/authorize?client_type=extension&callback_url=${encodeURIComponent(REDIRECT_URI)}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}`,
		{ headers: { cookie }, redirect: "manual" },
	);
	check("authorize => 302", res.status === 302);
	const location = res.headers.get("location") ?? "";
	console.log(`    redirect -> ${location}`);
	check("authorize => loopback callback", location.startsWith(REDIRECT_URI));
	code = new URL(location).searchParams.get("code") ?? "";
	check("authorize => code present", code.length > 10);
}

// 2b) authorize without cookie => redirect to /login
{
	const res = await fetch(
		`${BASE}/api/v1/auth/authorize?client_type=extension&redirect_uri=${encodeURIComponent(REDIRECT_URI)}`,
		{ redirect: "manual" },
	);
	check(
		"authorize (anon) => /login redirect",
		(res.headers.get("location") ?? "").startsWith("/login"),
	);
}

// 2c) reject evil redirect_uri
{
	const res = await fetch(
		`${BASE}/api/v1/auth/authorize?redirect_uri=${encodeURIComponent("http://evil.example.com/auth")}`,
		{ headers: { cookie }, redirect: "manual" },
	);
	check("authorize => rejects non-loopback uri", res.status === 400);
}

// 3) token exchange — exact client envelope
type Pair = {
	accessToken: string;
	refreshToken: string;
	tokenType: string;
	expiresAt: string;
	userInfo: { email: string; clineUserId: string };
};
let pair1: Pair;
let pair2: Pair;
{
	const res = await fetch(`${BASE}/api/v1/auth/token`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			grant_type: "authorization_code",
			code,
			client_type: "extension",
			redirect_uri: REDIRECT_URI,
		}),
	});
	const json = (await res.json()) as { success: boolean; data: Pair };
	check(
		"token => success envelope",
		res.status === 200 && json.success === true,
	);
	pair1 = json.data;
	check(
		"token => JWT with exp",
		typeof decodeJwt(pair1.accessToken).exp === "number",
	);
	check(
		"token => expiresAt ISO parseable",
		!Number.isNaN(Date.parse(pair1.expiresAt)),
	);
	check(
		"token => userInfo.clineUserId",
		typeof pair1.userInfo?.clineUserId === "string",
	);
	check("token => refreshToken present", pair1.refreshToken.length > 20);

	// code is single-use
	const replay = await fetch(`${BASE}/api/v1/auth/token`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			grant_type: "authorization_code",
			code,
			redirect_uri: REDIRECT_URI,
		}),
	});
	check("token => code replay rejected 400", replay.status === 400);
}

// 4) refresh rotation (camelCase body!) + reuse detection
{
	const res = await fetch(`${BASE}/api/v1/auth/refresh`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			refreshToken: pair1.refreshToken,
			grantType: "refresh_token",
		}),
	});
	const json = (await res.json()) as { success: boolean; data: Pair };
	check("refresh => rotated pair", res.status === 200 && json.success === true);
	pair2 = json.data;
	check("refresh => new access token", pair2.accessToken !== pair1.accessToken);
	check(
		"refresh => new refresh token",
		pair2.refreshToken !== pair1.refreshToken,
	);

	// replay of the old (rotated) token must 401 AND revoke the whole chain
	const replay = await fetch(`${BASE}/api/v1/auth/refresh`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			refreshToken: pair1.refreshToken,
			grantType: "refresh_token",
		}),
	});
	check("refresh => reuse of old token 401", replay.status === 401);

	const after = await fetch(`${BASE}/api/v1/auth/refresh`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			refreshToken: pair2.refreshToken,
			grantType: "refresh_token",
		}),
	});
	check("refresh => chain revoked after reuse", after.status === 401);
}

// 5) users/me — plain Bearer and workos:-prefixed
{
	const revoked = await fetch(`${BASE}/api/v1/users/me`, {
		headers: { authorization: `Bearer ${pair2.accessToken}` },
	});
	check(
		"users/me => access revoked after refresh replay",
		revoked.status === 401,
	);
	const authorize = await fetch(
		`${BASE}/api/v1/auth/authorize?redirect_uri=${encodeURIComponent(REDIRECT_URI)}`,
		{ headers: { cookie }, redirect: "manual" },
	);
	const freshCode = new URL(
		authorize.headers.get("location")!,
	).searchParams.get("code");
	const signedIn = await fetch(`${BASE}/api/v1/auth/token`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			grant_type: "authorization_code",
			code: freshCode,
			redirect_uri: REDIRECT_URI,
		}),
	});
	const signedInBody = (await signedIn.json()) as { data: Pair };
	pair2 = signedInBody.data;
	const fresh = await fetch(`${BASE}/api/v1/auth/token`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ grant_type: "x" }),
	});
	check(
		"token (garbage) => 4xx not 5xx",
		fresh.status >= 400 && fresh.status < 500,
	);

	const res = await fetch(`${BASE}/api/v1/users/me`, {
		headers: { authorization: `Bearer ${pair2.accessToken}` },
	});
	const json = (await res.json()) as {
		success: boolean;
		data: {
			id: string;
			email: string;
			displayName: string;
			organizations: unknown[];
		};
	};
	check(
		"users/me => ClineAccountUser shape",
		res.status === 200 && json.data?.email === email,
	);
	check(
		"users/me => organizations array",
		Array.isArray(json.data?.organizations),
	);

	const prefixed = await fetch(`${BASE}/api/v1/users/me`, {
		headers: { authorization: `Bearer workos:${pair2.accessToken}` },
	});
	check("users/me => tolerates workos: prefix", prefixed.status === 200);

	const anon = await fetch(`${BASE}/api/v1/users/me`);
	check("users/me => 401 without token", anon.status === 401);
}

console.log(`\nALL ${passed} CHECKS PASSED ✅`);
