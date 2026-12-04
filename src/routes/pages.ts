import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import {
	createUser,
	createWebSession,
	deleteWebSession,
	findUserByEmail,
	findUserById,
	findWebSession,
	updateLastLogin,
	WEB_SESSION_TTL_MS,
} from "../db";
import { esc, infoPage, layout, loginPage, registerPage } from "../html";
import { fail } from "../envelope";
import { gatewayConfigured, provision, publicBinding } from "../gateway";
import { audit } from "../gateway-store";

export const pages = new Hono();

// Closed by default for team-internal deployments; set ALLOW_REGISTER=1 to enable self-registration.
const ALLOW_REGISTER = (process.env.ALLOW_REGISTER ?? "0") === "1";
const IS_SECURE = (process.env.BASE_URL ?? "").startsWith("https://");
const dummyPasswordHash = Bun.password.hash(crypto.randomUUID());
// An initial gateway password is never persisted. Claimable once by its owner.
const onboarding = new Map<string, { password: string; expires: number }>();
const pruneOnboarding = setInterval(() => {
	for (const [id, item] of onboarding)
		if (item.expires < Date.now()) onboarding.delete(id);
}, 30000);
pruneOnboarding.unref();

// —— bounded per-IP and per-account failure limiters ——
const WINDOW_MS = 15 * 60 * 1000;
const MAX_TRACKED_KEYS = 5000;
const ipAttempts = new Map<string, { count: number; resetAt: number }>();
const accountAttempts = new Map<string, { count: number; resetAt: number }>();

function clientIp(c: { req: { header: (name: string) => string | undefined } }): string {
	const cf = c.req.header("cf-connecting-ip")?.trim();
	if (cf) return cf.slice(0, 64);
	const xff = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
	if (xff) return xff.slice(0, 64);
	const real = c.req.header("x-real-ip")?.trim();
	if (real) return real.slice(0, 64);
	return "unknown";
}

function pruneMap(map: Map<string, { count: number; resetAt: number }>, now: number): void {
	for (const [key, value] of map) {
		if (value.resetAt < now) map.delete(key);
	}
	// Evict oldest entries instead of locking out all users globally on flood.
	while (map.size >= MAX_TRACKED_KEYS) {
		const oldest = map.keys().next().value;
		if (oldest === undefined) break;
		map.delete(oldest);
	}
}

function isLimited(
	map: Map<string, { count: number; resetAt: number }>,
	key: string,
	limit: number,
): boolean {
	const entry = map.get(key);
	if (!entry || entry.resetAt < Date.now()) return false;
	return entry.count >= limit;
}

function bumpFailure(
	map: Map<string, { count: number; resetAt: number }>,
	key: string,
): void {
	const now = Date.now();
	pruneMap(map, now);
	const entry = map.get(key);
	if (!entry || entry.resetAt < now) {
		map.set(key, { count: 1, resetAt: now + WINDOW_MS });
	} else {
		entry.count += 1;
	}
}

function rateLimited(ipKey: string, accountKey: string): boolean {
	return isLimited(ipAttempts, ipKey, 20) || isLimited(accountAttempts, accountKey, 10);
}
function recordFailure(ipKey: string, accountKey: string): void {
	bumpFailure(ipAttempts, ipKey);
	bumpFailure(accountAttempts, accountKey);
}
function clearFailures(ipKey: string, accountKey: string): void {
	accountAttempts.delete(accountKey);
	ipAttempts.delete(ipKey);
}

/** Only allow relative paths we own as post-login targets. */
function safeNext(next: string | undefined): string {
	if (
		next &&
		!/[\\\x00-\x20]/.test(next) &&
		(/^\/api\/v1\/auth\/authorize\?/.test(next) ||
			/^\/admin(\/|\?|$)/.test(next))
	)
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
	const form = await c.req.formData();
	const email = String(form.get("email") ?? "")
		.trim()
		.toLowerCase();
	const password = String(form.get("password") ?? "");
	const ipKey = `ip:${clientIp(c)}`;
	const accountKey = `account:${email.slice(0, 254)}`;
	if (rateLimited(ipKey, accountKey)) {
		return c.html(
			loginPage({
				next: safeNext(String(form.get("next") ?? "")),
				error: "尝试次数过多，请 15 分钟后再试",
				allowRegister: ALLOW_REGISTER,
			}),
			429,
		);
	}
	const next = safeNext(String(form.get("next") ?? ""));
	if (password.length > 1024 || email.length > 254)
		return c.html(
			loginPage({
				next,
				error: "邮箱或密码不正确",
				allowRegister: ALLOW_REGISTER,
			}),
			401,
		);

	const user = findUserByEmail(email);
	const valid = await Bun.password
		.verify(password, user?.password_hash ?? (await dummyPasswordHash))
		.catch(() => false);
	if (!user || !valid) {
		recordFailure(ipKey, accountKey);
		return c.html(
			loginPage({
				next,
				error: "邮箱或密码不正确",
				allowRegister: ALLOW_REGISTER,
			}),
			401,
		);
	}
	if (user.status !== "active") {
		return c.html(
			loginPage({
				next,
				error: "邮箱或密码不正确",
				allowRegister: ALLOW_REGISTER,
			}),
			401,
		);
	}
	clearFailures(ipKey, accountKey);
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
	if (!ALLOW_REGISTER)
		return fail(403, "registration_disabled", "注册当前已关闭");
	return c.html(
		registerPage({
			next: c.req.query("next") ?? "/",
			error: c.req.query("error"),
		}),
	);
});

