export function esc(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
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
td { white-space:normal; overflow-wrap:anywhere; }
code { overflow-wrap:anywhere; }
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
.topbar { display:flex; flex-wrap:wrap; gap:12px; justify-content:space-between; align-items:center; margin-bottom:20px; }
.create { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:20px; }
.create input { width:auto; flex:1; min-width:140px; }
.cred-label { font-size:12px; color:#9aa3b2; margin:14px 0 6px; }
.cred-row { display:flex; align-items:stretch; gap:8px; margin-bottom:10px; }
.cred-code { flex:1; padding:9px 11px; border-radius:6px; background:#0f1115; border:1px solid #2a2f3a;
  font-family:ui-monospace,SFMono-Regular,Consolas,monospace; font-size:13px; color:#e6e6e6; user-select:all; }
`;

const ADMIN_STYLE = `
:root {
  color-scheme: light;
  --paper: #f2f0e9;
  --surface: #fffefa;
  --ink: #252b28;
  --muted: #747d75;
  --line: #dedfd5;
  --rail: #27342f;
  --rail-muted: #a8b6ac;
  --accent: #bd6547;
  --good: #476f53;
  --warning: #a96b32;
  --bad: #a44f48;
  --mono: ui-monospace, SFMono-Regular, Consolas, monospace;
}
*, *::before, *::after { box-sizing: border-box; }
body.admin-body {
  display: block;
  min-height: 100vh;
  margin: 0;
  background: var(--paper);
  color: var(--ink);
  font-family: Inter, "Segoe UI", "Microsoft YaHei", sans-serif;
  font-size: 14px;
  line-height: 1.5;
}
.admin-frame { display: grid; grid-template-columns: 236px minmax(0, 1fr); min-height: 100vh; }
.admin-rail {
  position: sticky;
  top: 0;
  align-self: start;
  display: flex;
  flex-direction: column;
  gap: 30px;
  min-height: 100vh;
  padding: 27px 18px;
  background: var(--rail);
  color: #f4f3eb;
}
.admin-brand { display: flex; align-items: center; gap: 12px; padding: 0 8px 22px; border-bottom: 1px solid #435049; }
.brand-mark {
  display: grid;
  width: 38px;
  height: 38px;
  place-items: center;
  background: var(--accent);
  color: #fff;
  font-family: Georgia, serif;
  font-size: 18px;
  font-weight: 700;
}
.brand-name { font-family: Georgia, "Songti SC", serif; font-size: 18px; letter-spacing: .02em; }
.brand-caption { color: var(--rail-muted); font-size: 11px; letter-spacing: .11em; text-transform: uppercase; }
.admin-nav { display: grid; gap: 6px; }
.admin-nav a {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 11px 12px;
  color: var(--rail-muted);
  text-decoration: none;
  transition: background .14s, color .14s;
}
.admin-nav a:hover, .admin-nav a.active { background: #3b4942; color: #fffefa; text-decoration: none; }
.nav-marker { width: 7px; height: 7px; background: currentColor; transform: rotate(45deg); }
.rail-bottom {
  margin-top: auto;
  padding: 14px 9px;
  border-top: 1px solid #435049;
  color: var(--rail-muted);
  font-size: 12px;
}
.rail-bottom strong { display: block; margin-bottom: 3px; color: #f4f3eb; font-weight: 500; overflow-wrap: anywhere; }

.admin-main { min-width: 0; padding: 38px clamp(24px, 4.2vw, 64px) 64px; }
.admin-content { width: min(1120px, 100%); margin: 0 auto; }
.admin-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 20px;
  margin: 0 0 29px;
  padding-bottom: 20px;
  border-bottom: 1px solid var(--line);
}
.admin-eyebrow { margin: 0 0 5px; color: var(--muted); font-size: 11px; font-weight: 500; letter-spacing: .16em; text-transform: uppercase; }
.admin-header h1 { margin: 0; font-family: Georgia, "Songti SC", serif; font-size: 34px; font-weight: 500; letter-spacing: -.025em; line-height: 1.1; }
.admin-subtitle { margin: 8px 0 0; color: var(--muted); font-size: 13px; }

h2 { margin: 0 0 13px; font-family: Georgia, "Songti SC", serif; font-size: 21px; font-weight: 500; }
p { line-height: 1.6; }
code { overflow-wrap: anywhere; }
a { color: var(--good); text-decoration: none; }
a:hover { text-decoration: underline; }
.sub, .admin-muted { color: var(--muted); font-size: 12px; }

.admin-section { margin: 25px 0; }
.admin-panel { background: var(--surface); border: 1px solid var(--line); }
.panel-heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 14px;
  padding: 18px 20px;
  border-bottom: 1px solid var(--line);
}
.panel-heading h2 { margin: 0; }
.panel-body { padding: 20px; }

.admin-notice, .admin-alert {
  margin: 0 0 20px;
  padding: 12px 15px;
  border-left: 3px solid var(--good);
  background: #e9efe7;
  color: #344e39;
}
.admin-alert { border-color: var(--warning); background: #f6eee2; color: #704b26; }
.admin-alert.error { border-color: var(--bad); background: #f6eae7; color: #733a34; }

.btn, button.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  width: auto;
  flex-shrink: 0;
  white-space: nowrap;
  min-height: 38px;
  margin: 0;
  padding: 8px 13px;
  border: 1px solid #cfd3c7;
  border-radius: 2px;
  background: transparent;
  color: var(--ink);
  font: 500 13px/1.2 Inter, "Segoe UI", "Microsoft YaHei", sans-serif;
  text-decoration: none;
  cursor: pointer;
  transition: background .14s, border-color .14s, color .14s;
}
.btn:hover, button.btn:hover { background: #eceee7; text-decoration: none; }
.btn-primary, button.btn-primary { border-color: var(--rail); background: var(--rail); color: #fff; }
.btn-primary:hover, button.btn-primary:hover { background: #3b4942; }
.btn-danger { border-color: #d9b5ab; color: #93493d; }
.btn-danger:hover { background: #f7ebe7; }
.btn-quiet { border-color: transparent; color: var(--muted); }
.btn-group { display: flex; flex-wrap: wrap; gap: 8px; }
button:disabled { opacity: .45; cursor: not-allowed; }

form { margin: 0; }
.form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 18px; }
label { display: block; margin: 14px 0 6px; color: #59645b; font-size: 12px; font-weight: 500; }
label.check-label { display: flex; align-items: flex-start; gap: 9px; color: var(--ink); font-weight: 400; }
input:not([type=checkbox]):not([type=radio]), select, textarea {
  display: block;
  width: 100%;
  min-height: 42px;
  padding: 9px 11px;
  border: 1px solid #cfd2c8;
  border-radius: 2px;
  background: #fffefa;
  color: var(--ink);
  font: inherit;
}
input[readonly], input:disabled, select:disabled, textarea:disabled {
  background: #f4f3ed;
  color: var(--muted);
  border-color: var(--line);
  cursor: not-allowed;
}
input[type=checkbox] { width: 16px; height: 16px; margin: 1px 0 0; accent-color: var(--rail); }
textarea { min-height: 118px; font-family: var(--mono); font-size: 12px; }
input:focus, select:focus, textarea:focus { outline: 2px solid #718576; outline-offset: 1px; }
.form-help { margin: 6px 0 0; color: var(--muted); font-size: 12px; }
.form-actions { display: flex; flex-wrap: wrap; gap: 9px; margin-top: 20px; }
.form-feedback { margin-bottom: 16px; }

details {
  background: var(--surface);
  border: 1px solid var(--line);
  padding: 14px 18px;
}
details summary {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  font-weight: 500;
  color: var(--ink);
  list-style: none;
  user-select: none;
}
details summary::-webkit-details-marker { display: none; }
details summary::before {
  content: "▸";
  color: var(--muted);
  font-size: 12px;
  transition: transform .14s;
}
details[open] summary::before { transform: rotate(90deg); }
details[open] summary { padding-bottom: 12px; margin-bottom: 12px; border-bottom: 1px solid var(--line); }
details > .panel-body { padding: 4px 0 0; }

table { width: 100%; border-collapse: collapse; font-size: 13px; }
th, td {
  padding: 12px 14px;
  text-align: left;
  vertical-align: middle;
  white-space: normal;
  overflow-wrap: anywhere;
  border-bottom: 1px solid var(--line);
}
th { color: var(--muted); font-size: 11px; font-weight: 500; letter-spacing: .05em; }
tbody tr:last-child td { border-bottom: 0; }
tbody tr:hover { background: #faf9f3; }
.table-scroll { width: 100%; overflow: auto; }

.badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border: 1px solid var(--line);
  border-radius: 2px;
  background: #f4f3ed;
  color: #59635b;
  font-size: 11px;
  white-space: nowrap;
}
.badge::before { width: 6px; height: 6px; background: currentColor; content: ""; }
.badge-good { border-color: #bfd0be; background: #edf2e9; color: #416648; }
.badge-warn { border-color: #e0ccb1; background: #f8f0e4; color: #8c5d2c; }
.badge-bad { border-color: #dfc0b7; background: #f7ece8; color: #984b41; }

.overview-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin: 0 0 23px; }
.overview-item { padding: 16px 17px; background: var(--surface); border-top: 2px solid var(--rail); box-shadow: 0 1px 2px #2430280a; }
.overview-value { font-family: Georgia, serif; font-size: 28px; line-height: 1.1; }
.overview-label { margin-top: 7px; color: var(--muted); font-size: 12px; }

.toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.search-form { display: flex; flex: 1; min-width: min(300px, 100%); gap: 8px; }
.search-form input { max-width: 350px; }
.row-title { display: block; color: var(--ink); font-weight: 500; }
.row-meta { display: block; margin-top: 3px; color: var(--muted); font-size: 11px; }

.record-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0; }
.record { padding: 14px 17px; border-bottom: 1px solid var(--line); }
.record-label { color: var(--muted); font-size: 11px; }
.record-value { margin-top: 4px; overflow-wrap: anywhere; font-weight: 500; }

.step-list { display: grid; gap: 0; margin: 0; padding: 0; list-style: none; counter-reset: steps; }
.step-list li { position: relative; display: grid; grid-template-columns: 28px minmax(0, 1fr); gap: 12px; padding: 0 0 17px; counter-increment: steps; }
.step-list li::before {
  display: grid;
  width: 25px;
  height: 25px;
  place-items: center;
  border: 1px solid var(--line);
  background: #f7f6f0;
  color: var(--muted);
  content: counter(steps);
  font-family: Georgia, serif;
  font-size: 12px;
}
.step-title { font-weight: 500; }
.step-description { margin-top: 3px; color: var(--muted); font-size: 12px; }
.mono { font-family: var(--mono); font-size: 12px; }
.empty-state { padding: 34px 20px; text-align: center; color: var(--muted); }
.empty-state strong { display: block; margin-bottom: 5px; color: var(--ink); font-family: Georgia, serif; font-size: 19px; font-weight: 500; }
.audit-actor { max-width: 190px; color: var(--muted); font-size: 11px; overflow-wrap: anywhere; }
.inline-form { display: inline-flex; }
.admin-page-footer { margin-top: 25px; color: var(--muted); font-size: 11px; }

dialog {
  width: min(490px, calc(100vw - 32px));
  padding: 26px;
  border: 1px solid var(--line);
  background: var(--surface);
  color: var(--ink);
  box-shadow: 0 20px 100px #17221d44;
}
dialog::backdrop { background: #1a2a2455; }
dialog h2 { font-size: 23px; }
.credential-row { display: flex; align-items: stretch; gap: 8px; margin-bottom: 12px; }
.credential-value {
  display: block;
  flex: 1;
  padding: 10px 12px;
  background: var(--paper);
  border: 1px solid var(--line);
  font-family: var(--mono);
  font-size: 13px;
  overflow-wrap: anywhere;
  user-select: all;
}

@media (prefers-reduced-motion: reduce) {
  .admin-body * { scroll-behavior: auto !important; transition: none !important; }
}
`;

const ADMIN_NAV = [
	{ href: "/admin", key: "accounts", label: "账号" },
	{ href: "/admin/gateway", key: "operations", label: "网关任务" },
	{ href: "/admin/resources", key: "resources", label: "资源市场" },
];

const ADMIN_SCRIPT = String.raw`
const failureLabels={admin_login_required:'管理登录已失效，请重新登录。',delete_confirmation_mismatch:'请确认要删除的账号。',user_has_gateway_operations:'该账号存在网关操作记录，请停用账号并保留记录。',request_too_large:'附件超过上传限制，请使用小于 16 MB 的文件。',invalid_email:'请输入有效的登录邮箱。',weak_password:'密码长度需要为 8 至 1024 位。',email_exists:'这个邮箱已存在，请打开已有账号的档案。',invalid_remote_user_id:'请输入 new-api 中的普通用户 ID。',key_ownership_confirmation_required:'请输入个人模型密钥，并勾选归属确认。',model_key_invalid:'模型密钥不可用，请在 new-api 核对它是否有效。',gateway_user_already_linked:'这个 new-api 账号已关联其他用户，请核对用户 ID。',gateway_operation_in_progress:'该用户有操作正在执行，请稍后重试。',gateway_unavailable:'暂时无法连接 new-api，请检查网关地址与网络。',gateway_admin_denied:'系统令牌无相应权限，请检查 new-api 中的管理员角色和授权范围（自动建钥需 api_key:write、api_key:reveal、profile:read）。',gateway_token_not_linked:'该账号尚未自动建钥，请先在网关绑定页开通模型密钥。',gateway_token_mismatch:'网关密钥与本地记录不一致，请在 new-api 核对该密钥是否仍存在。',gateway_token_ambiguous:'网关中存在同名密钥，无法自动归属，请清理重名密钥后重试。',gateway_token_key_invalid:'无法读取密钥明文，请为管理员令牌补充 api_key:reveal 权限。',invalid_topup_amount:'请输入有效的充值金额（大于 0 的美元数值）。',admin_reauthentication_required:'管理登录已超过有效操作时间，请重新登录后再提交。',self_password_reset_disabled:'不能通过代改密操作修改自己的密码，请使用已验证的账户恢复流程。',disable_linked_user_instead:'该账号已有网关关联，请使用停用而不是删除。'};
function feedback(form,message,error){let box=form.querySelector('.form-feedback');if(!box){box=document.createElement('div');box.className='form-feedback';box.setAttribute('role','status');box.setAttribute('aria-live','polite');form.prepend(box);}box.className='form-feedback '+(error?'admin-alert error':'admin-notice');box.textContent=message;box.hidden=false;return box;}
function confirmAction(message){return new Promise(resolve=>{const dialog=document.getElementById('action-confirmation');dialog.querySelector('[data-confirm-message]').textContent=message;dialog.returnValue='cancel';dialog.addEventListener('close',()=>resolve(dialog.returnValue==='confirm'),{once:true});dialog.showModal();});}
document.addEventListener('submit',async event=>{
 const form=event.target;if(!(form instanceof HTMLFormElement)||!form.hasAttribute('data-admin-form'))return;
 event.preventDefault();if(form.getAttribute('aria-busy')==='true'||!form.reportValidity())return;
 if(form.dataset.confirm&&!await confirmAction(form.dataset.confirm))return;
 const button=event.submitter,original=button?.textContent;
 if(button){button.disabled=true;button.textContent='处理中…';}form.setAttribute('aria-busy','true');
 try{
  const url=new URL(form.action,location.href);url.searchParams.set('format','json');
  const response=await fetch(url,{method:'POST',body:new FormData(form),credentials:'same-origin',headers:{accept:'application/json'}});
  const payload=await response.json();
  if(!response.ok||payload.success===false){const code=payload.error||'server_error';const box=feedback(form,failureLabels[code]||payload.message||'操作未完成，请检查输入或稍后重试。',true);if(code==='admin_reauthentication_required'||code==='admin_login_required'){const link=document.createElement('a');link.href='/login?next='+encodeURIComponent(location.pathname);link.textContent='重新登录';link.className='btn';box.append(document.createTextNode(' '),link);}box.scrollIntoView({behavior:'smooth',block:'nearest'});return;}
  const data=payload.data||{},gateway=data.gateway||data;
  let destination=form.dataset.success||location.pathname;
  if(data.id&&url.pathname==='/admin/users/create')destination='/admin/users/'+encodeURIComponent(data.id);
  if(gateway.operation?.id)destination='/admin/gateway/operations/'+encodeURIComponent(gateway.operation.id);
  if(gateway.initialPassword){const dialog=document.getElementById('initial-credential');dialog.querySelector('[data-initial-password]').textContent=gateway.initialPassword;dialog.querySelector('[data-initial-username]').textContent=gateway.username||'请在账号档案中查看';dialog.addEventListener('close',()=>{dialog.querySelector('[data-initial-password]').textContent='';location.assign(destination);},{once:true});dialog.showModal();return;}
  const target=new URL(destination,location.href);target.searchParams.set('msg',data.message||'操作已完成');location.assign(target.pathname+target.search);
 }catch{feedback(form,'未能确认操作结果，请检查网络后重新打开账号档案，避免重复提交。',true);}
 finally{form.removeAttribute('aria-busy');if(button){button.disabled=false;button.textContent=original;}}
});
document.addEventListener('click',async event=>{
 const copyBtn=event.target.closest('[data-copy-target]');
 if(copyBtn){
  event.preventDefault();
  const target=document.querySelector(copyBtn.dataset.copyTarget);
  const text=target?.textContent?.trim()||'';
  if(!text)return;
  try{await navigator.clipboard.writeText(text);const prev=copyBtn.textContent;copyBtn.textContent='已复制';setTimeout(()=>{copyBtn.textContent=prev;},1500);}catch{}
  return;
 }
 const trigger=event.target.closest('[data-check-connection]');if(!trigger)return;
 event.preventDefault();const result=document.getElementById('connection-result');trigger.setAttribute('aria-busy','true');trigger.disabled=true;result.hidden=false;result.className='admin-notice';result.textContent='正在检查管理员读取权限与日志接口…';
 try{const response=await fetch('/admin/gateway/status',{credentials:'same-origin',headers:{accept:'application/json'}});const payload=await response.json();if(!response.ok||!payload.success)throw new Error(failureLabels[payload.error]||'连接检查未通过，请检查网关地址、管理员角色和权限范围。');result.textContent='连接正常 · 账号与日志读取检查通过 · '+(payload.data.writeChecksPassed?'管理写入权限正常（敏感操作仍需单独验证）':'管理写入权限不足：'+(failureLabels[payload.data.writeCheckCode]||payload.data.writeCheckCode||'未知原因'));}catch(error){result.className='admin-alert error';result.textContent=error.message||'连接检查失败，请稍后重试。';}finally{trigger.removeAttribute('aria-busy');trigger.disabled=false;}
});
`;

export function adminPage(
	title: string,
	active: string,
	content: string,
	adminEmail: string,
	subtitle = "",
): string {
	const nav = ADMIN_NAV.map(
		(item) =>
			`<a class="${active === item.key ? "active" : ""}" href="${item.href}" ${active === item.key ? 'aria-current="page"' : ""}><span class="nav-marker" aria-hidden="true"></span>${item.label}</a>`,
	).join("");
	return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><meta name="color-scheme" content="light"/><title>${esc(title)} · 账户控制台</title><style>${ADMIN_STYLE}</style></head><body class="admin-body"><div class="admin-frame"><aside class="admin-rail"><div class="admin-brand"><div class="brand-mark" aria-hidden="true">C</div><div><div class="brand-name">控制台</div><div class="brand-caption">ACCOUNT CONTROL</div></div></div><nav class="admin-nav" aria-label="管理导航">${nav}</nav><div class="rail-bottom"><strong>${esc(adminEmail)}</strong>管理员 · 所有变更均记录审计</div></aside><main class="admin-main"><div class="admin-content"><header class="admin-header"><div><p class="admin-eyebrow">Cline · 管理工作区</p><h1>${esc(title)}</h1>${subtitle ? `<p class="admin-subtitle">${esc(subtitle)}</p>` : ""}</div><a class="btn btn-quiet" href="/logout">退出登录</a></header>${content}<footer class="admin-page-footer">系统管理令牌仅保存在服务端 · 个人模型密钥加密存储</footer></div></main></div>
<dialog id="action-confirmation" aria-labelledby="confirm-title"><h2 id="confirm-title">确认操作</h2><p data-confirm-message></p><form method="dialog"><div class="form-actions"><button class="btn" value="cancel">取消</button><button class="btn btn-danger" value="confirm">确认继续</button></div></form></dialog>
<dialog id="initial-credential" aria-labelledby="initial-title"><h2 id="initial-title">请保存首次登录凭据</h2><p class="admin-muted">网关用户名</p><div class="credential-row"><code class="credential-value" data-initial-username></code><button class="btn" type="button" data-copy-target="[data-initial-username]">复制</button></div><p class="admin-muted">初始密码 · 本次展示后不再保留</p><div class="credential-row"><code class="credential-value" data-initial-password></code><button class="btn" type="button" data-copy-target="[data-initial-password]">复制</button></div><p>请将凭据交付用户，在 new-api 登录后更改密码并生成个人模型密钥。</p><form method="dialog"><div class="form-actions"><button class="btn btn-primary">我已保存，继续</button></div></form></dialog>
<script>${ADMIN_SCRIPT}</script></body></html>`;
}

export function layout(
	title: string,
	body: string,
	cardClass = "card",
): string {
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
	return layout(
		title,
		`<h1>${esc(title)}</h1><p class="sub">${esc(message)}</p>`,
	);
}
