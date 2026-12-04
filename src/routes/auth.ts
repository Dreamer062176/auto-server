import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { randomUUID } from "node:crypto";
import {
	activeOAuthSession,
	consumeAuthCode,
	createAuthCode,
	createOAuthSession,
	createRefreshToken,
	db,
	findRefreshToken,
	findUserById,
	findWebSession,
	hashToken,
	REFRESH_TTL_MS,
	revokeSessionRefreshTokens,
} from "../db";
import { fail, ok } from "../envelope";
import { ACCESS_TTL_MS, signAccessToken } from "../tokens";
import { authenticateAccess } from "../security";
import { audit } from "../gateway-store";

export const auth = new Hono();
function isLoopbackCallback(raw: string) {
	try {
		const u = new URL(raw),
			port = Number(u.port);
		return (
			u.protocol === "http:" &&
			["127.0.0.1", "localhost"].includes(u.hostname) &&
			u.pathname === "/auth" &&
			port >= 48801 &&
			port <= 48811 &&
			!u.username &&
			!u.password &&
			!u.hash
		);
	} catch {
		return false;
	}
}
function pairData(
	user: { id: string; email: string; name: string },
	accessToken: string,
	refreshToken: string,
	expires: number,
) {
	return {
		accessToken,
		refreshToken,
		tokenType: "Bearer",
		expiresAt: new Date(expires).toISOString(),
		userInfo: {
			subject: user.id,
			email: user.email,
			name: user.name,
			clineUserId: user.id,
			accounts: [],
		},
	};
}
auth.get("/api/v1/auth/authorize", (c) => {
	const uri = c.req.query("redirect_uri") ?? c.req.query("callback_url");
	if (!uri || !isLoopbackCallback(uri))
		return fail(400, "invalid_request", "redirect_uri not allowed");
	const sid = getCookie(c, "sid"),
		session = sid ? findWebSession(sid) : null;
	if (!session)
		return c.redirect(
			`/login?next=${encodeURIComponent(c.req.url.slice(c.req.url.indexOf("/api/v1/auth/authorize")))}`,
		);
	const user = findUserById(session.user_id);
	if (!user || user.status !== "active") return fail(401, "invalid_grant");
	const codeChallenge = c.req.query("code_challenge")?.trim();
	const codeChallengeMethod = c.req.query("code_challenge_method")?.trim();
	let pkce: { challenge: string; method: "S256" } | undefined;
	if (codeChallenge || codeChallengeMethod) {
		if (
			codeChallengeMethod !== "S256" ||
			!codeChallenge ||
			!/^[A-Za-z0-9_-]{43,128}$/.test(codeChallenge)
		) {
			return fail(400, "invalid_request", "invalid PKCE parameters");
		}
		pkce = { challenge: codeChallenge, method: "S256" };
	}
	const target = new URL(uri);
	target.searchParams.set("code", createAuthCode(user.id, uri, pkce));
	const state = c.req.query("state");
	if (state) target.searchParams.set("state", state);
	return c.redirect(target.href);
});
auth.post("/api/v1/auth/token", async (c) => {
	const body = await c.req.json().catch(() => null);
	if (
		body?.grant_type !== "authorization_code" ||
		typeof body.code !== "string" ||
		typeof body.redirect_uri !== "string"
	)
		return fail(400, "invalid_request");
	const codeVerifier =
		typeof body.code_verifier === "string" ? body.code_verifier : undefined;
	const row = consumeAuthCode(body.code, body.redirect_uri, codeVerifier);
	if (!row) return fail(400, "invalid_grant");
	const user = findUserById(row.user_id);
	if (!user || user.status !== "active") return fail(400, "invalid_grant");
	const sessionId = randomUUID(),
		expires = Date.now() + ACCESS_TTL_MS;
	const access = await signAccessToken(user, sessionId);
	const refresh = db.transaction(() => {
		createOAuthSession(sessionId, user.id);
		return createRefreshToken(user.id, sessionId);
	})();
	audit(user.id, user.id, "auth.login", "succeeded");
	return ok(pairData(user, access, refresh, expires));
});
auth.post("/api/v1/auth/refresh", async (c) => {
	const body = await c.req.json().catch(() => null);
	if (
		typeof body?.refreshToken !== "string" ||
		(body.grantType !== undefined && body.grantType !== "refresh_token")
	)
		return fail(400, "invalid_request");
	const token = body.refreshToken.trim(),
		row = findRefreshToken(token);
	if (!row) return fail(401, "invalid_grant");
	if (row.revoked) {
		revokeSessionRefreshTokens(row.user_id, row.session_id);
		return fail(401, "invalid_grant");
	}
	const user = findUserById(row.user_id);
	if (
		!user ||
		user.status !== "active" ||
		row.expires_at <= Date.now() ||
		!activeOAuthSession(row.session_id, user.id)
	)
		return fail(401, "invalid_grant");
	const expires = Date.now() + ACCESS_TTL_MS,
		access = await signAccessToken(user, row.session_id);
	const refresh = db.transaction(() => {
		if (!activeOAuthSession(row.session_id, user.id)) return null;
		const changed = db
			.query(
				"UPDATE refresh_tokens SET revoked=1 WHERE token=? AND revoked=0 AND expires_at>?",
			)
			.run(row.token, Date.now());
		if (changed.changes !== 1) return null;
		const next = createRefreshToken(user.id, row.session_id);
		db.query("UPDATE refresh_tokens SET replaced_by=? WHERE token=?").run(
			hashToken(next),
			row.token,
		);
		db.query("UPDATE oauth_sessions SET expires_at=? WHERE id=?").run(
			Date.now() + REFRESH_TTL_MS,
			row.session_id,
		);
		return next;
	})();
	if (!refresh) {
		revokeSessionRefreshTokens(user.id, row.session_id);
		return fail(401, "invalid_grant");
	}
	return ok(pairData(user, access, refresh, expires));
});
auth.post("/api/v1/auth/logout", async (c) => {
	const identity = await authenticateAccess(c.req.header("authorization"));
	if (!identity) return fail(401, "invalid_token");
	revokeSessionRefreshTokens(identity.user.id, identity.claims.sid);
	audit(identity.user.id, identity.user.id, "auth.logout", "succeeded");
	return ok({ loggedOut: true, modelKeyRevoked: false });
});
