import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { unlinkSync } from "node:fs";
import { join } from "node:path";
import { config } from "../config";
import {
	countAdmins,
	db,
	createUser,
	deleteResource,
	deleteUser,
	findResource,
	findUserById,
	findWebSession,
	listResources,
	listUsers,
	setResourceEnabled,
	setUserRole,
	updateUserPassword,
	revokeAllUserTokens,
	WEB_SESSION_TTL_MS,
	upsertResource,
	type ResourcePrimitive,
	type UserRow,
} from "../db";
import { fail, ok } from "../envelope";
import { adminPage, esc } from "../html";
import {
	errorLabel,
	gatewayView,
	operationView,
	operationsView,
	resourcesView,
	resourceFormView,
} from "../admin-views";
import {
	bindGateway,
	changeStatus,
	checkConnection,
	gatewayConfigured,
	provision,
	publicBinding,
	runOperation,
	setManualGatewayKey,
	topUpKey,
	updateUserModelLimits,
	userOperations,
} from "../gateway";
import { GatewayError } from "../newapi";
import { audit, bindingFor, getOperation } from "../gateway-store";

const RESOURCES_DIR = process.env.RESOURCES_DIR ?? "resources-store";

export const admin = new Hono();

/** All admin actions require an active web session whose user has the admin role. */
function currentAdmin(c: any): UserRow | null {
	const sid = getCookie(c, "sid");
	if (!sid) return null;
	const session = findWebSession(sid);
	if (!session) return null;
	const user = findUserById(session.user_id);
	if (!user || user.role !== "admin" || user.status !== "active") return null;
	return user;
}

admin.use("/admin/*", guard);
admin.use("/admin", guard);

async function guard(c: any, next: () => Promise<void>) {
	if (!currentAdmin(c)) {
		if (wantsJson(c)) return fail(401, "admin_login_required");
		// Not signed in as admin: send to the normal login page; /login's
		// safeNext allows /admin paths, non-admins get a 403 after login.
		return c.redirect(`/login?next=${encodeURIComponent(c.req.path)}`);
	}
	if (!["GET", "HEAD"].includes(c.req.method)) {
		const session = findWebSession(getCookie(c, "sid")!);
		if (
			!session ||
			Date.now() - (session.expires_at - WEB_SESSION_TTL_MS) > 15 * 60 * 1000
		)
			return fail(
				403,
				"admin_reauthentication_required",
				"请重新登录后执行管理操作",
			);
	}
	await next();
}

async function readForm(c: any): Promise<FormData> {
	if (!(c.req.header("content-type") ?? "").includes("application/json"))
		return c.req.formData();
	const value = await c.req.json(),
		form = new FormData();
	if (!value || typeof value !== "object" || Array.isArray(value)) return form;
	for (const [key, item] of Object.entries(value))
		if (["string", "number", "boolean"].includes(typeof item))
			form.set(key, String(item));
	return form;
}

/** Actions answer JSON when ?format=json (or a JSON body) so scripts can call them. */
function wantsJson(c: any): boolean {
	return (
		c.req.query("format") === "json" ||
		(c.req.header("content-type") ?? "").includes("application/json")
	);
}
function stateLabel(state: string): string {
	const labels: Record<string, string> = {
		unprovisioned: "尚未开通",
		provisioning: "正在开通",
		awaiting_key: "待绑定模型密钥",
		ready: "可用",
		migration_required: "待确认迁移",
		pending: "等待处理",
		running: "处理中",
		retryable_error: "可重试",
		waiting_verification: "等待网关验证",
		failed: "处理失败",
		succeeded: "已完成",
		superseded: "已被更新操作取代",
		active: "启用",
		disabled: "停用",
		provision: "开通账号",
		disable: "停用网关",
		enable: "恢复网关",
	};
	return labels[state] ?? state;
}
function statusBadge(label: string, tone = "neutral") {
	return `<span class="badge ${tone === "good" ? "badge-good" : tone === "warning" ? "badge-warn" : tone === "bad" ? "badge-bad" : ""}">${esc(label)}</span>`;
}
function pageNotice(message: string | undefined, tone = "good") {
	return message
		? `<div class="admin-notice ${tone === "error" ? "admin-alert error" : tone === "warning" ? "admin-alert" : ""}" role="status">${esc(message)}</div>`
		: "";
}
function auditActionLabel(action: string) {
	const map: Record<string, string> = {
		"user.create": "创建账号",
		"user.register": "用户注册",
		"user.status": "修改账号状态",
		"user.password_reset": "重置登录密码",
		"user.role": "修改管理角色",
		"user.delete": "删除本地账号",
		"gateway.bind": "关联模型账号",
		"gateway.key_manual": "手动配置模型密钥",
		"gateway.model_limits": "更新模型白名单",
		"gateway.provision": "开通网关账号",
		"gateway.disable": "停用网关",
		"gateway.enable": "恢复网关",
		"gateway.topup": "充值额度",
		"auth.login": "登录",
		"auth.logout": "退出登录",
	};
	return map[action] ?? action;
}

