import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { unlinkSync } from "node:fs";
import { join } from "node:path";
import {
	countAdmins,
	createUser,
	deleteResource,
	deleteUser,
	findResource,
	findUserById,
	findWebSession,
	listResources,
	listUsers,
	setGatewayBinding,
	setResourceEnabled,
	setUserRole,
	setUserStatus,
	updateUserPassword,
	upsertResource,
	type ResourcePrimitive,
	type ResourceRow,
	type UserRow,
} from "../db";
import { fail, ok } from "../envelope";
import { esc, layout } from "../html";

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
		// Not signed in as admin: send to the normal login page; /login's
		// safeNext allows /admin paths, non-admins get a 403 after login.
		return c.redirect(`/login?next=${encodeURIComponent(c.req.path)}`);
	}
	await next();
}

/** Actions answer JSON when ?format=json (or a JSON body) so scripts can call them. */
function wantsJson(c: any): boolean {
	return (
		c.req.query("format") === "json" ||
		(c.req.header("content-type") ?? "").includes("application/json")
	);
}
function done(c: any, data: unknown, msg: string) {
	if (wantsJson(c)) return ok(data);
	return c.redirect(`/admin?msg=${encodeURIComponent(msg)}`);
}

admin.get("/admin", (c) => {
	const me = currentAdmin(c)!;
	const q = c.req.query("q") ?? "";
	const msg = c.req.query("msg") ?? "";
	const rows = listUsers(q);

	const body = `
<div class="topbar">
  <div><h1>账号管理</h1><p class="sub">共 ${rows.length} 个账号${q ? `（筛选：${esc(q)}）` : ""}</p></div>
  <div><span class="sub">当前：${esc(me.email)}　<a class="btn" href="/admin/resources">资源管理</a>　<a class="btn" href="/logout">退出</a></span></div>
</div>
${msg ? `<div class="msg">${esc(msg)}</div>` : ""}
<form method="get" style="margin-bottom:16px;display:flex;gap:8px;">
  <input name="q" placeholder="搜索邮箱 / 昵称 / ID" value="${esc(q)}" style="max-width:320px"/>
  <button class="btn" type="submit">搜索</button>
</form>
<form class="create" method="post" action="/admin/users/create">
  <input name="email" type="email" placeholder="邮箱" required/>
  <input name="name" type="text" placeholder="昵称" required maxlength="64"/>
  <input name="password" type="password" placeholder="初始密码(≥8位)" required minlength="8"/>
  <button class="btn primary" type="submit">＋ 发放账号</button>
</form>
<table>
<thead><tr><th>邮箱</th><th>昵称</th><th>角色</th><th>状态</th><th>活跃会话</th><th>最近登录</th><th>创建时间</th><th>网关</th><th>操作</th></tr></thead>
<tbody>
${rows
	.map((u) => {
		const self = u.id === me.id;
		return `<tr>
<td>${esc(u.email)}${self ? " <b>(我)</b>" : ""}</td>
<td>${esc(u.name)}</td>
<td>${u.role === "admin" ? "管理员" : "用户"}</td>
<td><span class="badge ${u.status === "active" ? "on" : "off"}">${u.status === "active" ? "启用" : "已停用"}</span></td>
<td>${u.active_sessions}</td>
<td>${u.last_login_at ? esc(u.last_login_at.slice(0, 16).replace("T", " ")) : "从未"}</td>
<td>${esc(u.created_at.slice(0, 10))}</td>
<td><a class="btn" href="/admin/users/${u.id}/gateway">${u.newapi_token ? "已绑定" : "未绑定"}</a></td>
<td>
  <form class="inline" method="post" action="/admin/users/${u.id}/status">
    <input type="hidden" name="status" value="${u.status === "active" ? "disabled" : "active"}"/>
    <button class="btn ${u.status === "active" ? "danger" : "primary"}" type="submit" ${self ? "disabled title='不能操作自己'" : ""}>${u.status === "active" ? "停用" : "启用"}</button>
  </form>
  <button class="btn" type="button" onclick="resetPw('${u.id}')">改密</button>
  <form class="inline" method="post" action="/admin/users/${u.id}/role">
    <input type="hidden" name="role" value="${u.role === "admin" ? "user" : "admin"}"/>
    <button class="btn" type="submit" ${self ? "disabled" : ""}>${u.role === "admin" ? "降为普通" : "设为管理"}</button>
  </form>
  <form class="inline" method="post" action="/admin/users/${u.id}/delete" onsubmit="return confirm('确认彻底删除 ${esc(u.email)}？该操作不可恢复，建议用停用。')">
    <button class="btn danger" type="submit" ${self ? "disabled" : ""}>删除</button>
  </form>
</td></tr>`;
	})
	.join("")}
</tbody></table>
<script>
async function resetPw(id){
  const p = prompt("输入新密码（至少 8 位，将强制该用户重新登录）");
  if (!p) return;
  await fetch('/admin/users/' + id + '/password', {method:"POST",
    headers:{"content-type":"application/x-www-form-urlencoded"}, body:"password="+encodeURIComponent(p)});
  location = "/admin?msg=" + encodeURIComponent("密码已重置，该用户全部凭据已吊销");
}
</script>`;
	return c.html(layout("账号管理", body, "card wide"));
});

