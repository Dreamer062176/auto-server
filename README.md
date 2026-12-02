# cline-auth-server

为 auto-cline（Cline 桌面端 fork）提供**自建登录/账户服务**的轻量服务器。
它实现了 Cline 客户端 `sdk/packages/core/src/auth/cline.ts` 中标准 OAuth
authorization-code 流程所需的精确契约，客户端只需两处小改动即可对接
（见文末「客户端接入」）。

技术栈：**Bun + Hono + bun:sqlite + jose**，单进程即可运行，无外部服务依赖。

## 快速开始

```powershell
cd f:\AI-AGENT\auth-server
bun install
copy .env.example .env    # 然后务必替换 APP_SECRET
bun run start             # 默认监听 http://0.0.0.0:8787
```

验证服务与契约（另开一个终端，服务保持运行）：

```powershell
bun run smoke             # 跑 scripts/smoke.ts 全链路契约测试
```

打开浏览器访问 `http://localhost:8787/register` 即可注册账户、`/login` 登录。

## 实现的端点

| 端点 | 方法 | 说明 |
|---|---|---|
| `/api/v1/auth/authorize` | GET | 校验 loopback `redirect_uri`（127.0.0.1:48801-48811/auth），未登录跳登录页，已登录 302 回跳带一次性 `code`（60s TTL、一次性、绑定 redirect_uri） |
| `/api/v1/auth/token` | POST | `{grant_type,code,client_type,redirect_uri}` → token pair |
| `/api/v1/auth/refresh` | POST | `{refreshToken,grantType}`（camelCase）→ 轮换 pair；旧 token 重放会吊销整条会话链 |
| `/api/v1/users/me` | GET | 返回 `ClineAccountUser` 结构；容忍 `Bearer [workos:]<jwt>` |
| `/api/v1/users/me/plan` 等 | GET | 余额/用量/订阅占位接口，返回空数据防止客户端 UI 报错 |
| `/login` `/register` `/logout` | GET/POST | 自托管登录页（邮箱密码，argon2id via `Bun.password`） |
| `/admin` | GET | 后台账号管理：发放/停用/启用/改密/角色/删除/在线会话数 |
| `/admin/users/*` | POST | 账号管理动作（表单或 `?format=json`） |
| `/admin/resources` | GET | 资源管理：Skills / MCP / 插件的上传、上下架、编辑、删除 |
| `/admin/resources/save\|toggle\|delete` | POST | 资源增改动作（支持 multipart 文件上传） |
| `/marketplace/catalog.json` | GET | **面向客户端的目录门面**，输出 Cline 客户端 `marketplace.ts` 期望的 `{ entries:[...] }` |
| `/marketplace/files/:type/:id` | GET | 托管的资源文件下载（`Content-Disposition: attachment`） |

响应统一为客户端要求的 envelope：

```json
{ "success": true, "data": { "accessToken": "<JWT含exp>", "refreshToken": "...",
  "tokenType": "Bearer", "expiresAt": "<ISO8601>", "userInfo": { "clineUserId": "...", ... } } }
```

## 关键设计约束（勿改）

1. **状态码纪律**：瞬断/内部错误必须回 5xx —— 客户端 `getValidClineCredentials`
   收到 5xx 会保留凭据重试；收到 401/`invalid_grant` 会**直接登出用户**。
2. `expiresAt` 必须是 `Date.parse` 可解析的 ISO 字符串；accessToken 必须是含
   `exp` 的 JWT（客户端两处硬校验）。
3. `redirect_uri` 白名单只放行 `http://127.0.0.1:48801-48811/auth`——这是客户端
   `startLocalOAuthServer` 的固定监听范围，也是防开放重定向的核心防线。
4. 客户端不发 PKCE `code_challenge`，所以 code 用「60s TTL + 一次性 + redirect_uri
   绑定」补偿，不要再延长 TTL。

## 后台管理（账号发放 / 状态 / 停用）

- 用浏览器打开 `http://<服务器>:8787/admin`，需以**管理员**身份登录。
- 首个管理员由 `.env` 的 `ADMIN_EMAIL` / `ADMIN_PASSWORD` 在启动时自动引导
  （仅当库中无任何管理员时生效）；之后可在页面上互相提升/降级。
- 能力：发放账号（建号）、启用/停用（停用即吊销其全部 refresh token 与会话，
  客户端下次刷新即被登出）、重置密码（同样吊销全部凭据）、设角色、删除。