function operationPage(
	userId: string,
	result: {
		operation: { id: string; state: string; error_code: string | null };
		initialPassword?: string;
	},
	email = "管理员",
) {
	const b = publicBinding(userId);
	return adminPage(
		"操作结果",
		"operations",
		`<section class="admin-panel"><div class="panel-heading"><h2>${esc(stateLabel(result.operation.state))}</h2></div><div class="panel-body"><p>${esc(result.operation.error_code ? errorLabel(result.operation.error_code) : "操作结果已记录")}</p><p>网关用户名：<code>${esc(b.username ?? "尚未生成")}</code></p>${result.initialPassword ? `<div class="admin-alert">初始密码仅显示本次，请立即交付用户。</div><code class="credential-value">${esc(result.initialPassword)}</code>` : ""}<div class="form-actions"><a class="btn btn-primary" href="/admin/users/${encodeURIComponent(userId)}">账号档案</a><a class="btn" href="/admin/gateway/operations/${encodeURIComponent(result.operation.id)}">操作详情</a></div></div></section>`,
		email,
	);
}
function done(c: any, data: unknown, msg: string) {
	if (wantsJson(c)) return ok(data);
	return c.redirect(`/admin?msg=${encodeURIComponent(msg)}`);
}

admin.get("/admin", (c) => {
	const me = currentAdmin(c)!;
	const q = (c.req.query("q") ?? "").trim().slice(0, 120);
	const msg = c.req.query("msg") ?? "";
	const users = listUsers(q);
	const summary = listUsers();
	const linked = summary.filter(
		(u) => publicBinding(u.id).state === "ready",
	).length;
	const attention = summary.filter(
		(u) => !["ready", "unprovisioned"].includes(publicBinding(u.id).state),
	).length;
	const content = `${pageNotice(msg)}
 <section class="overview-grid" aria-label="账号摘要">
  <div class="overview-item"><div class="overview-value">${summary.length}</div><div class="overview-label">账号总数</div></div>
  <div class="overview-item"><div class="overview-value">${summary.filter((u) => u.status === "active").length}</div><div class="overview-label">当前启用</div></div>
  <div class="overview-item"><div class="overview-value">${linked}</div><div class="overview-label">模型服务可用</div></div>
  <div class="overview-item"><div class="overview-value">${attention}</div><div class="overview-label">需要处理</div></div>
 </section>
 <section class="admin-section admin-panel">
  <div class="panel-heading"><div><h2>用户账号</h2><p class="admin-muted">停用、角色调整和模型绑定均在个人档案中完成。</p></div><a class="btn btn-primary" href="/admin/users/new">新建账号</a></div>
  <div class="panel-body"><form class="toolbar" method="get" action="/admin"><div class="search-form"><input aria-label="搜索用户" name="q" placeholder="搜索邮箱、昵称或账号 ID" value="${esc(q)}"/><button class="btn" type="submit">查找</button>${q ? '<a class="btn btn-quiet" href="/admin">清除</a>' : ""}</div><span class="admin-muted">${users.length} 条结果</span></form></div>
  ${
		users.length
			? `<div class="table-scroll"><table><thead><tr><th>用户</th><th>应用账号</th><th>模型服务</th><th>最近登录</th><th></th></tr></thead><tbody>${users
					.map((u) => {
						const binding = publicBinding(u.id),
							gatewayTone =
								binding.state === "ready"
									? "good"
									: ["migration_required", "failed"].includes(binding.state)
										? "bad"
										: "warning";
						return `<tr><td><a class="row-title" href="/admin/users/${encodeURIComponent(u.id)}">${esc(u.name || u.email)}</a><span class="row-meta">${esc(u.email)}${u.id === me.id ? " · 你" : ""}</span></td><td>${statusBadge(u.status === "active" ? "启用" : "已停用", u.status === "active" ? "good" : "bad")} <span class="row-meta">${u.role === "admin" ? "管理员" : "普通用户"} · ${u.active_sessions} 个在线会话</span></td><td>${statusBadge(stateLabel(binding.state), gatewayTone)}</td><td>${esc(u.last_login_at ? u.last_login_at.slice(0, 16).replace("T", " ") : "尚未登录")}</td><td><a class="btn" href="/admin/users/${encodeURIComponent(u.id)}">打开档案</a></td></tr>`;
					})
					.join("")}</tbody></table></div>`
			: `<div class="empty-state"><strong>${q ? "没有匹配账号" : "还没有用户账号"}</strong>${q ? "换个邮箱、昵称或 ID 试试" : "创建第一个账号后，它会显示在这里。"}</div>`
	}
 </section>
`;
	return c.html(
		adminPage(
			"账户",
			"accounts",
			content,
			me.email,
			"账号、登录状态与模型服务集中管理。",
		),
	);
});

