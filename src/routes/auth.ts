import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { randomUUID } from "node:crypto";
import {
	consumeAuthCode,
	createAuthCode,
	createRefreshToken,
	findRefreshToken,
	findUserById,
	findWebSession,
	rotateRefreshToken,
	revokeSessionRefreshTokens,
} from "../db";
import { fail, ok } from "../envelope";
import { ACCESS_TTL_MS, signAccessToken } from "../tokens";

export const auth = new Hono();

/**
 * Port of sdk/packages/core/src/auth/cline.ts (useWorkOSDeviceAuth: false):
 *   GET  {apiBaseUrl}/api/v1/auth/authorize?client_type=extension&callback_url=..&redirect_uri=..
 *   POST {apiBaseUrl}/api/v1/auth/token    {grant_type,code,client_type,redirect_uri,provider}
 *   POST {apiBaseUrl}/api/v1/auth/refresh  {refreshToken,grantType:"refresh_token"}   <- camelCase!
 */

const CALLBACK_PORTS = [48801, 48811] as const;

function isLoopbackCallback(raw: string): boolean {
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		return false;
	}
	const port = Number(url.port);
	return (
		url.protocol === "http:" &&
		(url.hostname === "127.0.0.1" || url.hostname === "localhost") &&
		url.pathname === "/auth" &&
		port >= CALLBACK_PORTS[0] &&
		port <= CALLBACK_PORTS[1]
	);
}

async function issuePair(
	user: { id: string; email: string; name: string },
	sessionId: string,
) {
	const expiresAtMs = Date.now() + ACCESS_TTL_MS;
	const accessToken = await signAccessToken(user, sessionId);
	const refreshToken = createRefreshToken(user.id, sessionId);
	return {
		accessToken,
		refreshToken,
		tokenType: "Bearer",
		// toEpochMs() in the client requires an ISO-8601 string here
		expiresAt: new Date(expiresAtMs).toISOString(),
		userInfo: {
			subject: user.id,
			email: user.email,
			name: user.name,
			clineUserId: user.id,
			accounts: [] as string[],
		},
	};
}

auth.get("/api/v1/auth/authorize", (c) => {
	const redirectUri = c.req.query("redirect_uri") ?? c.req.query("callback_url");
	if (!redirectUri) return fail(400, "invalid_request", "missing redirect_uri");
	if (!isLoopbackCallback(redirectUri)) {
		return fail(400, "invalid_request", "redirect_uri not allowed");
	}

	const sid = getCookie(c, "sid");
	const session = sid ? findWebSession(sid) : null;
	if (!session) {
		const search = c.req.url.slice(c.req.url.indexOf("/api/v1/auth/authorize"));
		return c.redirect(`/login?next=${encodeURIComponent(search)}`);
	}
	const user = findUserById(session.user_id);
	if (!user) return fail(401, "invalid_grant", "session user missing");

	const code = createAuthCode(user.id, redirectUri);
	const target = new URL(redirectUri);
	target.searchParams.set("code", code);
	return c.redirect(target.href);
});

auth.post("/api/v1/auth/token", async (c) => {
	const body = (await c.req.json().catch(() => null)) as {
		grant_type?: string;
		code?: string;
		redirect_uri?: string;
	} | null;
	if (!body || body.grant_type !== "authorization_code" || !body.code) {
		return fail(400, "invalid_request");
	}
	const row = consumeAuthCode(body.code, body.redirect_uri);
	if (!row) return fail(400, "invalid_grant", "authorization code invalid or expired");
	const user = findUserById(row.user_id);
	if (!user || user.status !== "active") return fail(400, "invalid_grant", "account disabled");
	return ok(await issuePair(user, randomUUID()));
});

auth.post("/api/v1/auth/refresh", async (c) => {
	const body = (await c.req.json().catch(() => null)) as {
		refreshToken?: string;
		grantType?: string;
	} | null;
	const token = body?.refreshToken?.trim();
	if (!token) return fail(400, "invalid_request");

	const row = findRefreshToken(token);
	if (!row) return fail(401, "invalid_grant", "unknown refresh token");
	if (row.revoked) {
		// Replay of a rotated token => possible theft: kill the whole chain.
		revokeSessionRefreshTokens(row.user_id, row.session_id);
		return fail(401, "invalid_grant", "refresh token reuse detected");
	}
	if (row.expires_at < Date.now()) {
		return fail(401, "invalid_grant", "refresh token expired");
	}
	const user = findUserById(row.user_id);
	// Disabled account => hard logout on the client (401 invalid_grant is the
	// documented signal for "re-auth required"; disabling also revoked the
	// token rows, but check the user flag explicitly for defense in depth).
	if (!user || user.status !== "active") return fail(401, "invalid_grant");

	// Keep the same session_id so reuse-detection can revoke the chain together.
	const pair = await issuePair(user, row.session_id);
	rotateRefreshToken(token, pair.refreshToken);
	return ok(pair);
});
