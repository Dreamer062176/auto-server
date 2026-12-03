import type { Context, Next } from "hono";
import { activeOAuthSession, findUserById } from "./db";
import { fail } from "./envelope";
import { normalizeBearerToken, verifyAccessToken } from "./tokens";

export async function authenticateAccess(header: string | undefined) {
	const claims = await verifyAccessToken(normalizeBearerToken(header));
	if (!claims || !activeOAuthSession(claims.sid, claims.sub)) return null;
	const user = findUserById(claims.sub);
	return user?.status === "active" ? { user, claims } : null;
}

// Browser cookie writes must have a same-origin source. Non-browser scripts
// without browser metadata remain compatible; cookies are SameSite=Lax.
export async function originGuard(c: Context, next: Next) {
	if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
		const origin = c.req.header("origin");
		const referer = c.req.header("referer");
		const source = origin || referer;
		const target = new URL(process.env.BASE_URL || c.req.url).origin;
		if (c.req.header("sec-fetch-site") === "cross-site")
			return fail(403, "cross_origin_request");
		if (source) {
			try {
				if (new URL(source).origin !== target)
					return fail(403, "cross_origin_request");
			} catch {
				return fail(403, "cross_origin_request");
			}
		} else if (c.req.header("sec-fetch-site"))
			return fail(403, "origin_required");
	}
	await next();
}