admin.get("/admin/users/new", (c) => {
	const me = currentAdmin(c)!;
	const content = `${pageNotice(c.req.query("error"), "error")}<section class="admin-panel"><div class="panel-heading"><div><h2>新建账号</h2><p class="admin-muted">应用账号与模型网关账号分别创建；创建后仍需绑定个人模型密钥。</p></div></div><div class="panel-body"><form data-admin-form method="post" action="/admin/users/create" class="admin-form">
 <label for="new-email">登录邮箱</label><input id="new-email" name="email" type="email" autocomplete="email" maxlength="254" placeholder="name@example.com" required/>
 <label for="new-name">显示名称</label><input id="new-name" name="name" maxlength="64" placeholder="用户在后台显示的名称" required/>
 <label for="new-password">初始登录密码</label><input id="new-password" name="password" type="password" autocomplete="new-password" minlength="8" maxlength="1024" placeholder="至少 8 位" required/><p class="form-help">这是应用账号密码。new-api 的首次密码由系统单独生成并一次性交付。</p>
 <div class="form-actions"><button class="btn btn-primary" type="submit">创建账号</button><a class="btn" href="/admin">取消</a></div></form></div></section>
 <ol class="step-list" style="margin-top:22px"><li><div><div class="step-title">创建应用账号和普通网关账号</div><div class="step-description">系统自动记录开通结果，可从失败步骤续跑。</div></div></li><li><div><div class="step-title">完成网关初始登录</div><div class="step-description">将一次性初始密码交付用户；不要复用应用密码。</div></div></li><li><div><div class="step-title">绑定个人模型密钥</div><div class="step-description">核对 new-api 用户归属后，用户才能开始对话。</div></div></li></ol>`;
	return c.html(
		adminPage(
			"新建账号",
			"accounts",
			content,
			me.email,
			"先创建应用身份，再完成网关关联。",
		),
	);
});

