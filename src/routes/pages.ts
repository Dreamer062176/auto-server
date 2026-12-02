import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import {
	createUser,
	createWebSession,
	findUserByEmail,
	findWebSession,
	updateLastLogin,
	WEB_SESSION_TTL_MS,
} from "../db";
import { infoPage, loginPage, registerPage } from "../html";
import { fail } from "../envelope";

export const pages = new Hono();

const ALLOW_REGISTER = (process.env.ALLOW_REGISTER ?? "1") !== "0";
const IS_SECURE = (process.env.BASE_URL ?? "").startsWith("https://");

// —— naive per-IP failure limiter for credential endpoints ——
const attempts = new Map<string, { count: number; resetAt: number }>();
function rateLimited(ip: string): boolean {
	const entry = attempts.get(ip);
	if (!entry || entry.resetAt < Date.now()) return false;
	return entry.count >= 10;
}
function recordFailure(ip: string): void {
	const now = Date.now();
	const entry = attempts.get(ip);
	if (!entry || entry.resetAt < now) {
		attempts.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
	} else {
		entry.count += 1;
	}
}
function clearFailures(ip: string): void {
	attempts.delete(ip);
}

/** Only allow relative paths we own as post-login targets. */
function safeNext(next: string | undefined): string {
	if (next && (/^\/api\/v1\/auth\/authorize\?/.test(next) || /^\/admin(\?|$)/.test(next)))
		return next;
	return "/";
}

pages.get("/login", (c) => {
	return c.html(
		loginPage({
			next: c.req.query("next") ?? "/",
			error: c.req.query("error"),
			allowRegister: ALLOW_REGISTER,
		}),
	);
});

pages.post("/login", async (c) => {
	const ip = c.req.header("x-forwarded-for") ?? "local";
	if (rateLimited(ip)) {
		return c.html(
			loginPage({ next: "/", error: "尝试次数过多，请 15 分钟后再试", allowRegister: ALLOW_REGISTER }),
			429,
		);
	}
	const form = await c.req.formData();
	const email = String(form.get("email") ?? "");
	const password = String(form.get("password") ?? "");
	const next = safeNext(String(form.get("next") ?? ""));

	const user = findUserByEmail(email);
	const valid =
		user && (await Bun.password.verify(password, user.password_hash).catch(() => false));
	if (!user || !valid) {
		recordFailure(ip);
		return c.html(
			loginPage({ next, error: "邮箱或密码不正确", allowRegister: ALLOW_REGISTER }),
			401,
		);
	}
	if (user.status !== "active") {
		return c.html(
			loginPage({ next, error: "该账号已被停用，请联系管理员", allowRegister: ALLOW_REGISTER }),
			403,
		);
	}
	clearFailures(ip);
	updateLastLogin(user.id);
	const sessionId = createWebSession(user.id);
	setCookie(c, "sid", sessionId, {
		httpOnly: true,
		sameSite: "Lax",
		secure: IS_SECURE,
		maxAge: Math.floor(WEB_SESSION_TTL_MS / 1000),
		path: "/",
	});
	return c.redirect(next);
});

pages.get("/register", (c) => {
	if (!ALLOW_REGISTER) return fail(403, "registration_disabled", "注册当前已关闭");
	return c.html(
		registerPage({ next: c.req.query("next") ?? "/", error: c.req.query("error") }),
	);
});

pages.post("/register", async (c) => {
	if (!ALLOW_REGISTER) return fail(403, "registration_disabled", "注册当前已关闭");
	const form = await c.req.formData();
	const email = String(form.get("email") ?? "").trim().toLowerCase();
	const name = String(form.get("name") ?? "").trim();
	const password = String(form.get("password") ?? "");
	const next = safeNext(String(form.get("next") ?? ""));

	if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
		return c.html(registerPage({ next, error: "邮箱格式不正确" }), 400);
	}
	if (password.length < 8) {
		return c.html(registerPage({ next, error: "密码至少 8 位" }), 400);
	}
	if (findUserByEmail(email)) {
		return c.html(registerPage({ next, error: "该邮箱已被注册" }), 400);
	}
	const user = createUser(email, await Bun.password.hash(password), name);
	const sessionId = createWebSession(user.id);
	setCookie(c, "sid", sessionId, {
		httpOnly: true,
		sameSite: "Lax",
		secure: IS_SECURE,
		maxAge: Math.floor(WEB_SESSION_TTL_MS / 1000),
		path: "/",
	});
	return c.redirect(next);
});

pages.get("/logout", (c) => {
	const sid = getCookie(c, "sid");
	if (sid) deleteCookie(c, "sid", { path: "/" });
	return c.html(infoPage("已退出登录", "可以关闭此页面。"));
});

/** Utility shared with the authorize route: resolve the logged-in web session. */
export function currentUserFromCookie(sid: string | undefined) {
	if (!sid) return null;
	const session = findWebSession(sid);
	if (!session) return null;
	return { session };
}
