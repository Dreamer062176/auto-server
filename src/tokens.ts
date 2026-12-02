import { jwtVerify, SignJWT } from "jose";

const secret = process.env.APP_SECRET ?? "";
if (secret.length < 32) {
	console.warn(
		"[auth-server] WARNING: APP_SECRET missing or shorter than 32 chars — using an insecure dev key. Set APP_SECRET in .env before deploying!",
	);
}
const KEY = new TextEncoder().encode(
	secret || "dev-insecure-secret-change-me-0123456789",
);

export const ACCESS_TTL_MS = Number(process.env.ACCESS_TTL_MINUTES ?? 60) * 60 * 1000;

export interface AccessClaims {
	sub: string;
	sid: string;
	email: string;
	name: string;
	exp: number;
}

export async function signAccessToken(
	user: { id: string; email: string; name: string },
	sessionId: string,
): Promise<string> {
	return new SignJWT({ email: user.email, name: user.name, sid: sessionId })
		.setProtectedHeader({ alg: "HS256" })
		.setSubject(user.id)
		// jti guarantees uniqueness: iat/exp are second-granular, so two tokens
		// issued in the same second would otherwise be byte-identical.
		.setJti(crypto.randomUUID())
		.setIssuedAt()
		.setExpirationTime(Math.floor((Date.now() + ACCESS_TTL_MS) / 1000))
		.sign(KEY);
}

export async function verifyAccessToken(token: string): Promise<AccessClaims | null> {
	try {
		const { payload } = await jwtVerify(token, KEY, { algorithms: ["HS256"] });
		if (typeof payload.sub !== "string") return null;
		return {
			sub: payload.sub,
			sid: typeof payload.sid === "string" ? payload.sid : "",
			email: typeof payload.email === "string" ? payload.email : "",
			name: typeof payload.name === "string" ? payload.name : "",
			exp: typeof payload.exp === "number" ? payload.exp : 0,
		};
	} catch {
		return null;
	}
}

/**
 * The desktop client (until the `workos:` prefix is removed in the fork)
 * sends the stored access token as `Bearer workos:<jwt>` or `workos:<jwt>`.
 * Tolerate both here so the server works without the client-side patch.
 */
export function normalizeBearerToken(header: string | undefined): string {
	let token = (header ?? "").replace(/^Bearer\s+/i, "").trim();
	if (/^workos:/i.test(token)) token = token.slice("workos:".length).trim();
	return token;
}