admin.get("/admin/users/:id", (c) => {
	const me = currentAdmin(c)!,
		user = findUserById(c.req.param("id"));
	if (!user) return fail(404, "用户不存在");
	const binding = publicBinding(user.id),
		ops = userOperations(user.id),
		tone =
			binding.state === "ready"
				? "good"
				: ["migration_required", "failed"].includes(binding.state)
					? "bad"
					: "warning";
	const events = db
		.query(
			"SELECT action,result,created_at FROM audit_events WHERE target_id=? ORDER BY id DESC LIMIT 12",
		)
		.all(user.id) as { action: string; result: string; created_at: string }[];
	const linked =
		!!binding.remoteUserId ||
		binding.hasKey ||
		binding.state === "migration_required";
	const content = `${pageNotice(c.req.query("msg"))}
 <div class="btn-group" style="margin-bottom:17px"><a class="btn btn-quiet" href="/admin">← 返回账号</a></div>
 <section class="admin-panel"><div class="panel-heading"><div><h2>账户概况</h2><p class="admin-muted">创建于 ${esc(user.created_at.slice(0, 10))} · 最近登录 ${esc(user.last_login_at ? user.last_login_at.slice(0, 16).replace("T", " ") : "尚未登录")}</p></div>${statusBadge(user.status === "active" ? "应用账号启用" : "应用账号已停用", user.status === "active" ? "good" : "bad")}</div><div class="record-grid"><div class="record"><div class="record-label">登录邮箱</div><div class="record-value">${esc(user.email)}</div></div><div class="record"><div class="record-label">显示名称</div><div class="record-value">${esc(user.name)}</div></div><div class="record"><div class="record-label">管理角色</div><div class="record-value">${user.role === "admin" ? "管理员" : "普通用户"}</div></div><div class="record"><div class="record-label">在线应用会话</div><div class="record-value">${(db.query("SELECT COUNT(*) AS n FROM refresh_tokens WHERE user_id=? AND revoked=0 AND expires_at>?").get(user.id, Date.now()) as { n: number }).n}</div></div></div></section>
 <section class="admin-section admin-panel"><div class="panel-heading"><div><h2>模型服务</h2><p class="admin-muted">个人模型密钥加密保存；原始值不会再次显示。</p></div>${statusBadge(stateLabel(binding.state), tone)}</div><div class="panel-body"><div class="record-grid"><div class="record"><div class="record-label">new-api 用户 ID</div><div class="record-value">${binding.remoteUserId ?? "尚未关联"}</div></div><div class="record"><div class="record-label">模型密钥</div><div class="record-value">${binding.hasKey ? (binding.ownershipConfirmed ? "已绑定 · 归属已确认" : "已绑定 · 待确认归属") : "尚未绑定"}</div></div><div class="record"><div class="record-label">网关账号状态</div><div class="record-value">${binding.observedStatus === 1 ? "启用" : binding.observedStatus === 2 ? "停用" : "尚未同步"}</div></div><div class="record"><div class="record-label">最近网关同步</div><div class="record-value">${esc(binding.observedAt ?? "尚未同步")}</div></div></div>${binding.migrationNote ? `<div class="admin-alert" style="margin-top:15px">旧绑定需要确认：${esc(binding.migrationNote)}</div>` : ""}<div class="form-actions"><a class="btn btn-primary" href="/admin/users/${encodeURIComponent(user.id)}/gateway">管理网关绑定</a>${gatewayConfigured() && !binding.remoteUserId && user.status === "active" ? `<form data-admin-form method="post" action="/admin/users/${encodeURIComponent(user.id)}/provision"><button class="btn" type="submit">开通网关账号</button></form>` : ""}</div></div></section>
 <section class="admin-section admin-panel"><div class="panel-heading"><div><h2>账号操作</h2><p class="admin-muted">停用会立即撤销所有应用会话；网关侧结果单独显示。</p></div></div><div class="panel-body"><div class="record-grid"><div class="record"><div class="record-label">应用访问</div><div class="record-value">${user.status === "active" ? "允许登录与使用账户 API" : "禁止登录与刷新凭据"}</div><div class="form-actions"><form data-admin-form method="post" data-confirm="此操作会更改应用访问状态，并可能需要在 new-api 完成网关验证。确定继续？" action="/admin/users/${user.id}/status"><input type="hidden" name="status" value="${user.status === "active" ? "disabled" : "active"}"/><button class="btn ${user.status === "active" ? "btn-danger" : "btn-primary"}" type="submit" ${user.id === me.id ? "disabled" : ""}>${user.status === "active" ? "立即停用" : "申请恢复"}</button></form></div></div><div class="record"><div class="record-label">重置应用密码</div><form data-admin-form method="post" action="/admin/users/${user.id}/password"><label for="reset-password">新登录密码</label><input id="reset-password" name="password" type="password" autocomplete="new-password" minlength="8" maxlength="1024" placeholder="至少 8 位" required/><p class="form-help">重置后，用户需要重新登录。不会修改 new-api 密码。</p><div class="form-actions"><button class="btn" type="submit" ${user.id === me.id ? "disabled" : ""}>重置应用密码</button></div></form></div><div class="record"><div class="record-label">管理角色</div><div class="record-value">${user.role === "admin" ? "管理员 · 可访问服务端后台" : "普通用户 · 仅访问自己的账户"}</div><form data-admin-form method="post" data-confirm="更改角色会撤销该账号的应用会话。确定继续？" action="/admin/users/${user.id}/role"><input type="hidden" name="role" value="${user.role === "admin" ? "user" : "admin"}"/><div class="form-actions"><button class="btn" type="submit" ${user.id === me.id ? "disabled" : ""}>${user.role === "admin" ? "降为普通用户" : "提升为管理员"}</button></div></form></div></div></div></section>
 <section class="admin-section"><h2>最近操作</h2><div class="admin-panel">${events.length ? `<div class="table-scroll"><table><thead><tr><th>操作</th><th>结果</th><th>时间</th></tr></thead><tbody>${events.map((e) => `<tr><td>${esc(auditActionLabel(e.action))}</td><td>${esc(stateLabel(e.result))}</td><td>${esc(e.created_at)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty-state">暂无账号操作记录。</div>`}</div></section>
 ${ops.length ? `<section class="admin-section"><h2>网关操作</h2><div class="admin-panel"><div class="table-scroll"><table><thead><tr><th>动作</th><th>状态</th><th>结果说明</th><th></th></tr></thead><tbody>${ops.map((op) => `<tr><td>${esc(stateLabel(op.kind))}</td><td>${statusBadge(stateLabel(op.state), op.state === "succeeded" ? "good" : ["failed"].includes(op.state) ? "bad" : "warning")}</td><td>${esc(op.error_code ? errorLabel(op.error_code) : "无错误")}</td><td><a class="btn" href="/admin/gateway/operations/${encodeURIComponent(op.id)}">查看</a></td></tr>`).join("")}</tbody></table></div></div></section>` : ""}
 ${user.id !== me.id && !linked ? `<details class="admin-section"><summary>删除未关联的本地账号</summary><div class="admin-alert" style="margin-top:12px">仅限尚未创建或关联网关账号的本地记录。已关联用户应先停用，避免丢失网关映射和审计。</div><form data-admin-form data-success="/admin" method="post" action="/admin/users/${user.id}/delete"><label class="check-label"><input type="checkbox" name="confirm" value="${esc(user.email)}" required/> 我确认删除本地账号 ${esc(user.email)}</label><div class="form-actions"><button class="btn btn-danger" type="submit">删除本地账号</button></div></form></details>` : ""}`;
	return c.html(
		adminPage("账号档案", "accounts", content, me.email, user.email),
	);
});

admin.post("/admin/users/create", async (c) => {
	const form = await readForm(c);
	const email = String(form.get("email") ?? "")
		.trim()
		.toLowerCase();
	const name = String(form.get("name") ?? "").trim();
	const password = String(form.get("password") ?? "");
	if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
		return wantsJson(c)
			? fail(400, "invalid_email")
			: c.redirect("/admin?msg=" + encodeURIComponent("邮箱格式不正确"));
	if (password.length < 8 || password.length > 1024)
		return wantsJson(c)
			? fail(400, "weak_password")
			: c.redirect("/admin?msg=" + encodeURIComponent("密码至少 8 位"));
	const existing = listUsers(email).find((u) => u.email === email);
	if (existing)
		return wantsJson(c)
			? fail(400, "email_exists")
			: c.redirect("/admin?msg=" + encodeURIComponent("该邮箱已存在"));
	const user = createUser(email, await Bun.password.hash(password), name);
	audit(currentAdmin(c)!.id, user.id, "user.create", "succeeded");
	if (gatewayConfigured()) {
		const result = await provision(user.id, currentAdmin(c)!.id);
		if (wantsJson(c))
			return ok({
				...publicUser(user),
				gateway: { ...result, username: publicBinding(user.id).username },
			});
		return c.html(operationPage(user.id, result, currentAdmin(c)!.email));
	}
	if (wantsJson(c)) return ok(publicUser(user));
	return c.redirect(
		`/admin/users/${encodeURIComponent(user.id)}?msg=${encodeURIComponent("应用账号已创建")}`,
	);
});

admin.post("/admin/users/:id/status", async (c) => {
	const me = currentAdmin(c)!;
	const id = c.req.param("id");
	if (id === me.id) return done(c, null, "不能停用自己的账号");
	const form = await readForm(c);
	const status = String(form.get("status"));
	if (status !== "active" && status !== "disabled")
		return fail(400, "invalid_status");
	if (!findUserById(id)) return fail(404, "not_found");
	const target = findUserById(id)!;
	if (status === "disabled" && target.role === "admin" && countAdmins() <= 1)
		return done(c, null, "系统必须保留至少一名启用管理员");
	const result = await changeStatus(id, me.id, status);
	if (wantsJson(c)) return ok(result);
	return c.redirect(
		`/admin/users/${encodeURIComponent(id)}?msg=${encodeURIComponent(`应用状态已更新 · 网关操作${result.operation ? stateLabel(result.operation.state) : "无需同步"}`)}`,
	);
});

admin.post("/admin/users/:id/password", async (c) => {
	const me = currentAdmin(c)!;
	const id = c.req.param("id");
	const form = await readForm(c);
	const password = String(form.get("password") ?? "");
	if (password.length < 8 || password.length > 1024)
		return wantsJson(c)
			? fail(400, "weak_password")
			: c.redirect(
					`/admin/users/${encodeURIComponent(id)}?msg=${encodeURIComponent("密码长度应为 8 至 1024 位")}`,
				);
	if (!findUserById(id)) return fail(404, "not_found");
	if (id === me.id)
		return fail(
			403,
			"self_password_reset_disabled",
			"管理员不能使用未验证的代改密功能更改自己的密码",
		);
	updateUserPassword(id, await Bun.password.hash(password));
	audit(me.id, id, "user.password_reset", "succeeded");
	if (wantsJson(c)) return ok({ passwordReset: true });
	return c.redirect(
		`/admin/users/${encodeURIComponent(id)}?msg=${encodeURIComponent("应用密码已重置，用户需要重新登录")}`,
	);
});

admin.post("/admin/users/:id/role", async (c) => {
	const me = currentAdmin(c)!;
	const id = c.req.param("id");
	if (id === me.id) return done(c, null, "不能修改自己的角色");
	const form = await readForm(c);
	const role = String(form.get("role"));
	if (role !== "admin" && role !== "user") return fail(400, "invalid_role");
	const target = findUserById(id);
	if (!target) return fail(404, "not_found");
	if (role === "user" && target.role === "admin" && countAdmins() <= 1)
		return done(c, null, "系统必须保留至少一名管理员");
	setUserRole(id, role);
	revokeAllUserTokens(id);
	audit(me.id, id, "user.role", role);
	if (wantsJson(c)) return ok({ role });
	return c.redirect(
		`/admin/users/${encodeURIComponent(id)}?msg=${encodeURIComponent(role === "admin" ? "已设为管理员" : "已降为普通用户")}`,
	);
});

admin.post("/admin/users/:id/delete", async (c) => {
	const me = currentAdmin(c)!;
	const id = c.req.param("id");
	if (id === me.id) return done(c, null, "不能删除自己的账号");
	const target = findUserById(id);
	if (!target) return fail(404, "not_found");
	const confirmation = String((await readForm(c)).get("confirm") ?? "");
	if (confirmation !== target.email)
		return fail(400, "delete_confirmation_mismatch");
	if (target.role === "admin" && countAdmins() <= 1)
		return done(c, null, "系统必须保留至少一名管理员");
	const binding = bindingFor(id);
	if (
		binding.remote_id ||
		binding.key_cipher ||
		binding.state !== "unprovisioned"
	)
		return fail(
			409,
			"disable_linked_user_instead",
			"已关联或待迁移账号请使用停用，保留网关及审计记录",
		);
	if (userOperations(id).length)
		return fail(409, "user_has_gateway_operations");
	db.transaction(() => {
		db.query("DELETE FROM gateway_bindings WHERE user_id=?").run(id);
		deleteUser(id);
	})();
	audit(me.id, id, "user.delete", "succeeded");
	if (wantsJson(c)) return ok({ deleted: true });
	return c.redirect(`/admin?msg=${encodeURIComponent("本地账号已删除")}`);
});

// ======================= model-gateway (new-api) binding =======================

admin.get("/admin/users/:id/gateway", (c) => {
	const user = findUserById(c.req.param("id"));
	if (!user) return fail(404, "not_found");
	return c.html(
		adminPage(
			"网关绑定",
			"accounts",
			`${pageNotice(c.req.query("msg"))}${pageNotice(c.req.query("error"), "error")}${gatewayView(user)}`,
			currentAdmin(c)!.email,
			user.email,
		),
	);
});
admin.post("/admin/users/:id/key", async (c) => {
	const me = currentAdmin(c)!;
	const user = findUserById(c.req.param("id"));
	if (!user) return fail(404, "not_found");
	const form = await readForm(c);
	const apiKey = String(form.get("api_key") ?? form.get("token") ?? "").trim();
	const rawTokenId = String(form.get("token_id") ?? "").trim();
	const tokenId = rawTokenId ? Number(rawTokenId) : undefined;
	try {
		const result = await setManualGatewayKey(user.id, me.id, {
			apiKey,
			tokenId,
		});
		if (wantsJson(c)) return ok(result);
		const msg = apiKey ? "个人 API Key 已验证并保存" : "已解除个人 API Key 绑定";
		return c.redirect(
			`/admin/users/${encodeURIComponent(user.id)}/gateway?msg=${encodeURIComponent(msg)}`,
		);
	} catch (e) {
		if (e instanceof GatewayError) {
			if (wantsJson(c)) return fail(e.status, e.code);
			return c.redirect(
				`/admin/users/${encodeURIComponent(user.id)}/gateway?error=${encodeURIComponent(errorLabel(e.code))}`,
			);
		}
		throw e;
	}
});
admin.post("/admin/users/:id/gateway", async (c) => {
	const user = findUserById(c.req.param("id"));
	if (!user) return fail(404, "not_found");
	const form = await readForm(c),
		existing = bindingFor(user.id);
	const result = await bindGateway(user.id, currentAdmin(c)!.id, {
		remoteId: Number(form.get("newapi_user_id") || existing.remote_id),
		key: String(form.get("token") ?? "").trim(),
		confirmed: ["1", "true"].includes(
			String(form.get("ownership_confirmed") ?? ""),
		),
		base: String(form.get("base") ?? "").trim(),
	});
	if (wantsJson(c)) return ok(result);
	return c.redirect(`/admin/users/${encodeURIComponent(user.id)}/gateway`);
});
admin.post("/admin/users/:id/provision", async (c) => {
	const user = findUserById(c.req.param("id"));
	if (!user) return fail(404, "not_found");
	const result = await provision(user.id, currentAdmin(c)!.id);
	if (wantsJson(c))
		return ok({ ...result, username: publicBinding(user.id).username });
	return c.redirect(
		`/admin/gateway/operations/${encodeURIComponent(result.operation.id)}`,
	);
});
admin.post("/admin/users/:id/models", async (c) => {
	const me = currentAdmin(c)!;
	const id = c.req.param("id");
	if (!findUserById(id)) return fail(404, "not_found");
	const form = await readForm(c);
	const raw = String(form.get("models") ?? "");
	const models = raw
		.split(/[\r\n,]+/)
		.map((m) => m.trim())
		.filter(Boolean);
	try {
		const result = await updateUserModelLimits(id, me.id, models);
		if (wantsJson(c))
			return ok({
				...result,
				message:
					result.modelLimits.length > 0
						? `已更新模型白名单（共 ${result.modelLimits.length} 个模型）`
						: "已解除模型白名单限制（允许全部可用模型）",
			});
		const msg =
			result.modelLimits.length > 0
				? `已更新模型白名单（共 ${result.modelLimits.length} 个模型）`
				: "已解除模型白名单限制";
		return c.redirect(
			`/admin/users/${encodeURIComponent(id)}/gateway?msg=${encodeURIComponent(msg)}`,
		);
	} catch (e) {
		if (e instanceof GatewayError) {
			if (wantsJson(c)) return fail(e.status, e.code);
			return c.redirect(
				`/admin/users/${encodeURIComponent(id)}/gateway?error=${encodeURIComponent(errorLabel(e.code))}`,
			);
		}
		throw e;
	}
});
// Top up a user's admin-owned key wallet. The USD amount is converted to
// new-api quota units and mirrored into the shared administrator pool.
admin.post("/admin/users/:id/topup", async (c) => {
	const me = currentAdmin(c)!;
	const id = c.req.param("id");
	if (!findUserById(id)) return fail(404, "not_found");
	const form = await readForm(c);
	const usd = Number(String(form.get("usd") ?? "").trim());
	if (!Number.isFinite(usd) || usd <= 0 || usd > 1_000_000) {
		if (wantsJson(c)) return fail(400, "invalid_topup_amount");
		return c.redirect(
			`/admin/users/${encodeURIComponent(id)}/gateway?error=${encodeURIComponent("请输入有效的充值金额（0 至 1,000,000 美元）")}`,
		);
	}
	try {
		const result = await topUpKey(id, Math.round(usd * config.quotaPerUnit), me.id);
		if (wantsJson(c))
			return ok({ topped: true, message: `已充值 $${usd.toFixed(2)}`, ...result });
		return c.redirect(
			`/admin/users/${encodeURIComponent(id)}/gateway?msg=${encodeURIComponent(`已充值 $${usd.toFixed(2)}`)}`,
		);
	} catch (e) {
		const code = e instanceof GatewayError ? e.code : "gateway_operation_failed";
		if (wantsJson(c)) return fail(400, code);
		return c.redirect(
			`/admin/users/${encodeURIComponent(id)}/gateway?error=${encodeURIComponent(errorLabel(code))}`,
		);
	}
});
admin.get("/admin/gateway/status", async () => ok(await checkConnection()));
admin.get("/admin/gateway", (c) =>
	c.html(
		adminPage(
			"网关任务",
			"operations",
			operationsView(c.req.query("view") === "all"),
			currentAdmin(c)!.email,
			"把异常、待验证和重试事项集中处理。",
		),
	),
);
admin.get("/admin/gateway/operations/:id", (c) => {
	const op = getOperation(c.req.param("id"));
	if (!op) return fail(404, "operation_not_found");
	if (wantsJson(c)) return ok(op);
	return c.html(
		adminPage(
			"操作详情",
			"operations",
			operationView(op),
			currentAdmin(c)!.email,
			findUserById(op.user_id)?.email ?? "",
		),
	);
});
admin.post("/admin/gateway/operations/:id/reconcile", async (c) => {
	const result = await runOperation(c.req.param("id"));
	if (wantsJson(c))
		return ok({
			...result,
			username: publicBinding(result.operation.user_id).username,
		});
	return c.redirect(
		`/admin/gateway/operations/${encodeURIComponent(result.operation.id)}`,
	);
});

function publicUser(u: UserRow) {
	return {
		id: u.id,
		email: u.email,
		name: u.name,
		role: u.role,
		status: u.status,
		created_at: u.created_at,
	};
}

// ======================= resource (skills/mcp/plugin) admin =======================

const RESOURCE_TYPES: ResourcePrimitive[] = ["skill", "mcp", "plugin"];
const ID_RE = /^(?!.*\.\.)[A-Za-z0-9._@-]+$/;

function redirectResources(c: any, msg: string, error = false) {
	if (wantsJson(c))
		return error ? fail(400, "invalid_resource", msg) : ok({ message: msg });
	return c.redirect(`/admin/resources?msg=${encodeURIComponent(msg)}`);
}

admin.get("/admin/resources", (c) => {
	const rows = listResources(true),
		catalogUrl = `${new URL(c.req.url).origin}/marketplace/catalog.json`;
	return c.html(
		adminPage(
			"资源市场",
			"resources",
			resourcesView(rows, catalogUrl, c.req.query("msg")),
			currentAdmin(c)!.email,
			"维护客户端可安装的 Skill、MCP 服务和插件来源。",
		),
	);
});
admin.get("/admin/resources/new", (c) =>
	c.html(
		adminPage(
			"新增资源",
			"resources",
			resourceFormView(),
			currentAdmin(c)!.email,
			"添加一项客户端可安装的来源。",
		),
	),
);
admin.get("/admin/resources/edit/:type/:id", (c) => {
	const row = findResource(c.req.param("type"), c.req.param("id"));
	if (!row) return redirectResources(c, "资源不存在");
	return c.html(
		adminPage(
			"编辑资源",
			"resources",
			resourceFormView(row),
			currentAdmin(c)!.email,
			`${row.type} · ${row.id}`,
		),
	);
});

admin.post("/admin/resources/save", async (c) => {
	const form = await readForm(c);
	const type = String(form.get("type") ?? "") as ResourcePrimitive;
	const id = String(form.get("id") ?? "").trim();
	const name = String(form.get("name") ?? "").trim();
	const origType = String(form.get("orig_type") ?? "");
	const origId = String(form.get("orig_id") ?? "");
	if (!RESOURCE_TYPES.includes(type))
		return redirectResources(c, "类型必须为 skill/mcp/plugin", true);
	if (!ID_RE.test(id))
		return redirectResources(c, "ID 只能包含字母数字和 . _ @ / -", true);
	if (!name) return redirectResources(c, "名称不能为空", true);
	const args = String(form.get("args") ?? "")
		.split(/\r?\n/)
		.map((s) => s.trim())
		.filter(Boolean);
	if (args.length === 0)
		return redirectResources(c, "安装参数 args 至少需要一行", true);
	const envRaw = String(form.get("env") ?? "").trim();
	let envArr:
		| { name: string; required?: boolean; description?: string; url?: string }[]
		| undefined;
	if (envRaw) {
		try {
			const parsed = JSON.parse(envRaw);
			if (!Array.isArray(parsed))
				return redirectResources(c, "env 必须是 JSON 数组", true);
			envArr = parsed.filter((e) => e && typeof e.name === "string");
		} catch {
			return redirectResources(c, "env 不是合法 JSON", true);
		}
	}

	const existing = origType && origId ? findResource(origType, origId) : null;
	// renaming (new-create while an old one exists) would collide; guard it
	if (!existing && findResource(type, id))
		return redirectResources(c, "该 type:id 已存在，请改用编辑", true);

	// optional file upload
	let filePath: string | null = null;
	let fileName: string | null = null;
	const file = form.get("file");
	if (
		file &&
		typeof (file as File).arrayBuffer === "function" &&
		(file as File).size > 0
	) {
		const f = file as File;
		const ext = (f.name.match(/\.[A-Za-z0-9]+$/) ?? [""])[0];
		filePath = `${type}__${id.replace(/[\/@]/g, "_")}__${crypto.randomUUID()}${ext}`;
		fileName = f.name;
		await Bun.write(join(RESOURCES_DIR, filePath), await f.arrayBuffer());
		// replaced old file: clean up the previous one
		if (existing?.file_path && existing.file_path !== filePath) {
			try {
				unlinkSync(join(RESOURCES_DIR, existing.file_path));
			} catch {
				/* ignore */
			}
		}
	}

	const enabled = form.get("enabled") === "1";
	upsertResource({
		type,
		id,
		name,
		description: String(form.get("description") ?? "").trim() || undefined,
		args,
		env: envArr,
		notes: String(form.get("notes") ?? "").trim() || undefined,
		version: String(form.get("version") ?? "").trim() || undefined,
		filePath: filePath ?? (existing ? undefined : null),
		fileName: fileName ?? (existing ? undefined : null),
		enabled,
	});
	return redirectResources(c, `已保存：${type}:${id}`);
});

admin.post("/admin/resources/toggle", async (c) => {
	const form = await readForm(c);
	const type = String(form.get("type") ?? "");
	const id = String(form.get("id") ?? "");
	const row = findResource(type, id);
	if (!row) return redirectResources(c, "资源不存在", true);
	setResourceEnabled(type, id, row.enabled !== 1);
	return redirectResources(c, row.enabled === 1 ? "已下架" : "已上架");
});

admin.post("/admin/resources/delete", async (c) => {
	const form = await readForm(c);
	const type = String(form.get("type") ?? "");
	const id = String(form.get("id") ?? "");
	const row = deleteResource(type, id);
	if (row?.file_path) {
		try {
			unlinkSync(join(RESOURCES_DIR, row.file_path));
		} catch {
			/* ignore */
		}
	}
	return redirectResources(c, row ? `已删除 ${type}:${id}` : "资源不存在");
});