pages.post("/register", async (c) => {
	if (!ALLOW_REGISTER)
		return fail(403, "registration_disabled", "注册当前已关闭");
	const form = await c.req.formData();
	const email = String(form.get("email") ?? "")
		.trim()
		.toLowerCase();
	const name = String(form.get("name") ?? "").trim();
	const password = String(form.get("password") ?? "");
	const next = safeNext(String(form.get("next") ?? ""));

	if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
		return c.html(registerPage({ next, error: "邮箱格式不正确" }), 400);
	}
	if (password.length < 8 || password.length > 1024 || email.length > 254) {
		return c.html(registerPage({ next, error: "密码至少 8 位" }), 400);
	}
	if (findUserByEmail(email)) {
		return c.html(registerPage({ next, error: "该邮箱已被注册" }), 400);
	}
	let user: any;
	try {
		user = createUser(email, await Bun.password.hash(password), name);
	} catch {
		return c.html(
			registerPage({ next, error: "注册暂不可用，请稍后重试" }),
			503,
		);
	}
	const sessionId = createWebSession(user.id);
	setCookie(c, "sid", sessionId, {
		httpOnly: true,
		sameSite: "Lax",
		secure: IS_SECURE,
		maxAge: Math.floor(WEB_SESSION_TTL_MS / 1000),
		path: "/",
	});
	audit(user.id, user.id, "user.register", "succeeded");
	if (gatewayConfigured()) {
		try {
			const result = await provision(user.id, user.id);
			if (result.initialPassword)
				onboarding.set(user.id, {
					password: result.initialPassword,
					expires: Date.now() + 120000,
				});
		} catch (error) {
			console.error(
				"[auth-server] gateway provision deferred",
				error instanceof Error ? error.name : "Error",
			);
		}
		return c.redirect(`/gateway/onboarding?next=${encodeURIComponent(next)}`);
	}
	return c.redirect(next);
});

pages.get("/gateway/onboarding", (c) => {
	const sid = getCookie(c, "sid"),
		session = sid ? findWebSession(sid) : null;
	const user = session ? findUserById(session.user_id) : null;
	if (!session || user?.status !== "active") return c.redirect("/login");
	const entry = onboarding.get(session.user_id);
	onboarding.delete(session.user_id);
	for (const [id, item] of onboarding)
		if (item.expires < Date.now()) onboarding.delete(id);
	const binding = publicBinding(session.user_id);
	const password = entry && entry.expires > Date.now() ? entry.password : null;
	return c.html(
		layout(
			"网关账号初始化",
			`<h1>网关账号初始化</h1><p class="sub">状态：${esc(binding.state)}</p><div class="cred-label">网关用户名</div><div class="cred-row"><code id="ob-user" class="cred-code">${esc(binding.username ?? "尚未开通")}</code>${binding.username ? `<button class="btn" type="button" onclick="navigator.clipboard.writeText(document.getElementById('ob-user').textContent).then(()=>{this.textContent='已复制';setTimeout(()=>this.textContent='复制',1500)})">复制</button>` : ""}</div>${password ? `<div class="cred-label">初始密码（仅显示本次，请妥善保存并在 new-api 完成改密及模型密钥创建）</div><div class="cred-row"><code id="ob-pass" class="cred-code">${esc(password)}</code><button class="btn" type="button" onclick="navigator.clipboard.writeText(document.getElementById('ob-pass').textContent).then(()=>{this.textContent='已复制';setTimeout(()=>this.textContent='复制',1500)})">复制</button></div>` : `<p class="sub">未显示初始密码时，请联系管理员在 new-api 完成初始化或密码重置</p>`}<p class="sub" style="margin-top:12px;">个人模型密钥绑定后即可使用模型</p><a class="btn primary" style="display:block;text-align:center;margin-top:16px;padding:10px;" href="${esc(safeNext(c.req.query("next")))}">继续</a>`,
		),
	);
});

pages.get("/logout", (c) => {
	return c.html(
		layout(
			"退出登录",
			'<h1>退出登录</h1><form method="post" action="/logout"><button type="submit">确认退出</button></form>',
		),
	);
});
pages.post("/logout", (c) => {
	const sid = getCookie(c, "sid");
	if (sid) {
		deleteWebSession(sid);
		deleteCookie(c, "sid", { path: "/" });
	}
	return c.html(infoPage("已退出登录", "可以关闭此页面。"));
});

/** Utility shared with the authorize route: resolve the logged-in web session. */
export function currentUserFromCookie(sid: string | undefined) {
	if (!sid) return null;
	const session = findWebSession(sid);
	if (!session) return null;
	return { session };
}
