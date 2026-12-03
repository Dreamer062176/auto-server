# 单管理员令牌账户与模型网关服务

auth-server 为 auto-cline 提供 OAuth 登录、账户 API 和资源市场，并以**一个** new-api 管理员系统访问令牌按「管理员名下独立密钥钱包」计费：开通账号时自动新建一把归属管理员的 API Key，每把 key 拥有独立额度并可单独停用，不再为每个用户单独创建 new-api 账号。用户模型请求仍由各自的模型 API Key 直接发送到 new-api；系统令牌永不下发客户端。

## 本地运行

```powershell
Set-Location F:\AI-AGENT\auth-server
Copy-Item .env.example .env
# 填写随机 APP_SECRET、独立的 CREDENTIAL_ENCRYPTION_SECRET、NEWAPI_ADMIN_TOKEN 和 HTTPS 网关地址
bun run typecheck
bun run test
bun run build
bun run start
```

通过浏览器访问 `BASE_URL/register` 注册，或由管理员在 `/admin` 建立账号。注册和后台建号都会自动为新用户创建一把归属管理员的 API Key、取回明文并加密入库，直接达到就绪状态，记录任务失败可续跑——无需管理员手动粘贴 `sk-`，也不再下发 new-api 初始密码。服务不模拟用户密码登录。

## 管理后台

启动后访问 `/admin`，使用管理员账号登录。

- **账号**：搜索用户、创建账号、打开个人档案，管理应用密码、角色与启停状态。
- **网关绑定**：开通即自动建钥，就绪后管理员可在「额度管理」按美元充值；停用与恢复通过账号档案的启停开关完成。手动绑定历史 `sk-` 仅作为旧账号迁移兜底保留。
- **网关任务**：集中处理开通失败、待验证和安全重试，提供只读连接检查及审计记录。
- **资源市场**：独立创建/编辑表单，管理版本、安装参数、附件及上下架。

管理表单提供处理中状态、原位错误提示、删除确认和一次性网关凭据展示；管理登录过期后可重新登录并返回原页面。

Windows 安装 Edge 后，可运行 `bun run verify:admin-ui` 验证真实浏览器交互及桌面/移动端截图，使用临时数据库和本机网关替身，不读取生产 `.env`。可通过 `EDGE_PATH` 指定浏览器程序，通过 `UI_EVIDENCE_DIR` 指定截图目录；默认写入临时目录。

## 单令牌与权限

服务端仅配置 `NEWAPI_ADMIN_TOKEN`，需要 `user:read`、`user:write`、`log:read`、`api_key:read`、`api_key:write`、`api_key:reveal`、`profile:read`（后三项支撑自动建钥、读取密钥明文与查询管理员共享池余额）。配置步骤：① 用 new-api 管理员账号登录其后台 → 个人设置 → 系统访问令牌 → 新建，勾选上述权限范围（自动创建的 key 会挂在令牌归属的账号下，请确保该账号余额充足）；② 填入 `.env`（容器部署还需在 compose 的 `environment` 中显式映射 `${NEWAPI_ADMIN_TOKEN}`）；③ 重启本服务；④ 在管理后台「网关任务」页点击「检查连接、读取与写入权限」验证。令牌通过环境变量提供，进程启动时读取一次；环境变量或受保护密钥文件是目前唯一部署入口，管理 UI 不显示也不写入系统令牌。

- `NEWAPI_BASE_URL`：服务端访问的 new-api。
- `NEWAPI_CLIENT_BASE_URL`：客户端可访问的模型网关地址。
- 正式环境须通过 HTTPS。仅 `localhost` 可在开发环境直连 HTTP；可用 `ALLOW_INSECURE_GATEWAY=1` 为本地网关开发显式放宽。`NODE_ENV=production` 会禁止该放宽并以非 HTTPS 网关启动失败，生产必须先改用 HTTPS 网关地址。
- `APP_SECRET` 和 `CREDENTIAL_ENCRYPTION_SECRET` 各使用至少 32 个随机字符。备份并保护加密密钥；丢失后无法解密已存模型密钥。
- `DB_PATH`、`RESOURCES_DIR` 建议使用部署时解析的持久化绝对路径。

