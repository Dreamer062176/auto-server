export function esc(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

const STYLE = `
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
body { font-family: system-ui, "Segoe UI", "Microsoft YaHei", sans-serif;
  display:flex; align-items:center; justify-content:center; min-height:100vh; margin:0;
  background:#0f1115; color:#e6e6e6; }
.card { width: 360px; padding: 32px; border-radius: 12px;
  background:#181b22; border:1px solid #2a2f3a; box-shadow:0 8px 30px rgba(0,0,0,.4); }
h1 { font-size:20px; margin:0 0 4px; }
p.sub { font-size:13px; color:#9aa3b2; margin:0 0 20px; }
label { display:block; font-size:13px; color:#9aa3b2; margin:12px 0 4px; }
input { width:100%; padding:10px 12px; border-radius:8px; border:1px solid #2a2f3a;
  background:#0f1115; color:#e6e6e6; font-size:14px; }
input:focus { outline:1px solid #4c8dff; }
button { width:100%; margin-top:20px; padding:10px; border:none; border-radius:8px;
  background:#4c8dff; color:#fff; font-size:14px; cursor:pointer; }
button:hover { background:#3d7bec; }
.err { margin-top:14px; padding:10px 12px; border-radius:8px; font-size:13px;
  background:#3a1d22; border:1px solid #6e2c34; color:#ff8a95; }
.switch { margin-top:16px; font-size:13px; color:#9aa3b2; text-align:center; }
a { color:#4c8dff; text-decoration:none; }
table { width:100%; border-collapse:collapse; font-size:12.5px; }
th,td { text-align:left; padding:7px 8px; border-bottom:1px solid #2a2f3a; white-space:nowrap; }
th { color:#9aa3b2; font-weight:500; }
.badge.on { color:#7ee2a8; } .badge.off { color:#ff8a95; }
form.inline { display:inline; }
.btn { width:auto; margin:0; padding:5px 10px; font-size:12px; border-radius:6px;
  background:#2a2f3a; color:#e6e6e6; border:none; cursor:pointer; display:inline-block; }
.btn:hover { background:#39404e; }
.btn.primary { background:#4c8dff; color:#fff; }
.btn.danger { background:#6e2c34; color:#ff8a95; }
.card.wide { width:min(1150px,96vw); }
.msg { margin:0 0 16px; padding:10px 12px; border-radius:8px; font-size:13px;
  background:#1d3324; border:1px solid #2c5e3a; color:#7ee2a8; }
.topbar { display:flex; justify-content:space-between; align-items:center; margin-bottom:20px; }
.create { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:20px; }
.create input { width:auto; flex:1; min-width:140px; }
`;

export function layout(title: string, body: string, cardClass = "card"): string {
	return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${esc(title)}</title><style>${STYLE}</style></head>
<body><div class="${cardClass}">${body}</div></body></html>`;
}

export function loginPage(opts: {
	next: string;
	error?: string;
	allowRegister: boolean;
}): string {
	return layout(
		"登录",
		`<h1>登录</h1>
<p class="sub">登录后将授权桌面客户端访问您的账户</p>
${opts.error ? `<div class="err">${esc(opts.error)}</div>` : ""}
<form method="post" action="/login">
  <input type="hidden" name="next" value="${esc(opts.next)}"/>
  <label>邮箱</label><input name="email" type="email" required autofocus/>
  <label>密码</label><input name="password" type="password" required/>
  <button type="submit">登 录</button>
</form>
${
	opts.allowRegister
		? `<div class="switch">还没有账户？<a href="/register?next=${esc(encodeURIComponent(opts.next))}">立即注册</a></div>`
		: ""
}
<p class="sub" style="margin-top:16px;text-align:center;">关闭此页面即可取消登录授权</p>`,
	);
}

export function registerPage(opts: { next: string; error?: string }): string {
	return layout(
		"注册",
		`<h1>创建账户</h1>
<p class="sub">注册后将自动登录并授权桌面客户端</p>
${opts.error ? `<div class="err">${esc(opts.error)}</div>` : ""}
<form method="post" action="/register">
  <input type="hidden" name="next" value="${esc(opts.next)}"/>
  <label>昵称</label><input name="name" type="text" required maxlength="64"/>
  <label>邮箱</label><input name="email" type="email" required autofocus/>
  <label>密码（至少 8 位）</label><input name="password" type="password" required minlength="8"/>
  <button type="submit">注 册</button>
</form>
<div class="switch">已有账户？<a href="/login?next=${esc(encodeURIComponent(opts.next))}">去登录</a></div>`,
	);
}

export function infoPage(title: string, message: string): string {
	return layout(title, `<h1>${esc(title)}</h1><p class="sub">${esc(message)}</p>`);
}
