import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Isolated browser acceptance check. Never reads the production .env or database.
const temp = mkdtempSync(join(tmpdir(), "auth-admin-browser-"));
process.env.NODE_ENV = "test";
process.env.DB_PATH = join(temp, "preview.db");
process.env.RESOURCES_DIR = join(temp, "resources");
process.env.APP_SECRET = "preview-secret-" + crypto.randomUUID();
process.env.CREDENTIAL_ENCRYPTION_SECRET =
	"preview-vault-" + crypto.randomUUID();
const users = new Map<number, any>();
let remoteId = 40;
const upstream = Bun.serve({
	hostname: "127.0.0.1",
	port: 0,
	async fetch(req) {
		const url = new URL(req.url);
		const ok = (data: unknown) => Response.json({ success: true, data });
		if (url.pathname === "/v1/models") return ok([{ id: "preview-model" }]);
		if (req.headers.get("authorization") !== "Bearer preview-admin-token")
			return new Response("denied", { status: 403 });
		if (url.pathname === "/api/user/search")
			return ok({
				items: [...users.values()].filter((u) =>
					u.username.includes(url.searchParams.get("keyword") || ""),
				),
				total: users.size,
			});
		if (url.pathname === "/api/user/" && req.method === "POST") {
			const body: any = await req.json();
			const user = {
				id: ++remoteId,
				username: body.username,
				status: 1,
				role: 1,
				quota: 500000,
			};
			users.set(user.id, user);
			return ok({});
		}
		if (url.pathname === "/api/user/")
			return ok({ items: [...users.values()], total: users.size });
		if (url.pathname === "/api/log/") return ok({ items: [], total: 0 });
		if (url.pathname === "/api/user/manage")
			return Response.json(
				{ success: false, code: "SECURITY_PROOF_REQUIRED" },
				{ status: 403 },
			);
		const id = Number(url.pathname.match(/^\/api\/user\/(\d+)$/)?.[1]);
		return users.has(id)
			? ok(users.get(id))
			: new Response("missing", { status: 404 });
	},
});
process.env.NEWAPI_BASE_URL = upstream.url.origin;
process.env.NEWAPI_CLIENT_BASE_URL = upstream.url.origin;
process.env.NEWAPI_ADMIN_TOKEN = "preview-admin-token";
const reserve = Bun.serve({
	hostname: "127.0.0.1",
	port: 0,
	fetch: () => new Response(""),
});
const port = reserve.port!;
reserve.stop(true);
process.env.BASE_URL = `http://127.0.0.1:${port}`;
const { app } = await import("../src/app");
const db = await import("../src/db");
const hash = await Bun.password.hash("preview-pass-123");
const admin = db.createUser("admin@preview.local", hash, "团队管理员");
db.setUserRole(admin.id, "admin");
const local = db.createUser("local@preview.local", hash, "待开通用户");
const model = db.createUser("model@preview.local", hash, "模型服务用户");
await (await import("../src/gateway")).provision(model.id, admin.id);
db.upsertResource({
	type: "skill",
	id: "code-review",
	name: "团队代码审查",
	description: "统一代码检查流程",
	args: ["team/skills@code-review"],
	version: "1.0.0",
	enabled: true,
});
const server = Bun.serve({ hostname: "127.0.0.1", port, fetch: app.fetch });
const base = server.url.origin;
const debugReserve = Bun.serve({
	hostname: "127.0.0.1",
	port: 0,
	fetch: () => new Response(""),
});
const debugPort = debugReserve.port!;
debugReserve.stop(true);
const browser = Bun.spawn(
	[
		process.env.EDGE_PATH ||
			"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
		"--headless=new",
		"--disable-gpu",
		"--no-first-run",
		"--no-default-browser-check",
		`--user-data-dir=${join(temp, "edge-profile")}`,
		`--remote-debugging-port=${debugPort}`,
		"about:blank",
	],
	{ stdout: "ignore", stderr: "ignore" },
);
const output = process.env.UI_EVIDENCE_DIR || join(temp, "screenshots");
let ws: WebSocket | undefined;
let sequence = 0;
const pending = new Map<
	number,
	{ resolve: (v: any) => void; reject: (v: any) => void }