admin.post("/admin/users/create", async (c) => {
	const form = await c.req.formData();
	const email = String(form.get("email") ?? "").trim().toLowerCase();
	const name = String(form.get("name") ?? "").trim();
	const password = String(form.get("password") ?? "");
	if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
		return wantsJson(c) ? fail(400, "invalid_email") : c.redirect("/admin?msg=" + encodeURIComponent("邮箱格式不正确"));
	if (password.length < 8)
		return wantsJson(c) ? fail(400, "weak_password") : c.redirect("/admin?msg=" + encodeURIComponent("密码至少 8 位"));
	const existing = listUsers(email).find((u) => u.email === email);
	if (existing)
		return wantsJson(c) ? fail(400, "email_exists") : c.redirect("/admin?msg=" + encodeURIComponent("该邮箱已存在"));
	const user = createUser(email, await Bun.password.hash(password), name);
	return done(c, publicUser(user), `账号已创建：${email}`);
});

admin.post("/admin/users/:id/status", async (c) => {
	const me = currentAdmin(c)!;
	const id = c.req.param("id");
	if (id === me.id) return done(c, null, "不能停用自己的账号");
	const form = await c.req.formData();
	const status = String(form.get("status")) === "active" ? "active" : "disabled";
	if (!findUserById(id)) return fail(404, "not_found");
	setUserStatus(id, status);
	return done(c, null, status === "disabled" ? "账号已停用，在线凭据已全部吊销" : "账号已启用");
});

admin.post("/admin/users/:id/password", async (c) => {
	const id = c.req.param("id");
	const form = await c.req.formData();
	const password = String(form.get("password") ?? "");
	if (password.length < 8) return done(c, null, "密码至少 8 位");
	if (!findUserById(id)) return fail(404, "not_found");
	updateUserPassword(id, await Bun.password.hash(password));
	return done(c, null, "密码已重置，该用户全部凭据已吊销");
});

admin.post("/admin/users/:id/role", async (c) => {
	const me = currentAdmin(c)!;
	const id = c.req.param("id");
	if (id === me.id) return done(c, null, "不能修改自己的角色");
	const form = await c.req.formData();
	const role = String(form.get("role")) === "admin" ? "admin" : "user";
	const target = findUserById(id);
	if (!target) return fail(404, "not_found");
	if (role === "user" && target.role === "admin" && countAdmins() <= 1)
		return done(c, null, "系统必须保留至少一名管理员");
	setUserRole(id, role);
	return done(c, null, role === "admin" ? "已设为管理员" : "已降为普通用户");
});

admin.post("/admin/users/:id/delete", async (c) => {
	const me = currentAdmin(c)!;
	const id = c.req.param("id");
	if (id === me.id) return done(c, null, "不能删除自己的账号");
	const target = findUserById(id);
	if (!target) return fail(404, "not_found");
	if (target.role === "admin" && countAdmins() <= 1)
		return done(c, null, "系统必须保留至少一名管理员");
	deleteUser(id);
	return done(c, null, `已删除账号 ${target.email}`);
});

// ======================= model-gateway (new-api) binding =======================

function maskToken(t: string | null): string {
	if (!t) return "";
	if (t.length <= 8) return "••••";
	return `${t.slice(0, 5)}…${t.slice(-4)}`;
}

