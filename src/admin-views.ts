import { esc } from "./html";
import { config } from "./config";
import { db, findUserById, type UserRow, type ResourceRow } from "./db";
import { publicBinding, userOperations, gatewayConfigured } from "./gateway";
import type { Operation } from "./gateway-store";

export function label(value: string): string {
	const names: Record<string, string> = {
		unprovisioned: "尚未开通",
		provisioning: "正在开通",
		awaiting_key: "待绑定模型密钥",
		ready: "绑定已就绪",
		migration_required: "待确认迁移",
		pending: "等待处理",
		running: "处理中",
		retryable_error: "稍后重试",
		waiting_verification: "等待网关验证",
		failed: "处理失败",
		succeeded: "已完成",
		superseded: "已被新操作取代",
		provision: "开通账号",
		disable: "停用网关",
		enable: "恢复网关",
		active: "启用",
		disabled: "停用",
		key_removed: "已解除密钥绑定",
		key_cleared: "已清除密钥绑定",
		key_updated: "已更新个人密钥",
		restricted: "已设置白名单",
		unrestricted: "不限制模型",
		user: "普通用户",
		admin: "管理员",
		key_available_admin_confirmed: "已确认模型密钥",
		succeeded_topup: "已充值",
	};
	return names[value] ?? value;
}
export function badge(value: string) {
	return `<span class="badge ${["ready", "succeeded"].includes(value) ? "badge-good" : ["failed", "migration_required"].includes(value) ? "badge-bad" : "badge-warn"}">${esc(label(value))}</span>`;
}
export function errorLabel(code: string) {
	const messages: Record<string, string> = {
		gateway_unavailable: "暂时无法连接网关，请检查地址和网络后重试。",
		verification_required:
			"请在 new-api 完成此操作需要的验证，再返回读取结果。",
		gateway_admin_denied: "管理员令牌权限不足，请检查账号角色和授权范围。",
		ACCESS_TOKEN_SCOPE_DENIED:
			"管理员令牌缺少所需权限范围，请在 new-api 补充 user、log 读写授权。",
		migration_confirmation_required: "请先核对旧账号映射与密钥归属。",
		model_key_not_bound: "请先绑定该用户的个人模型密钥。",
		gateway_user_mismatch: "网关用户与本地映射不一致，需要核对账号。",
		gateway_token_mismatch: "网关密钥与本地记录不一致，请在 new-api 核对该密钥是否仍存在。",
		gateway_token_not_linked: "该账号尚未自动建钥，请先开通网关账号或完成历史迁移。",
		gateway_token_ambiguous: "网关中存在同名密钥，无法自动归属，请在 new-api 清理重名密钥后重试。",
		gateway_token_key_invalid: "无法读取密钥明文，请为管理员令牌补充 api_key:reveal 权限。",
		invalid_topup_amount: "请输入有效的充值金额（大于 0 的美元数值）。",
		invalid_api_key: "请输入以 sk- 开头的有效 API Key。",
		invalid_token_id: "请输入有效的 new-api 密钥 ID（正整数）。",
		gateway_token_already_linked: "该 new-api 密钥 ID 已绑定给其他用户。",
	};
	return messages[code] ?? "操作尚未完成，请检查网关状态及目标用户。";
}
export function taskTable(rows: Operation[]) {
	return rows.length
		? `<div class="table-scroll"><table><thead><tr><th>用户 / 操作</th><th>状态</th><th>下一步</th><th></th></tr></thead><tbody>${rows.map((op) => `<tr><td><a class="row-title" href="/admin/users/${encodeURIComponent(op.user_id)}">${esc(findUserById(op.user_id)?.email ?? "已删除账号")}</a><span class="row-meta">${esc(label(op.kind))} · ${esc(op.updated_at.slice(0, 16).replace("T", " "))}</span></td><td>${badge(op.state)}</td><td>${esc(op.error_code ? errorLabel(op.error_code) : op.state === "succeeded" ? "无需处理" : "打开详情查看处理进度")}</td><td><a class="btn" href="/admin/gateway/operations/${encodeURIComponent(op.id)}">查看详情</a></td></tr>`).join("")}</tbody></table></div>`
		: '<div class="empty-state"><strong>没有待处理事项</strong>需要验证、失败或重试的操作会显示在这里。</div>';
}