>();
const errors: string[] = [];
async function retry<T>(fn: () => Promise<T>, timeout = 15000): Promise<T> {
	const end = Date.now() + timeout;
	let last: any;
	while (Date.now() < end) {
		try {
			return await fn();
		} catch (e) {
			last = e;
			await Bun.sleep(80);
		}
	}
	throw last;
}
function send(method: string, params: any = {}): Promise<any> {
	return new Promise((resolve, reject) => {
		const id = ++sequence;
		pending.set(id, { resolve, reject });
		ws!.send(JSON.stringify({ id, method, params }));
		setTimeout(() => {
			if (pending.delete(id)) reject(new Error(`CDP timeout: ${method}`));
		}, 10000).unref();
	});
}
async function evaluate(expression: string) {
	const r = await send("Runtime.evaluate", {
		expression,
		awaitPromise: true,
		returnByValue: true,
		userGesture: true,
	});
	if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
	return r.result.value;
}
async function ready(path: string) {
	await retry(async () => {
		if (
			!(await evaluate(
				`location.pathname===${JSON.stringify(path)}&&document.readyState==='complete'`,
			))
		)
			throw new Error(
				`Waiting for ${path}: ${await evaluate("location.href+String(document.body?.innerText).slice(0,500)")}`,
			);
	});
}
async function go(path: string) {
	const nav = await send("Page.navigate", { url: base + path });
	if (nav.errorText) throw new Error(nav.errorText);
	await ready(path.split("?")[0]!);
}
async function check(expression: string, message: string) {
	if (!(await evaluate(expression))) throw new Error(message);
	console.log("PASS", message);
}
async function wait(expression: string) {
	await retry(async () => {
		if (!(await evaluate(expression)))
			throw new Error("Waiting: " + expression);
	});
}
async function fill(
	fields: Record<string, string>,
	form = "form[data-admin-form]",
) {
	await evaluate(
		`(()=>{const f=document.querySelector(${JSON.stringify(form)});for(const [name,value] of Object.entries(${JSON.stringify(fields)})){f.elements.namedItem(name).value=value;}f.requestSubmit();})()`,
	);
}
async function shot(name: string) {
	const r = await send("Page.captureScreenshot", {
		format: "png",
		captureBeyondViewport: true,
	});
	await Bun.write(join(output, name + ".png"), Buffer.from(r.data, "base64"));
}
try {
	await retry(async () => {
		const r = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
		return await r.json();
	});
	const target: any = await (
		await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, {
			method: "PUT",
		})
	).json();
	ws = new WebSocket(target.webSocketDebuggerUrl);
	await new Promise<void>((resolve, reject) => {
		ws!.onopen = () => resolve();
		ws!.onerror = reject;
	});
	ws.onmessage = (event) => {
		const msg = JSON.parse(String(event.data));
		if (msg.id) {
			const p = pending.get(msg.id);
			pending.delete(msg.id);
			if (msg.error) p?.reject(new Error(JSON.stringify(msg.error)));
			else p?.resolve(msg.result);
		} else if (msg.method === "Runtime.exceptionThrown")
			errors.push(JSON.stringify(msg.params));
	};
	await send("Page.enable");
	await send("Runtime.enable");
	await send("Emulation.setDeviceMetricsOverride", {
		width: 1440,
		height: 1000,
		deviceScaleFactor: 1,
		mobile: false,
	});
	await go("/login?next=%2Fadmin");
	await fill(
		{ email: admin.email, password: "preview-pass-123" },
		'form[action="/login"]',
	);
	await ready("/admin");
	await check(
		`document.querySelectorAll('tbody tr').length===3`,
		"账号列表加载",
	);
	await shot("accounts");
	await go("/admin/users/new");
	await fill({
		email: "new@preview.local",
		name: "新建测试用户",
		password: "new-pass-123",
	});
	await wait(`document.querySelector('#initial-credential').open`);
	await check(
		`document.querySelector('[data-initial-password]').textContent.length>8`,
		"开户后展示一次性网关凭据",
	);
	await shot("initial-credential");
	await evaluate(
		`document.querySelector('#initial-credential button').click()`,
	);
	await wait(
		`location.pathname.startsWith('/admin/gateway/operations/')&&document.readyState==='complete'`,
	);
	await go("/admin/users/" + model.id);
	await shot("account-detail");
	await go("/admin/users/" + model.id + "/gateway");
	await check(
		`document.querySelector('#binding-key').required&&document.querySelector('[name=ownership_confirmed]').required`,
		"绑定要求个人密钥与归属确认",
	);
	await evaluate(
		`document.querySelector('[name=ownership_confirmed]').checked=true`,
	);
	await fill({ newapi_user_id: "41", token: "sk-preview-user-key" });
	await wait(`document.body.textContent.includes('已绑定 · 原文不展示')`);
	await shot("binding");
	await go("/admin/gateway");
	await evaluate(`document.querySelector('[data-check-connection]').click()`);
	await wait(
		`document.querySelector('#connection-result').textContent.includes('连接正常')`,
	);
	await shot("gateway");
	await go("/admin/resources/new");
	await evaluate(`document.querySelector('details').open=true`);
	await fill({
		type: "skill",
		id: "browser-skill",
		name: "浏览器验证技能",
		args: "team/repo@browser",
		env: "{",
	});
	await wait(
		`document.querySelector('.form-feedback')?.textContent.includes('env 不是合法 JSON')`,
	);
	await check(
		`document.querySelector('[name=id]').value==='browser-skill'`,
		"资源错误保留表单数据",
	);
	await shot("resource-error");
	await fill({ env: "[]" });
	await ready("/admin/resources");
	await check(
		`document.body.textContent.includes('浏览器验证技能')`,
		"资源保存后返回列表",
	);
	await shot("resources");
	await evaluate(
		`Array.from(document.querySelectorAll('tbody tr')).find(r=>r.textContent.includes('browser-skill')).querySelector('form[action$="toggle"] button').click()`,
	);
	await wait(
		`Array.from(document.querySelectorAll('tbody tr')).find(r=>r.textContent.includes('browser-skill'))?.textContent.includes('未上架')`,
	);
	await evaluate(
		`Array.from(document.querySelectorAll('tbody tr')).find(r=>r.textContent.includes('browser-skill')).querySelector('form[action$="delete"] button').click()`,
	);
	await wait(`document.querySelector('#action-confirmation').open`);
	await evaluate(
		`document.querySelector('#action-confirmation button[value=cancel]').click()`,
	);
	await check(
		`document.body.textContent.includes('浏览器验证技能')`,
		"取消删除保留资源",
	);
	await evaluate(
		`Array.from(document.querySelectorAll('tbody tr')).find(r=>r.textContent.includes('browser-skill')).querySelector('form[action$="delete"] button').click()`,
	);
	await wait(`document.querySelector('#action-confirmation').open`);
	await evaluate(
		`document.querySelector('#action-confirmation button[value=confirm]').click()`,
	);
	await wait(`!document.body.textContent.includes('browser-skill')`);
	console.log("PASS 资源上下架与确认删除");
	await go("/admin/users/" + local.id);
	await evaluate(
		`Array.from(document.querySelectorAll('details')).find(d=>d.textContent.includes('删除未关联')).open=true;document.querySelector('input[name=confirm]').checked=true;document.querySelector('form[action$="/delete"]').requestSubmit()`,
	);
	await ready("/admin");
	await check(
		`!document.body.textContent.includes('local@preview.local')`,
		"删除账号返回列表而不是失效档案",
	);
	await send("Emulation.setDeviceMetricsOverride", {
		width: 390,
		height: 844,
		deviceScaleFactor: 1,
		mobile: true,
	});
	for (const [path, name] of [
		["/admin", "accounts-mobile"],
		["/admin/users/new", "create-mobile"],
		["/admin/resources/new", "resource-mobile"],
	]) {
		await go(path!);
		await check(
			`document.documentElement.scrollWidth<=innerWidth`,
			`${name} 无页面横向溢出`,
		);
		await shot(name!);
	}
	await send("Emulation.setDeviceMetricsOverride", {
		width: 1440,
		height: 1000,
		deviceScaleFactor: 1,
		mobile: false,
	});
	await go("/admin/users/" + model.id + "/gateway");
	db.db
		.query("UPDATE sessions SET expires_at=? WHERE user_id=?")
		.run(Date.now() + db.WEB_SESSION_TTL_MS - 16 * 60 * 1000, admin.id);
	await evaluate(
		`document.querySelector('[name=ownership_confirmed]').checked=true`,
	);
	await fill({ newapi_user_id: "41", token: "sk-preview-user-key" });
	await wait(
		`document.querySelector('.form-feedback a')?.textContent==='重新登录'`,
	);
	await evaluate(`document.querySelector('.form-feedback a').click()`);
	await ready("/login");
	await fill(
		{ email: admin.email, password: "preview-pass-123" },
		'form[action="/login"]',
	);
	await ready("/admin/users/" + model.id + "/gateway");
	console.log("PASS 过期管理操作提示重新登录并返回绑定页");
	if (errors.length)
		throw new Error("Browser runtime errors: " + errors.join("\n"));
	console.log("PASS 浏览器无未捕获异常");
	console.log("Screenshots:", output);
} finally {
	try {
		await send("Browser.close");
	} catch {}
	ws?.close();
	browser.kill();
	server.stop(true);
	upstream.stop(true);
	db.db.close();
}
