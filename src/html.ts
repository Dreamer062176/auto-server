export function esc(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

const SOLIS_LOGO_SVG = `<svg viewBox="0 0 512 512" fill="none" aria-hidden="true"><defs><linearGradient id="sl-tl" x1="256" y1="24" x2="198" y2="256" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#EEF2FF"/><stop offset="55%" stop-color="#A5B4FC"/><stop offset="100%" stop-color="#6366F1"/></linearGradient><linearGradient id="sl-tr" x1="256" y1="24" x2="314" y2="256" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#818CF8"/><stop offset="100%" stop-color="#4338CA"/></linearGradient><linearGradient id="sl-rt" x1="488" y1="256" x2="256" y2="198" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#C7D2FE"/><stop offset="60%" stop-color="#818CF8"/><stop offset="100%" stop-color="#4F46E5"/></linearGradient><linearGradient id="sl-rb" x1="488" y1="256" x2="256" y2="314" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#4F46E5"/><stop offset="100%" stop-color="#312E81"/></linearGradient><linearGradient id="sl-br" x1="256" y1="488" x2="314" y2="256" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#4338CA"/><stop offset="100%" stop-color="#1E1B4B"/></linearGradient><linearGradient id="sl-bl" x1="256" y1="488" x2="198" y2="256" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#818CF8"/><stop offset="100%" stop-color="#4338CA"/></linearGradient><linearGradient id="sl-lb" x1="24" y1="256" x2="256" y2="314" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#A5B4FC"/><stop offset="100%" stop-color="#4F46E5"/></linearGradient><linearGradient id="sl-lt" x1="24" y1="256" x2="256" y2="198" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#FFFFFF"/><stop offset="45%" stop-color="#C7D2FE"/><stop offset="100%" stop-color="#818CF8"/></linearGradient><radialGradient id="sl-core" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.95"/><stop offset="55%" stop-color="#E0E7FF" stop-opacity="0.45"/><stop offset="100%" stop-color="#818CF8" stop-opacity="0"/></radialGradient></defs><path d="M256 256 L198 198 Q240 166 256 24 Z" fill="url(#sl-tl)"/><path d="M256 256 L256 24 Q272 166 314 198 Z" fill="url(#sl-tr)"/><path d="M256 256 L314 198 Q346 240 488 256 Z" fill="url(#sl-rt)"/><path d="M256 256 L488 256 Q346 272 314 314 Z" fill="url(#sl-rb)"/><path d="M256 256 L314 314 Q272 346 256 488 Z" fill="url(#sl-br)"/><path d="M256 256 L256 488 Q240 346 198 314 Z" fill="url(#sl-bl)"/><path d="M256 256 L198 314 Q166 272 24 256 Z" fill="url(#sl-lb)"/><path d="M256 256 L24 256 Q166 240 198 198 Z" fill="url(#sl-lt)"/><path d="M256 24 Q272 166 314 198 Q346 240 488 256 Q346 272 314 314 Q272 346 256 488 Q240 346 198 314 Q166 272 24 256 Q166 240 198 198 Q240 166 256 24 Z" stroke="#4F46E5" stroke-opacity="0.22" stroke-width="2" stroke-linejoin="round"/><circle cx="256" cy="256" r="56" fill="url(#sl-core)"/></svg>`;

const FAVICON_DATA_URI =
	"data:image/svg+xml," +
	encodeURIComponent(
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path d="M256 24 Q272 166 314 198 Q346 240 488 256 Q346 272 314 314 Q272 346 256 488 Q240 346 198 314 Q166 272 24 256 Q166 240 198 198 Q240 166 256 24 Z" fill="#5B5BD6"/></svg>`,
	);

const STYLE = `
:root {
  color-scheme: light;
  --bg: #f8fafc;
  --surface: #ffffff;
  --ink: #0f172a;
  --muted: #64748b;
  --line: #e2e8f0;
  --primary: #5b5bd6;
  --primary-hover: #4f46e5;
  --ring: rgba(91, 91, 214, 0.22);
  --danger-bg: #fff1f2;
  --danger-line: #fecdd3;
  --danger-ink: #be123c;
  --good-bg: #ecfdf5;
  --good-line: #a7f3d0;
  --good-ink: #047857;
}
*, *::before, *::after { box-sizing: border-box; }
body {
  font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 100vh;
  margin: 0;
  padding: 24px 16px;
  background-color: var(--bg);
  background-image:
    radial-gradient(circle at 50% 0%, rgba(99, 102, 241, 0.08), transparent 55%),
    linear-gradient(to right, rgba(148, 163, 184, 0.08) 1px, transparent 1px),
    linear-gradient(to bottom, rgba(148, 163, 184, 0.08) 1px, transparent 1px);
  background-size: 100% 100%, 36px 36px, 36px 36px;
  color: var(--ink);
  -webkit-font-smoothing: antialiased;
}
.card {
  width: min(400px, 100%);
  padding: 36px 32px 32px;
  border-radius: 16px;
  background: var(--surface);
  border: 1px solid var(--line);
  box-shadow: 0 12px 32px -12px rgba(15, 23, 42, 0.08), 0 1px 3px rgba(15, 23, 42, 0.04);
}
.card.wide { width: min(1150px, 96vw); }
.auth-brand {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  margin-bottom: 22px;
  text-align: center;
}
.auth-logo { width: 48px; height: 48px; display: block; filter: drop-shadow(0 2px 6px rgba(79, 70, 229, 0.16)); }
.auth-logo svg { width: 100%; height: 100%; display: block; }
h1 { font-size: 21px; font-weight: 600; letter-spacing: -0.02em; margin: 0; color: var(--ink); }
p.sub { font-size: 13px; color: var(--muted); margin: 4px 0 0; line-height: 1.5; }
label { display: block; font-size: 13px; font-weight: 500; color: #334155; margin: 14px 0 6px; }
input {
  width: 100%;
  height: 40px;
  padding: 8px 12px;
  border-radius: 8px;
  border: 1px solid #cbd5e1;
  background: #ffffff;
  color: var(--ink);
  font: inherit;
  font-size: 14px;
  transition: border-color .15s, box-shadow .15s;
}
input:focus { outline: none; border-color: var(--primary); box-shadow: 0 0 0 3px var(--ring); }
button {
  width: 100%;
  height: 40px;
  margin-top: 20px;
  padding: 0 16px;
  border: none;
  border-radius: 8px;
  background: var(--primary);
  color: #fff;
  font: 500 14px/1 inherit;
  cursor: pointer;
  transition: background .15s, transform .05s;
}
button:hover { background: var(--primary-hover); }
button:active { transform: translateY(0.5px); }
.err {
  margin: 0 0 14px;
  padding: 10px 12px;
  border-radius: 8px;
  font-size: 13px;
  background: var(--danger-bg);
  border: 1px solid var(--danger-line);
  color: var(--danger-ink);
}
.msg {
  margin: 0 0 16px;
  padding: 10px 12px;
  border-radius: 8px;
  font-size: 13px;
  background: var(--good-bg);
  border: 1px solid var(--good-line);
  color: var(--good-ink);
}
.switch { margin-top: 18px; font-size: 13px; color: var(--muted); text-align: center; }
.hint { margin-top: 16px; font-size: 12px; color: #94a3b8; text-align: center; }
a { color: var(--primary); text-decoration: none; font-weight: 500; }
a:hover { text-decoration: underline; }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--line); }
td { white-space: normal; overflow-wrap: anywhere; }
code { overflow-wrap: anywhere; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; }
th { color: var(--muted); font-weight: 500; }
.btn {
  width: auto;
  height: auto;
  margin: 0;
  padding: 7px 12px;
  font-size: 13px;
  border-radius: 8px;
  background: #f1f5f9;
  color: var(--ink);
  border: 1px solid var(--line);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.btn:hover { background: #e2e8f0; text-decoration: none; }
.btn.primary { background: var(--primary); border-color: var(--primary); color: #fff; }
.btn.primary:hover { background: var(--primary-hover); }
.btn.danger { background: var(--danger-bg); border-color: var(--danger-line); color: var(--danger-ink); }
.cred-label { font-size: 12px; color: var(--muted); margin: 14px 0 6px; }
.cred-row { display: flex; align-items: stretch; gap: 8px; margin-bottom: 10px; }
.cred-code {
  flex: 1;
  padding: 9px 11px;
  border-radius: 8px;
  background: #f8fafc;
  border: 1px solid var(--line);
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 13px;
  color: var(--ink);
  user-select: all;
}
`;

const ADMIN_STYLE = `
:root {
  color-scheme: light;
  --paper: #f8fafc;
  --surface: #ffffff;
  --ink: #0f172a;
  --muted: #64748b;
  --line: #e2e8f0;
  --line-strong: #cbd5e1;
  --rail: #ffffff;
  --rail-muted: #64748b;
  --primary: #5b5bd6;
  --primary-hover: #4f46e5;
  --primary-soft: #eef2ff;
  --primary-ink: #4338ca;
  --ring: rgba(91, 91, 214, 0.22);
  --good: #059669;
  --warning: #d97706;
  --bad: #e11d48;
  --mono: ui-monospace, SFMono-Regular, Consolas, monospace;
}
*, *::before, *::after { box-sizing: border-box; }
body.admin-body {
  display: block;
  min-height: 100vh;
  margin: 0;
  background: var(--paper);
  color: var(--ink);
  font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  font-size: 14px;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
.admin-frame { display: grid; grid-template-columns: 244px minmax(0, 1fr); min-height: 100vh; }
.admin-rail {
  position: sticky;
  top: 0;
  align-self: start;
  display: flex;
  flex-direction: column;
  gap: 20px;
  min-height: 100vh;
  padding: 20px 14px;
  background: var(--rail);
  border-right: 1px solid var(--line);
  color: var(--ink);
}
.admin-brand {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 4px 10px 18px;
  border-bottom: 1px solid var(--line);
}
.brand-mark {
  display: grid;
  width: 32px;
  height: 32px;
  place-items: center;
  flex-shrink: 0;
}
.brand-mark svg { width: 32px; height: 32px; display: block; }
.brand-name { font-size: 16px; font-weight: 650; letter-spacing: -0.02em; color: var(--ink); line-height: 1.2; }
.brand-caption { color: var(--muted); font-size: 11px; letter-spacing: .06em; text-transform: uppercase; margin-top: 2px; }
.admin-nav { display: grid; gap: 4px; }
.admin-nav a {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  border-radius: 8px;
  color: #475569;
  font-size: 13.5px;
  font-weight: 500;
  text-decoration: none;
  transition: background .14s, color .14s;
}
.admin-nav a:hover { background: #f1f5f9; color: var(--ink); text-decoration: none; }
.admin-nav a.active { background: var(--primary-soft); color: var(--primary-ink); text-decoration: none; }
.nav-marker { width: 6px; height: 6px; border-radius: 9999px; background: currentColor; opacity: .55; }
.admin-nav a.active .nav-marker { opacity: 1; }
.rail-bottom {
  margin-top: auto;
  padding: 14px 10px 4px;
  border-top: 1px solid var(--line);
  color: var(--muted);
  font-size: 12px;
}
.rail-bottom strong { display: block; margin-bottom: 3px; color: var(--ink); font-weight: 500; overflow-wrap: anywhere; }

.admin-main { min-width: 0; padding: 32px clamp(20px, 4vw, 56px) 64px; }
.admin-content { width: min(1100px, 100%); margin: 0 auto; }
.admin-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 20px;
  margin: 0 0 24px;
  padding-bottom: 18px;
  border-bottom: 1px solid var(--line);
}
.admin-eyebrow { margin: 0 0 4px; color: var(--primary-ink); font-size: 11.5px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; }
.admin-header h1 { margin: 0; font-size: 26px; font-weight: 650; letter-spacing: -0.025em; line-height: 1.2; color: var(--ink); }
.admin-subtitle { margin: 6px 0 0; color: var(--muted); font-size: 13px; }

h2 { margin: 0 0 12px; font-size: 16px; font-weight: 600; letter-spacing: -0.01em; color: var(--ink); }
p { line-height: 1.6; }
code { overflow-wrap: anywhere; font-family: var(--mono); }
a { color: var(--primary); text-decoration: none; }
a:hover { text-decoration: underline; }
.sub, .admin-muted { color: var(--muted); font-size: 12.5px; }

.admin-section { margin: 20px 0; }
.admin-panel {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 12px;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
  overflow: hidden;
}
.panel-heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 14px;
  padding: 16px 20px;
  border-bottom: 1px solid var(--line);
  background: #ffffff;
}
.panel-heading h2 { margin: 0; }
.panel-body { padding: 20px; }

.admin-notice, .admin-alert {
  margin: 0 0 18px;
  padding: 11px 14px;
  border-radius: 10px;
  border: 1px solid #a7f3d0;
  background: #ecfdf5;
  color: #065f46;
  font-size: 13px;
}
.admin-alert { border-color: #fde68a; background: #fffbeb; color: #92400e; }
.admin-alert.error { border-color: #fecdd3; background: #fff1f2; color: #be123c; }

.btn, button.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: auto;
  flex-shrink: 0;
  white-space: nowrap;
  min-height: 36px;
  margin: 0;
  padding: 7px 14px;
  border: 1px solid var(--line-strong);
  border-radius: 8px;
  background: #ffffff;
  color: var(--ink);
  font: 500 13px/1.2 inherit;
  text-decoration: none;
  cursor: pointer;
  transition: background .14s, border-color .14s, color .14s, box-shadow .14s;
}
.btn:hover, button.btn:hover { background: #f8fafc; border-color: #94a3b8; text-decoration: none; }
.btn-primary, button.btn-primary { border-color: var(--primary); background: var(--primary); color: #fff; }
.btn-primary:hover, button.btn-primary:hover { background: var(--primary-hover); border-color: var(--primary-hover); }
.btn-danger { border-color: #fecdd3; background: #fff1f2; color: #be123c; }
.btn-danger:hover { background: #ffe4e6; border-color: #fda4af; }
.btn-quiet { border-color: transparent; background: transparent; color: var(--muted); }
.btn-quiet:hover { background: #f1f5f9; border-color: transparent; color: var(--ink); }
.btn-group { display: flex; flex-wrap: wrap; gap: 8px; }
button:disabled { opacity: .45; cursor: not-allowed; }

form { margin: 0; }
.form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 18px; }
label { display: block; margin: 14px 0 6px; color: #334155; font-size: 12.5px; font-weight: 500; }
label.check-label { display: flex; align-items: flex-start; gap: 9px; color: var(--ink); font-weight: 400; }
input:not([type=checkbox]):not([type=radio]), select, textarea {
  display: block;
  width: 100%;
  min-height: 40px;
  padding: 8px 12px;
  border: 1px solid var(--line-strong);
  border-radius: 8px;
  background: #ffffff;
  color: var(--ink);
  font: inherit;
  transition: border-color .14s, box-shadow .14s;
}
input[readonly], input:disabled, select:disabled, textarea:disabled {
  background: #f1f5f9;
  color: var(--muted);
  border-color: var(--line);
  cursor: not-allowed;
}
input[type=checkbox] { width: 16px; height: 16px; margin: 2px 0 0; accent-color: var(--primary); }
textarea { min-height: 112px; font-family: var(--mono); font-size: 12.5px; }
input:focus, select:focus, textarea:focus { outline: none; border-color: var(--primary); box-shadow: 0 0 0 3px var(--ring); }
.form-help { margin: 6px 0 0; color: var(--muted); font-size: 12px; }
.form-actions { display: flex; flex-wrap: wrap; gap: 9px; margin-top: 18px; }
.form-feedback { margin-bottom: 16px; }

details {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 12px;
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
  padding: 12px 16px;
  text-align: left;
  vertical-align: middle;
  white-space: normal;
  overflow-wrap: anywhere;
  border-bottom: 1px solid var(--line);
}
th { color: var(--muted); font-size: 11.5px; font-weight: 600; background: #f8fafc; }
tbody tr:last-child td { border-bottom: 0; }
tbody tr:hover { background: #f8fafc; }
.table-scroll { width: 100%; overflow: auto; }

.badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 9px;
  border: 1px solid var(--line);
  border-radius: 9999px;
  background: #f1f5f9;
  color: #475569;
  font-size: 11.5px;
  font-weight: 500;
  white-space: nowrap;
}
.badge::before { width: 6px; height: 6px; border-radius: 9999px; background: currentColor; content: ""; }
.badge-good { border-color: #a7f3d0; background: #ecfdf5; color: #047857; }
.badge-warn { border-color: #fde68a; background: #fffbeb; color: #b45309; }
.badge-bad { border-color: #fecdd3; background: #fff1f2; color: #be123c; }

.overview-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin: 0 0 22px; }
.overview-item {
  padding: 16px 18px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 12px;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
}
.overview-value { font-size: 26px; font-weight: 650; letter-spacing: -0.02em; line-height: 1.15; color: var(--ink); }
.overview-label { margin-top: 6px; color: var(--muted); font-size: 12.5px; }

.toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.search-form { display: flex; flex: 1; min-width: min(300px, 100%); gap: 8px; }
.search-form input { max-width: 350px; }
.row-title { display: block; color: var(--ink); font-weight: 500; }
.row-meta { display: block; margin-top: 2px; color: var(--muted); font-size: 12px; }

.record-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0; }
.record { padding: 14px 18px; border-bottom: 1px solid var(--line); }
.record-label { color: var(--muted); font-size: 12px; }
.record-value { margin-top: 4px; overflow-wrap: anywhere; font-weight: 500; color: var(--ink); }

.step-list { display: grid; gap: 0; margin: 0; padding: 0; list-style: none; counter-reset: steps; }
.step-list li { position: relative; display: grid; grid-template-columns: 28px minmax(0, 1fr); gap: 12px; padding: 0 0 16px; counter-increment: steps; }
.step-list li::before {
  display: grid;
  width: 24px;
  height: 24px;
  place-items: center;
  border-radius: 9999px;
  border: 1px solid #c7d2fe;
  background: var(--primary-soft);
  color: var(--primary-ink);
  content: counter(steps);
  font-size: 12px;
  font-weight: 600;
}
.step-title { font-weight: 500; color: var(--ink); }
.step-description { margin-top: 3px; color: var(--muted); font-size: 12.5px; }
.mono { font-family: var(--mono); font-size: 12.5px; }
.empty-state { padding: 36px 20px; text-align: center; color: var(--muted); }
.empty-state strong { display: block; margin-bottom: 6px; color: var(--ink); font-size: 16px; font-weight: 600; }
.audit-actor { max-width: 190px; color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
.inline-form { display: inline-flex; }
.admin-page-footer { margin-top: 28px; color: #94a3b8; font-size: 12px; }

dialog {
  width: min(480px, calc(100vw - 32px));
  padding: 24px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--surface);
  color: var(--ink);
  box-shadow: 0 24px 64px rgba(15, 23, 42, 0.18);
}
dialog::backdrop { background: rgba(15, 23, 42, 0.35); backdrop-filter: blur(2px); }
dialog h2 { font-size: 18px; }
.credential-row { display: flex; align-items: stretch; gap: 8px; margin-bottom: 12px; }
.credential-value {
  display: block;
  flex: 1;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--paper);
  border: 1px solid var(--line);
  font-family: var(--mono);
  font-size: 13px;
  overflow-wrap: anywhere;
  user-select: all;
}

@media (max-width: 820px) {
  .admin-frame { grid-template-columns: 1fr; }
  .admin-rail { position: static; min-height: auto; border-right: 0; border-bottom: 1px solid var(--line); }
  .overview-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .record-grid, .form-grid { grid-template-columns: 1fr; }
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
const failureLabels={admin_login_required:'管理登录已失效，请重新登录。',delete_confirmation_mismatch:'请确认要删除的账号。',user_has_gateway_operations:'该账号存在网关操作记录，请停用账号并保留记录。',request_too_large:'附件超过上传限制，请使用小于 16 MB 的文件。',invalid_email:'请输入有效的登录邮箱。',weak_password:'密码长度需要为 8 至 1024 位。',email_exists:'这个邮箱已存在，请打开已有账号的档案。',invalid_remote_user_id:'请输入 new-api 中的普通用户 ID。',key_ownership_confirmation_required:'请输入个人模型密钥，并勾选归属确认。',invalid_api_key:'请输入以 sk- 开头的有效 API Key。',invalid_token_id:'请输入有效的 new-api 密钥 ID（正整数）。',gateway_token_already_linked:'该 new-api 密钥 ID 已绑定给其他用户。',model_key_invalid:'模型密钥不可用，请在 new-api 核对它是否有效。',gateway_user_already_linked:'这个 new-api 账号已关联其他用户，请核对用户 ID。',gateway_operation_in_progress:'该用户有操作正在执行，请稍后重试。',gateway_unavailable:'暂时无法连接 new-api，请检查网关地址与网络。',gateway_admin_denied:'系统令牌无相应权限，请检查 new-api 中的管理员角色和授权范围（自动建钥需 api_key:write、api_key:reveal、profile:read）。',gateway_token_not_linked:'该账号尚未自动建钥，请先在网关绑定页开通模型密钥。',gateway_token_mismatch:'网关密钥与本地记录不一致，请在 new-api 核对该密钥是否仍存在。',gateway_token_ambiguous:'网关中存在同名密钥，无法自动归属，请清理重名密钥后重试。',gateway_token_key_invalid:'无法读取密钥明文，请为管理员令牌补充 api_key:reveal 权限。',invalid_topup_amount:'请输入有效的充值金额（大于 0 的美元数值）。',admin_reauthentication_required:'管理登录已超过有效操作时间，请重新登录后再提交。',self_password_reset_disabled:'不能通过代改密操作修改自己的密码，请使用已验证的账户恢复流程。',disable_linked_user_instead:'该账号已有网关关联，请使用停用而不是删除。'};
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
	return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><meta name="color-scheme" content="light"/><link rel="icon" type="image/svg+xml" href="${FAVICON_DATA_URI}"/><title>${esc(title)} · Solis 控制台</title><style>${ADMIN_STYLE}</style></head><body class="admin-body"><div class="admin-frame"><aside class="admin-rail"><div class="admin-brand"><div class="brand-mark">${SOLIS_LOGO_SVG}</div><div><div class="brand-name">Solis</div><div class="brand-caption">Account Console</div></div></div><nav class="admin-nav" aria-label="管理导航">${nav}</nav><div class="rail-bottom"><strong>${esc(adminEmail)}</strong>管理员 · 所有变更均记录审计</div></aside><main class="admin-main"><div class="admin-content"><header class="admin-header"><div><p class="admin-eyebrow">Solis · 管理工作区</p><h1>${esc(title)}</h1>${subtitle ? `<p class="admin-subtitle">${esc(subtitle)}</p>` : ""}</div><a class="btn btn-quiet" href="/logout">退出登录</a></header>${content}<footer class="admin-page-footer">Solis 控制面 · 系统管理令牌仅保存在服务端 · 个人模型密钥加密存储</footer></div></main></div>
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
<meta name="color-scheme" content="light"/>
<link rel="icon" type="image/svg+xml" href="${FAVICON_DATA_URI}"/>
<title>${esc(title)} · Solis</title><style>${STYLE}</style></head>
<body><div class="${cardClass}">${body}</div></body></html>`;
}

export function loginPage(opts: {
	next: string;
	error?: string;
	allowRegister: boolean;
}): string {
	return layout(
		"登录",
		`<div class="auth-brand">
  <span class="auth-logo">${SOLIS_LOGO_SVG}</span>
  <h1>登录 Solis</h1>
  <p class="sub">登录后将授权桌面客户端访问您的账户与模型服务</p>
</div>
${opts.error ? `<div class="err">${esc(opts.error)}</div>` : ""}
<form method="post" action="/login">
  <input type="hidden" name="next" value="${esc(opts.next)}"/>
  <label for="login-email">邮箱</label><input id="login-email" name="email" type="email" autocomplete="email" placeholder="name@company.com" required autofocus/>
  <label for="login-password">密码</label><input id="login-password" name="password" type="password" autocomplete="current-password" placeholder="请输入登录密码" required/>
  <button type="submit">登 录</button>
</form>
${
	opts.allowRegister
		? `<div class="switch">还没有账户？<a href="/register?next=${esc(encodeURIComponent(opts.next))}">立即注册</a></div>`
		: ""
}
<p class="hint">关闭此页面即可取消登录授权</p>`,
	);
}

export function registerPage(opts: { next: string; error?: string }): string {
	return layout(
		"注册",
		`<div class="auth-brand">
  <span class="auth-logo">${SOLIS_LOGO_SVG}</span>
  <h1>创建 Solis 账户</h1>
  <p class="sub">注册后将自动登录并授权桌面客户端</p>
</div>
${opts.error ? `<div class="err">${esc(opts.error)}</div>` : ""}
<form method="post" action="/register">
  <input type="hidden" name="next" value="${esc(opts.next)}"/>
  <label for="reg-name">昵称</label><input id="reg-name" name="name" type="text" autocomplete="name" required maxlength="64"/>
  <label for="reg-email">邮箱</label><input id="reg-email" name="email" type="email" autocomplete="email" required autofocus/>
  <label for="reg-password">密码（至少 8 位）</label><input id="reg-password" name="password" type="password" autocomplete="new-password" required minlength="8"/>
  <button type="submit">注 册</button>
</form>
<div class="switch">已有账户？<a href="/login?next=${esc(encodeURIComponent(opts.next))}">去登录</a></div>`,
	);
}

export function infoPage(title: string, message: string): string {
	return layout(
		title,
		`<div class="auth-brand">
  <span class="auth-logo">${SOLIS_LOGO_SVG}</span>
  <h1>${esc(title)}</h1>
  <p class="sub">${esc(message)}</p>
</div>`,
	);
}