## 已交付的账户与网关流程

- 自动建钥钱包：开通任务调用 `POST /api/token/` 在管理员名下新建一把 key（new-api 的 AddToken 只能绑到令牌归属账号），随后按唯一名称 `ac_...` 回查取得 id、调 `POST /api/token/:id/key` 取回明文，用 AES-256-GCM 按用户 ID 加密入库并直接置为 `ready`。若建钥响应丢失，重试会按精确名称查询恢复，不会重复建钥；`NEWAPI_KEY_INITIAL_QUOTA` 大于 0 时会先给管理员共享池补充等额额度。
- 自动下发绑定 Key：当前登录用户通过 `/api/v1/gateway/credentials` 只拿到自己的模型 Key；登录 JWT 只访问 auth-server API。本地停用或远端 key 非启用态时凭据接口拒绝返回。就绪与未就绪两个分支都返回同一组绑定状态字段（`state`、`configured`、`migrationNote`、`version` 等），客户端可按同一形状解析。
- 模型列表：`GET /api/v1/gateway/models` 返回 `{ success, data: { models: [{id, name}] } }`（内层字段名为 `models`，不再是嵌套的 `data`）；底层用个人模型 Key 调 `/v1/models`，并按当前用户隔离。旧匿名推荐接口没有绑定个人身份，因此只返回空列表，不会把管理员或其他用户模型泄露给匿名请求。
- 余额及用量：余额直接读密钥的 `remain_quota`（管理员钱包为共享池，每 key 预算为独立额度，需保持池余额≥各 key 余额之和）。用量日志按 `token_name` 过滤并逐行回验 `token_name` 与 `token_id`，不符的单行跳过。未建钥或上游异常时软降级（余额返 0、列表返空并带 `degraded` 标记），不阻断客户端账户页；远端密钥状态与模型列表在 `GATEWAY_OBSERVE_TTL_MS`（默认 15 秒）窗口内缓存复用。
- 充值与停用：管理员在账号档案「额度管理」按美元充值，服务端换算为 quota 后先 `add_quota` 补充管理员共享池，再 `PUT /api/token/` 回写该 key 的 `remain_quota`（UpdateToken 全量覆盖，故回传读取到的完整现有字段、只改余额，不会清掉管理员在 new-api 侧另设的分组、模型或 IP 限制；耗尽的密钥需先充值、再单独启用，上游不允许余额为零时启用）。停用/启用走 `PUT /api/token/?status_only=1` 只改密钥状态，不触碰共享池。
- 账号状态：本地停用立即吊销该用户全部网页与 OAuth 会话，并异步停用对应密钥；当 new-api 要求安全验证时任务转入 `waiting_verification`，由管理员在 new-api 后台完成后回读确认。

### 旧账号迁移

已有 `users.newapi_*` 字段和每用户系统访问令牌会保留在数据库中，便于迁移和回滚，不再参加新运行逻辑。旧密钥按目标网关和身份映射迁移时先加密，跨网关或映射不明确的账号会进入 `migration_required`，需要显式确认。旧每用户系统令牌不再使用，迁移稳定后再通过受控维护过程清理。

### 路由

- 网关账户：`GET /api/v1/gateway/status`、`GET /api/v1/gateway/credentials`、`GET /api/v1/gateway/models`
- 余额：`GET /api/v1/users/:userId/balance`
- 分页用量：`GET /api/v1/users/:userId/usages?page=1&size=50&start_timestamp=...&end_timestamp=...&model_name=...`
- 登出并撤销当前应用会话：`POST /api/v1/auth/logout`
- 管理任务：`/admin` 网关页；连接检查为只读检查（用户/日志/密钥列表）加一次无副作用的写权限探测（用不存在的用户 Id），均不会建号、建钥或修改额度；探测通过也不表示网关敏感写操作无需额外验证。

付款记录、套餐购买、组织管理及反馈令牌仍未接入。

## 检查

```powershell
bun run typecheck
bun run test
bun run build
```

端到端控制层测试通过本机临时 SQLite 和内存中的 new-api 替身运行，不连接或修改业务数据库/生产网关。部署前还需用实际 new-api 版本验证其列表、日志过滤和管理 API 契约。