function gatewayForm(u: UserRow) {
	const defaultBase =
		process.env.NEWAPI_CLIENT_BASE_URL ?? process.env.NEWAPI_BASE_URL ?? "http://111.229.138.79";
	return `
<div class="topbar">
  <div><h1>模型网关绑定</h1><p class="sub">账号：${esc(u.email)}</p></div>
  <div><a class="btn" href="/admin">← 返回</a></div>
</div>
<p class="sub">到 new-api 后台为该用户创建两类凭据：<b>API Key（sk-...）</b>由客户端拿去调用模型；<b>系统访问令牌（access token，需 profile:read + usage:read 权限）</b>只保存在本服务端，用于查询余额与用量，绝不下发客户端。</p>
<div class="msg">${u.newapi_token ? `API Key 已绑定：<code>${esc(maskToken(u.newapi_token))}</code>` : "API Key 未绑定"}${u.newapi_access_token ? ` ｜ 访问令牌已绑定：<code>${esc(maskToken(u.newapi_access_token))}</code>` : " ｜ 访问令牌未绑定"}（重新保存会覆盖，留空=清除）</div>
<form method="post" action="/admin/users/${u.id}/gateway">
  <label>new-api API Key（sk-... ；留空并保存 = 解除绑定）</label>
  <input name="token" type="text" placeholder="sk-..." style="font-family:monospace;"/>
  <label>new-api 系统访问令牌（access token，服务端查询余额/用量用；留空并保存 = 清除）</label>
  <input name="access_token" type="text" placeholder="后台访问令牌（非 sk- 开头）" style="font-family:monospace;"/>
  <label>网关 Base（可选，留空则用 ${esc(defaultBase)}）</label>
  <input name="base" type="text" placeholder="${esc(defaultBase)}" value="${esc(u.newapi_base ?? "")}"/>
  <label>new-api 用户 ID（可选，便于对账）</label>
  <input name="newapi_user_id" type="text" value="${esc(u.newapi_user_id ?? "")}"/>
  <button class="btn primary" type="submit" style="width:100%;margin-top:16px;">保存绑定</button>
</form>`;
}

admin.get("/admin/users/:id/gateway", (c) => {
	const u = findUserById(c.req.param("id"));
	if (!u) return c.redirect("/admin?msg=" + encodeURIComponent("账号不存在"));
	return c.html(layout("网关绑定", gatewayForm(u), "card wide"));
});