export function gatewayView(user: UserRow) {
	const b = publicBinding(user.id),
		id = encodeURIComponent(user.id),
		isToken = !!b.tokenId;
	return `<a class="btn btn-quiet" href="/admin/users/${id}">← 返回账号档案</a>
 ${b.migrationNote ? '<div class="admin-alert" style="margin-top:18px">历史绑定需要人工确认，请核对目标网关、用户 ID 和密钥归属。</div>' : ""}
 <section class="admin-section admin-panel"><div class="panel-heading"><div><h2>当前连接</h2><p class="admin-muted">开通时自动创建归属管理员的独立密钥，按密钥计费与停用。</p></div>${badge(b.state)}</div><div class="record-grid"><div class="record"><div class="record-label">应用用户</div><div class="record-value">${esc(user.email)}</div></div><div class="record"><div class="record-label">网关密钥</div><div class="record-value">${isToken ? `${esc(b.tokenName ?? "")} · #${b.tokenId}` : b.remoteUserId ? `历史用户 #${b.remoteUserId}${b.username ? ` · ${esc(b.username)}` : ""}` : "尚未建钥"}</div></div><div class="record"><div class="record-label">个人模型密钥</div><div class="record-value">${b.hasKey ? "已就绪 · 原文不展示" : "未生成"}</div></div><div class="record"><div class="record-label">客户端模型地址</div><div class="record-value mono">${esc(config.clientBase || "未配置")}</div></div></div></section>
 ${isToken ? `<section class="admin-section admin-panel"><div class="panel-heading"><div><h2>额度管理</h2><p class="admin-muted">按美元充值，系统换算为网关额度并同时补充管理员共享池。</p></div>${b.observedStatus === 2 ? badge("disabled") : ""}</div><div class="panel-body"><form data-admin-form data-success="/admin/users/${id}/gateway" method="post" action="/admin/users/${id}/topup"><label for="topup-usd">充值金额（美元）</label><input id="topup-usd" name="usd" type="number" min="0.01" max="1000000" step="0.01" inputmode="decimal" placeholder="例如 5.00" required/><p class="form-help">充值会自动为该密钥增加可用额度；停用与恢复请在账号档案的账号操作中切换。</p><div class="form-actions"><button class="btn btn-primary" type="submit">充值额度</button><a class="btn" href="/admin/users/${id}">返回档案</a></div></form></div></section>` : ""}
 ${isToken ? `<section class="admin-section admin-panel"><div class="panel-heading"><div><h2>模型白名单限制</h2><p class="admin-muted">直接同步到 new-api 密钥的 model_limits，控制该用户客户端可见及可调用的模型。</p></div></div><div class="panel-body"><form data-admin-form data-success="/admin/users/${id}/gateway" method="post" action="/admin/users/${id}/models"><label for="model-limits">允许使用的模型 ID（每行一个或英文逗号分隔）</label><textarea id="model-limits" name="models" placeholder="留空表示不限制，例如：&#10;deepseek-chat&#10;claude-sonnet-4-5"></textarea><p class="form-help">保存后立即同步到 new-api 并递增密钥版本号，客户端会自动刷新可选模型列表。</p><div class="form-actions"><button class="btn btn-primary" type="submit">保存模型白名单</button></div></form></div></section>` : ""}
 ${!b.hasKey ? `<section class="admin-section admin-panel"><div class="panel-heading"><h2>开通模型密钥</h2></div><div class="panel-body"><ol class="step-list"><li><div><div class="step-title">自动建钥</div><div class="step-description">系统用管理员令牌新建独立密钥，取回明文并加密入库，无需手动粘贴 sk-。</div></div></li><li><div><div class="step-title">交付使用</div><div class="step-description">就绪后用户可在账户页读取凭据，直接访问客户端模型地址。</div></div></li></ol>${gatewayConfigured() ? user.status === "active" ? `<form data-admin-form method="post" action="/admin/users/${id}/provision"><button class="btn btn-primary" type="submit">开通 / 续跑模型密钥</button></form>` : '<p class="form-help">请先在账号档案启用该应用账号。</p>' : '<div class="admin-alert">尚未配置管理员系统令牌，无法自动建钥。</div>'}</div></section>` : ""}
 <section class="admin-section admin-panel"><div class="panel-heading"><div><h2>手动配置 / 修改个人 API Key</h2><p class="admin-muted">直接粘贴或更换该用户的 new-api 密钥（sk-...），保存前会自动校验可用性并加密入库。</p></div></div><div class="panel-body"><form data-admin-form data-success="/admin/users/${id}/gateway" method="post" action="/admin/users/${id}/key"><label for="manual-api-key">个人模型 API Key</label><input id="manual-api-key" name="api_key" type="password" autocomplete="new-password" placeholder="sk-..." required/><label for="manual-token-id">关联 new-api 密钥 ID（可选）</label><input id="manual-token-id" name="token_id" inputmode="numeric" pattern="[0-9]*" value="${esc(b.tokenId ? String(b.tokenId) : "")}" placeholder="留空则保持当前关联；填写后可联动余额与充值"/><p class="form-help">保存后会递增密钥版本号，客户端在下次请求或刷新时自动切换为新密钥。</p><div class="form-actions"><button class="btn btn-primary" type="submit">${b.hasKey ? "验证并替换 API Key" : "验证并保存 API Key"}</button><a class="btn" href="/admin/users/${id}">返回档案</a></div></form></div></section>
 ${b.migrationNote || b.remoteUserId ? `<details class="admin-section"><summary>历史迁移：手动绑定已有密钥</summary><div class="panel-body"><p class="form-help">仅用于把旧的独立账号或历史 sk- 手动迁移到本应用；新账号无需使用。</p><form data-admin-form data-success="/admin/users/${id}/gateway" method="post" action="/admin/users/${id}/gateway"><label for="binding-user">new-api 普通用户 ID</label><input id="binding-user" name="newapi_user_id" inputmode="numeric" pattern="[0-9]+" value="${esc(String(b.remoteUserId ?? ""))}" placeholder="例如 42" required/><label for="binding-key">个人模型 API Key</label><input id="binding-key" name="token" type="password" autocomplete="new-password" placeholder="sk-..."/><p class="form-help">留空则只更新用户 ID；填写密钥需勾选归属确认。</p><label class="check-label"><input name="ownership_confirmed" type="checkbox" value="1"/> 我已在 new-api 核对该密钥属于上述用户 ID</label><div class="form-actions"><button class="btn btn-primary" type="submit">验证并保存绑定</button><a class="btn" href="/admin/users/${id}">取消</a></div></form></div></details>` : ""}
 ${b.hasKey ? `<details class="admin-section"><summary>解除本应用的模型密钥绑定</summary><div class="admin-alert" style="margin-top:14px">不会撤销 new-api 中的原始密钥，已持有旧密钥的客户端仍可能访问网关。临时停用请改用账号操作。</div><form data-admin-form data-confirm="确定解除本应用的密钥绑定？这不会撤销 new-api 中的密钥。" data-success="/admin/users/${id}/gateway" method="post" action="/admin/users/${id}/key"><input name="api_key" type="hidden" value=""/><button class="btn btn-danger" type="submit">解除应用密钥绑定</button></form></details>` : ""}
 <section class="admin-section"><h2>最近网关操作</h2><div class="admin-panel">${taskTable(userOperations(user.id))}</div></section>`;
}

export function operationsView(all: boolean) {
	const rows = db
		.query(
			"SELECT * FROM gateway_operations ORDER BY updated_at DESC LIMIT 100",
		)
		.all() as Operation[];
	const events = db
		.query(
			"SELECT actor_id,target_id,action,result,created_at FROM audit_events ORDER BY id DESC LIMIT 15",
		)
		.all() as {
		actor_id: string;
		target_id: string;
		action: string;
		result: string;
		created_at: string;
	}[];
	return `<section class="admin-panel"><div class="panel-heading"><div><h2>网关连接</h2><p class="admin-muted">一个系统令牌，集中管理普通用户与消费查询。</p></div><span class="badge ${gatewayConfigured() ? "badge-good" : "badge-warn"}">${gatewayConfigured() ? "已配置" : "待配置"}</span></div><div class="record-grid"><div class="record"><div class="record-label">服务端地址</div><div class="record-value mono">${esc(config.gatewayBase || "未配置")}</div></div><div class="record"><div class="record-label">客户端地址</div><div class="record-value mono">${esc(config.clientBase || "未配置")}</div></div></div><div class="panel-body">${gatewayConfigured() ? "" : '<div class="admin-alert">尚未配置系统令牌：请用 new-api 管理员账号在其后台「个人设置 → 系统访问令牌」新建，勾选 user:read、user:write、log:read、api_key:read、api_key:write、api_key:reveal、profile:read 权限（后三项用于自动建钥与读取密钥明文），填入服务端 .env 的 NEWAPI_ADMIN_TOKEN 并重启本服务。令牌只在进程启动时从环境变量读取，管理界面不提供填写入口。</div>'}<div id="connection-result" role="status" aria-live="polite" hidden></div><button class="btn" type="button" data-check-connection>检查连接、读取与写入权限</button><p class="form-help">检查不会创建账号或修改额度：写入检查仅用不存在的用户 Id 试探权限范围，建钥检查仅列表不创建，均无副作用。敏感管理操作仍需单独验证。</p></div></section>
 <section class="admin-section admin-panel"><div class="panel-heading"><h2>操作队列</h2><div class="btn-group"><a class="btn ${!all ? "btn-primary" : ""}" href="/admin/gateway">待处理</a><a class="btn ${all ? "btn-primary" : ""}" href="/admin/gateway?view=all">全部记录</a></div></div>${taskTable(all ? rows : rows.filter((r) => !["succeeded", "superseded"].includes(r.state)))}</section>
 <section class="admin-section"><h2>最近审计</h2><div class="admin-panel">${events.length ? `<div class="table-scroll"><table><thead><tr><th>操作</th><th>操作者</th><th>目标用户</th><th>结果</th></tr></thead><tbody>${events.map((e) => `<tr><td>${esc(({ "user.create": "创建账号", "user.register": "用户注册", "gateway.bind": "关联模型账号", "gateway.provision": "开通网关", "auth.login": "登录", "auth.logout": "退出登录", "gateway.disable": "停用网关", "gateway.enable": "恢复网关", "gateway.topup": "充值额度", "user.password_reset": "重置应用密码", "user.role": "修改管理角色", "user.status": "更新账号状态", "user.delete": "删除本地账号" } as Record<string, string>)[e.action] ?? e.action)}<span class="row-meta">${esc(e.created_at.slice(0, 16).replace("T", " "))}</span></td><td class="audit-actor">${esc(findUserById(e.actor_id)?.email ?? "已删除账号")}</td><td class="audit-actor">${esc(findUserById(e.target_id)?.email ?? "已删除账号")}</td><td>${esc(label(e.result))}</td></tr>`).join("")}</tbody></table></div>` : '<div class="empty-state">暂无审计记录。</div>'}</div></section>`;
}

export function operationView(op: Operation) {
	const done = ["succeeded", "superseded"].includes(op.state),
		verify = op.state === "waiting_verification";
	return `<div class="btn-group" style="margin-bottom:18px"><a class="btn btn-quiet" href="/admin/gateway">← 返回队列</a><a class="btn" href="/admin/users/${encodeURIComponent(op.user_id)}">账号档案</a></div><section class="admin-panel"><div class="panel-heading"><h2>${esc(label(op.kind))}</h2>${badge(op.state)}</div><div class="record-grid"><div class="record"><div class="record-label">目标用户</div><div class="record-value">${esc(findUserById(op.user_id)?.email ?? "已删除账号")}</div></div><div class="record"><div class="record-label">尝试次数</div><div class="record-value">${op.attempts} 次</div></div><div class="record"><div class="record-label">创建时间</div><div class="record-value">${esc(op.created_at.slice(0, 16).replace("T", " "))}</div></div><div class="record"><div class="record-label">最近更新</div><div class="record-value">${esc(op.updated_at.slice(0, 16).replace("T", " "))}</div></div></div><div class="panel-body"><div class="${op.error_code ? "admin-alert" : "admin-notice"}">${esc(op.error_code ? errorLabel(op.error_code) : done ? "操作已经结束，无需重复执行。" : "操作已记录，可重新读取结果。")}</div>${verify ? '<ol class="step-list"><li><div><div class="step-title">到 new-api 完成管理操作</div><div class="step-description">找到此用户，按网关要求完成对应操作及身份验证。</div></div></li><li><div><div class="step-title">返回这里读取结果</div><div class="step-description">只有确认远端结果后，本应用才会更新同步状态。</div></div></li></ol>' : !done ? '<p class="admin-muted">开户重试会先查询是否已有账号，不会重复创建。请先检查网关地址和网络。</p>' : ""}${!done ? `<form data-admin-form method="post" action="/admin/gateway/operations/${encodeURIComponent(op.id)}/reconcile"><div class="form-actions"><button class="btn btn-primary" type="submit">${verify ? "已在网关完成，读取结果" : "重新读取 / 安全重试"}</button></div></form>` : ""}<details style="margin-top:22px"><summary>技术信息</summary><p class="mono">${esc(op.id)}</p><p class="mono">${esc(op.state)}${op.error_code ? ` · ${esc(op.error_code)}` : ""}</p></details></div></section>`;
}

export function resourceFormView(row?: ResourceRow) {
	let args = "";
	try {
		args = (JSON.parse(row?.args ?? "[]") as string[]).join("\n");
	} catch {
		args = row?.args ?? "";
	}
	return `<a class="btn btn-quiet" href="/admin/resources">← 返回资源市场</a><section class="admin-section admin-panel"><div class="panel-heading"><div><h2>${row ? "编辑资源" : "新增资源"}</h2><p class="admin-muted">填写安装来源，客户端将使用 git / npx 安装。</p></div></div><div class="panel-body"><form data-admin-form data-success="/admin/resources" method="post" action="/admin/resources/save" enctype="multipart/form-data"><input type="hidden" name="orig_type" value="${esc(row?.type ?? "")}"/><input type="hidden" name="orig_id" value="${esc(row?.id ?? "")}"/>
 <div class="form-grid"><div><label for="resource-type">资源类型</label><select id="resource-type" name="type" ${row ? "disabled" : ""}>${["skill", "mcp", "plugin"].map((type) => `<option value="${type}" ${row?.type === type ? "selected" : ""}>${type === "skill" ? "Skill 技能" : type === "mcp" ? "MCP 服务" : "Plugin 插件"}</option>`).join("")}</select>${row ? `<input type="hidden" name="type" value="${esc(row.type)}"/>` : ""}</div><div><label for="resource-id">唯一标识</label><input id="resource-id" name="id" value="${esc(row?.id ?? "")}" ${row ? "readonly" : ""} placeholder="例如 team-code-review" required/></div><div><label for="resource-name">显示名称</label><input id="resource-name" name="name" value="${esc(row?.name ?? "")}" maxlength="80" required/></div><div><label for="resource-version">版本</label><input id="resource-version" name="version" value="${esc(row?.version ?? "")}" placeholder="例如 1.0.0"/></div></div>
 <label for="resource-description">简短介绍</label><input id="resource-description" name="description" value="${esc(row?.description ?? "")}" maxlength="200"/>
 <label for="resource-args">安装参数 · 每行一个</label><textarea id="resource-args" name="args" required placeholder="owner/repo@skill-name">${esc(args)}</textarea><p class="form-help">Skill：技能源地址。Plugin：一个 git 地址。MCP：服务名、传输方式或命令参数。</p>
 <details class="admin-section"><summary>高级配置与附件</summary><label for="resource-env">环境变量声明 · JSON 数组</label><textarea id="resource-env" name="env" placeholder='[{"name":"API_KEY","required":true}]'>${esc(row?.env ?? "")}</textarea><label for="resource-notes">安装提示</label><input id="resource-notes" name="notes" value="${esc(row?.notes ?? "")}" maxlength="300"/><label for="resource-file">托管附件</label><input id="resource-file" name="file" type="file"/><p class="form-help">附件仅提供下载，不会替代 git / npx 安装来源。${row?.file_name ? `当前文件：${esc(row.file_name)}` : ""}</p></details>
 <label class="check-label"><input type="checkbox" name="enabled" value="1" ${!row || row.enabled ? "checked" : ""}/> 上架到客户端资源市场</label><div class="form-actions"><button class="btn btn-primary" type="submit">保存资源</button><a class="btn" href="/admin/resources">取消</a></div></form></div></section>`;
}

export function resourcesView(
	rows: ResourceRow[],
	catalog: string,
	msg?: string,
) {
	return `${msg ? `<div class="admin-notice" role="status">${esc(msg)}</div>` : ""}<section class="admin-panel"><div class="panel-heading"><div><h2>资源库</h2><p class="admin-muted">${rows.length} 项资源 · ${rows.filter((r) => r.enabled).length} 项已上架</p></div><a class="btn btn-primary" href="/admin/resources/new">新增资源</a></div>${rows.length ? `<div class="table-scroll"><table><thead><tr><th>名称 / 标识</th><th>类型</th><th>版本</th><th>状态</th><th></th></tr></thead><tbody>${rows.map((r) => `<tr><td><a class="row-title" href="/admin/resources/edit/${encodeURIComponent(r.type)}/${encodeURIComponent(r.id)}">${esc(r.name)}</a><span class="row-meta">${esc(r.id)}</span></td><td>${esc(r.type === "skill" ? "Skill 技能" : r.type === "mcp" ? "MCP 服务" : "Plugin 插件")}</td><td>${esc(r.version ?? "未设置")}</td><td><span class="badge ${r.enabled ? "badge-good" : ""}">${r.enabled ? "已上架" : "未上架"}</span></td><td><div class="btn-group"><a class="btn" href="/admin/resources/edit/${encodeURIComponent(r.type)}/${encodeURIComponent(r.id)}">编辑</a><form class="inline-form" data-admin-form method="post" action="/admin/resources/toggle"><input name="type" type="hidden" value="${esc(r.type)}"/><input name="id" type="hidden" value="${esc(r.id)}"/><button class="btn" type="submit">${r.enabled ? "下架" : "上架"}</button></form><form class="inline-form" data-admin-form data-confirm="删除资源后，客户端无法继续下载它的托管附件。确定删除？" method="post" action="/admin/resources/delete"><input name="type" type="hidden" value="${esc(r.type)}"/><input name="id" type="hidden" value="${esc(r.id)}"/><button class="btn btn-danger" type="submit">删除</button></form></div></td></tr>`).join("")}</tbody></table></div>` : '<div class="empty-state"><strong>资源库还是空的</strong>添加团队技能、MCP 服务或插件后，上架到客户端。</div>'}</section><section class="admin-section"><details><summary>客户端目录地址</summary><p class="mono">${esc(catalog)}</p><p class="admin-muted">把此地址设置为客户端资源市场目录，无需填写系统管理令牌。</p></details></section>`;
}