- 所有管理动作带 `?format=json` 即返回 JSON，便于脚本批量发放账号。
- 安全边界：系统始终保留 ≥1 名管理员；不能停用/删除/降级自己。

## 资源分发（Skills / MCP / 插件）

客户端 `apps/examples/desktop-app/sidecar/marketplace.ts` 会从一个目录 URL 拉取
可安装清单，其契约是：

```jsonc
// CLINE_MARKETPLACE_CATALOG_URL 指向的 JSON
{ "entries": [
  { "id": "my-skill", "type": "skill", "name": "我的技能",
    "install": { "args": ["owner/repo@my-skill"], "env": [ /* 可选 */ ], "notes": "可选" } }
]}
```

本服务器的 `/marketplace/catalog.json` 就是按这个形状输出，`type` 取
`skill | mcp | plugin`，客户端安装时的行为分别是：

- **skill**：本机跑 `npx skills add <args...> -g -a cline`，args 是 skills CLI 的源
  （GitHub `owner/repo@skill` 或 git URL）。
- **plugin**：`git clone <args[0]>`，**只支持一行**源地址。
- **mcp**：首行为服务名，后续为 `--transport` / 命令或 URL（stdio / http / sse）。

> ⚠️ 关键认知：客户端的安装是 **git / npx 驱动**的，不是「下载一个文件解压」。
> 所以后台里真正生效的是每条资源的 **`args`**（指向一个 git 源）。文件上传
> (`RESOURCES_DIR`) 只是**额外托管**能力——用于存放脚本、说明或技能压缩包，通过
> `/marketplace/files/:type/:id` 供人或工具二次获取，不参与客户端自动安装。

管理入口：`/admin` 页顶栏「资源管理」→ 新增/编辑/上下架/删除；「上架」的资源
才会出现在 `catalog.json`。

## 部署（生产）

- 前置 Caddy/Nginx 做 HTTPS 终结，`.env` 中 `BASE_URL=https://auth.你的域名`（决定
  Cookie 的 `Secure` 标记）。
- 多实例部署时把 `DB_PATH` 换成外部存储或改用 RS256（`src/tokens.ts` 换
  `importKey` 为 JWK 非对称密钥），当前单实例 SQLite 版先满足内部使用。
- 定期清理：进程启动时会自动 `purgeExpired()`；长驻建议加 cron 重跑或忽略
  （表很小）。

## 客户端接入（auto-cline 侧，两处小改动）

1. **`sdk/packages/shared/src/runtime/cline-environment.ts`**：无需改码——直接给
   sidecar/桌面进程设置环境变量 `CLINE_API_BASE_URL=http://<服务器地址>:8787`
   （`applyConfigOverrides` 已支持）。
2. **`sdk/packages/core/src/auth/provider-auth-registry.ts`** 第 ~226 行：
   `useWorkOSDeviceAuth: true` 改为 `false`（否则登录会去敲 Cline 的 WorkOS 租户）。
3. `workos:` token 前缀可暂不处理——本服务器的 `normalizeBearerToken` 已兼容。
4. **资源目录**：给桌面端/sidecar 设置
   `CLINE_MARKETPLACE_CATALOG_URL=http://<服务器>:8787/marketplace/catalog.json`，
   客户端市场页即改从你的服务器拉取 Skills / MCP / 插件（默认指向 Cline 官方）。

## 目录结构

```
src/
  index.ts        Hono 装配、x-request-id、统一 5xx 错误出口、管理员引导
  db.ts           SQLite 建表 + 数据访问（users/auth_codes/refresh_tokens/sessions/resources）
  tokens.ts       JWT 签发/验签（jose HS256）、workos: 前缀兼容
  envelope.ts     客户端 {success,data} envelope + 状态码纪律注释
  html.ts         登录/注册页 + 管理端公共模板/样式
  routes/
    pages.ts      /login /register /logout + 限流
    auth.ts       /api/v1/auth/authorize|token|refresh
    account.ts    /api/v1/users/me + 账户占位接口
    admin.ts      /admin 账号管理 + /admin/resources 资源管理（含文件上传）
    resources.ts  /marketplace/catalog.json + /marketplace/files 下载门面
scripts/
  smoke.ts            全链路 OAuth 契约冒烟测试（23 项断言）
  verify-resources.ts 资源分发端到端验证（登录/上传/catalog/下载/上下架/删除）
```