admin.post("/admin/users/:id/gateway", async (c) => {
	const u = findUserById(c.req.param("id"));
	if (!u) return fail(404, "not_found");
	const form = await c.req.formData();
	const token = String(form.get("token") ?? "").trim();
	const accessToken = String(form.get("access_token") ?? "").trim();
	const base = String(form.get("base") ?? "").trim();
	const newapiUserId = String(form.get("newapi_user_id") ?? "").trim();
	setGatewayBinding(u.id, {
		token: token || null,
		accessToken: accessToken || null,
		base: base || null,
		newapiUserId: newapiUserId || null,
	});
	return done(c, null, token ? "已绑定模型网关密钥" : "已解除网关绑定");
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
const ID_RE = /^[A-Za-z0-9._@/-]+$/;

const INSTALL_HELP = `
<ul style="font-size:12.5px;color:#9aa3b2;line-height:1.7;margin:6px 0 0;padding-left:18px;">
<li><b>Skill</b>：安装时客户端跑 <code>npx skills add &lt;参数&gt; -g -a cline</code>。每行一个参数，例：<code>vercel-labs/agent-skills@my-skill</code> 或 <code>https://github.com/you/skills.git</code></li>
<li><b>Plugin</b>：安装时走 <code>git clone</code>，<b>仅支持一行</b>源地址，例：<code>https://github.com/you/plugin.git</code> 或官方 slug</li>
<li><b>MCP</b>：首行为服务名，后续为选项。stdio 例：<code>my-server</code> / <code>--</code> / <code>npx</code> / <code>-y</code> / <code>@my/mcp</code>；远程例：<code>my-server</code> / <code>--transport</code> / <code>http</code> / <code>https://…/mcp</code></li>
</ul>`;

function resourceForm(row?: ResourceRow) {
	const argsText = row
		? (JSON.parse(row.args || "[]") as string[]).join("\n")
		: "";
	const envText = row?.env ?? "";
	const typeOpts = RESOURCE_TYPES.map(
		(t) =>
			`<option value="${t}" ${row?.type === t ? "selected" : ""}>${t}</option>`,
	).join("");
	return `
<div class="topbar">
  <div><h1>${row ? "编辑资源" : "新增资源"}</h1><p class="sub">Skills / MCP / 插件将进入 /marketplace/catalog.json 供客户端拉取</p></div>
  <div><a class="btn" href="/admin/resources">← 返回列表</a></div>
</div>
<form method="post" action="/admin/resources/save" enctype="multipart/form-data">
  <input type="hidden" name="orig_type" value="${esc(row?.type ?? "")}"/>
  <input type="hidden" name="orig_id" value="${esc(row?.id ?? "")}"/>
  <div style="display:flex;gap:12px;flex-wrap:wrap;">
    <div style="flex:1;min-width:160px;"><label>类型</label><select name="type" ${row ? "disabled" : ""} style="width:100%;padding:10px;border-radius:8px;border:1px solid #2a2f3a;background:#0f1115;color:#e6e6e6;">${typeOpts}</select>${row ? '<input type="hidden" name="type" value="' + esc(row.type) + '"/>' : ""}</div>
    <div style="flex:1;min-width:160px;"><label>ID（英文标识，唯一）</label><input name="id" required pattern="[A-Za-z0-9._@/-]+" value="${esc(row?.id ?? "")}" ${row ? "readonly" : ""}/></div>
    <div style="flex:1;min-width:160px;"><label>显示名称</label><input name="name" required maxlength="80" value="${esc(row?.name ?? "")}"/></div>
    <div style="flex:1;min-width:120px;"><label>版本（可选）</label><input name="version" value="${esc(row?.version ?? "")}"/></div>
  </div>
  <label>描述（可选）</label><input name="description" maxlength="200" value="${esc(row?.description ?? "")}"/>
  <label>安装参数 args（每行一个，必填）</label>
  <textarea name="args" rows="4" style="width:100%;padding:10px;border-radius:8px;border:1px solid #2a2f3a;background:#0f1115;color:#e6e6e6;font-family:monospace;" required>${esc(argsText)}</textarea>
  <label>环境变量 env（JSON 数组，可选）</label>
  <textarea name="env" rows="2" placeholder='[{"name":"API_KEY","required":true,"description":"…"}]' style="width:100%;padding:10px;border-radius:8px;border:1px solid #2a2f3a;background:#0f1115;color:#e6e6e6;font-family:monospace;">${esc(envText)}</textarea>
  <label>安装备注 notes（可选，会展示给客户端）</label><input name="notes" maxlength="300" value="${esc(row?.notes ?? "")}"/>
  <label>上传资源文件（可选，仅作为下载托管；不影响安装逻辑）</label>
  <input type="file" name="file"/>
  ${row?.file_name ? `<p class="sub" style="margin-top:6px;">当前附件：<a href="/marketplace/files/${esc(row.type)}/${esc(row.id)}">${esc(row.file_name)}</a></p>` : ""}
  <label style="display:flex;align-items:center;gap:8px;margin-top:16px;"><input type="checkbox" name="enabled" value="1" ${!row || row.enabled ? "checked" : ""} style="width:auto;"/> 上架（出现在 catalog.json）</label>
  <button class="btn primary" type="submit" style="width:100%;margin-top:16px;">保存</button>
</form>
<div style="margin-top:18px;border-top:1px solid #2a2f3a;padding-top:12px;"><b style="font-size:13px;">各类型 args 格式说明</b>${INSTALL_HELP}</div>`;
}

function redirectResources(c: any, msg: string) {
	return c.redirect(`/admin/resources?msg=${encodeURIComponent(msg)}`);
}

admin.get("/admin/resources", (c) => {
	const msg = c.req.query("msg") ?? "";
	const rows = listResources(true);
	const origin = new URL(c.req.url).origin;
	const catalogUrl = `${origin}/marketplace/catalog.json`;
	const body = `
<div class="topbar">
  <div><h1>资源管理</h1><p class="sub">共 ${rows.length} 项 · 已上架 ${rows.filter((r) => r.enabled).length}</p></div>
  <div><a class="btn" href="/admin">← 账号管理</a>　<a class="btn" href="/admin/resources/new">＋ 新增资源</a></div>
</div>
${msg ? `<div class="msg">${esc(msg)}</div>` : ""}
<p class="sub">客户端配置：<code>CLINE_MARKETPLACE_CATALOG_URL=${esc(catalogUrl)}</code></p>
<table>
<thead><tr><th>类型</th><th>ID</th><th>名称</th><th>安装参数</th><th>文件</th><th>状态</th><th>操作</th></tr></thead>
<tbody>
${rows.length === 0 ? `<tr><td colspan="7" class="sub">暂无资源，点“新增资源”开始。</td></tr>` : ""}
${rows
	.map((r) => {
		let preview = r.args;
		try {
			preview = (JSON.parse(r.args) as string[]).join(" ␠ ");
		} catch {
			/* keep raw */
		}
		return `<tr>
<td>${esc(r.type)}</td>
<td>${esc(r.id)}</td>
<td>${esc(r.name)}${r.version ? ` <span class="sub">v${esc(r.version)}</span>` : ""}</td>
<td style="white-space:normal;max-width:360px;font-family:monospace;font-size:11.5px;">${esc(preview)}</td>
<td>${r.file_name ? `<a href="/marketplace/files/${esc(r.type)}/${esc(r.id)}">下载</a>` : "—"}</td>
<td><span class="badge ${r.enabled ? "on" : "off"}">${r.enabled ? "上架" : "下架"}</span></td>
<td>
  <a class="btn" href="/admin/resources/edit/${esc(r.type)}/${esc(r.id)}">编辑</a>
  <form class="inline" method="post" action="/admin/resources/toggle">
    <input type="hidden" name="type" value="${esc(r.type)}"/><input type="hidden" name="id" value="${esc(r.id)}"/>
    <button class="btn" type="submit">${r.enabled ? "下架" : "上架"}</button>
  </form>
  <form class="inline" method="post" action="/admin/resources/delete" onsubmit="return confirm('确认删除 ${esc(r.type)}:${esc(r.id)}？')">
    <input type="hidden" name="type" value="${esc(r.type)}"/><input type="hidden" name="id" value="${esc(r.id)}"/>
    <button class="btn danger" type="submit">删除</button>
  </form>
</td></tr>`;
	})
	.join("")}
</tbody></table>`;
	return c.html(layout("资源管理", body, "card wide"));
});

admin.get("/admin/resources/new", (c) =>
	c.html(layout("新增资源", resourceForm(), "card wide")),
);

admin.get("/admin/resources/edit/:type/:id", (c) => {
	const row = findResource(c.req.param("type"), c.req.param("id"));
	if (!row) return redirectResources(c, "资源不存在");
	return c.html(layout("编辑资源", resourceForm(row), "card wide"));
});

admin.post("/admin/resources/save", async (c) => {
	const form = await c.req.formData();
	const type = String(form.get("type") ?? "") as ResourcePrimitive;
	const id = String(form.get("id") ?? "").trim();
	const name = String(form.get("name") ?? "").trim();
	const origType = String(form.get("orig_type") ?? "");
	const origId = String(form.get("orig_id") ?? "");
	if (!RESOURCE_TYPES.includes(type)) return redirectResources(c, "类型必须为 skill/mcp/plugin");
	if (!ID_RE.test(id)) return redirectResources(c, "ID 只能包含字母数字和 . _ @ / -");
	if (!name) return redirectResources(c, "名称不能为空");
	const args = String(form.get("args") ?? "")
		.split(/\r?\n/)
		.map((s) => s.trim())
		.filter(Boolean);
	if (args.length === 0) return redirectResources(c, "安装参数 args 至少需要一行");
	const envRaw = String(form.get("env") ?? "").trim();
	let envArr: { name: string; required?: boolean; description?: string; url?: string }[] | undefined;
	if (envRaw) {
		try {
			const parsed = JSON.parse(envRaw);
			if (!Array.isArray(parsed)) return redirectResources(c, "env 必须是 JSON 数组");
			envArr = parsed.filter((e) => e && typeof e.name === "string");
		} catch {
			return redirectResources(c, "env 不是合法 JSON");
		}
	}

	const existing = origType && origId ? findResource(origType, origId) : null;
	// renaming (new-create while an old one exists) would collide; guard it
	if (!existing && findResource(type, id))
		return redirectResources(c, "该 type:id 已存在，请改用编辑");

	// optional file upload
	let filePath: string | null = null;
	let fileName: string | null = null;
	const file = form.get("file");
	if (file && typeof (file as File).arrayBuffer === "function" && (file as File).size > 0) {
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
	const form = await c.req.formData();
	const type = String(form.get("type") ?? "");
	const id = String(form.get("id") ?? "");
	const row = findResource(type, id);
	if (!row) return redirectResources(c, "资源不存在");
	setResourceEnabled(type, id, row.enabled !== 1);
	return redirectResources(c, row.enabled === 1 ? "已下架" : "已上架");
});

admin.post("/admin/resources/delete", async (c) => {
	const form = await c.req.formData();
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
