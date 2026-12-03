# 单管理员令牌账户与模型网关服务

auth-server 为 auto-cline 提供 OAuth 登录、账户 API 和资源市场，并以**一个** new-api 管理员系统访问令牌管理网关用户与账单。用户模型请求仍由各自的模型 API Key 直接发送到 new-api；系统令牌永不下发客户端。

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

通过浏览器访问 `BASE_URL/register` 注册，或由管理员在 `/admin` 建立账号。注册和后台建号会自动为新用户创建 new-api 普通账号并记录任务；用户首次生成个人模型 API Key 仍需通过 new-api 支持的登录界面。服务不模拟用户密码登录。

## 管理后台

启动后访问 `/admin`，使用管理员账号登录。

- **账号**：搜索用户、创建账号、打开个人档案，管理应用密码、角色与启停状态。
- **网关绑定**：核对普通用户 ID，验证并保存个人模型密钥；解除绑定是独立操作，不会因为输入留空误删。
- **网关任务**：集中处理开通失败、待验证和安全重试，提供只读连接检查及审计记录。
- **资源市场**：独立创建/编辑表单，管理版本、安装参数、附件及上下架。

管理表单提供处理中状态、原位错误提示、删除确认和一次性网关凭据展示；管理登录过期后可重新登录并返回原页面。

Windows 安装 Edge 后，可运行 `bun run verify:admin-ui` 验证真实浏览器交互及桌面/移动端截图，使用临时数据库和本机网关替身，不读取生产 `.env`。可通过 `EDGE_PATH` 指定浏览器程序，通过 `UI_EVIDENCE_DIR` 指定截图目录；默认写入临时目录。

## 单令牌与权限

服务端仅配置 `NEWAPI_ADMIN_TOKEN`，至少需要 `user:read`、`user:write`、`log:read`。配置步骤：① 用 new-api 管理员账号登录其后台 → 个人设置 → 系统访问令牌 → 新建，勾选上述三个权限范围；② 填入 `.env`（容器部署还需在 compose 的 `environment` 中显式映射 `${NEWAPI_ADMIN_TOKEN}`）；③ 重启本服务；④ 在管理后台「网关任务」页点击「检查连接、读取与写入权限」验证。令牌通过环境变量提供，进程启动时读取一次；环境变量或受保护密钥文件是目前唯一部署入口，管理 UI 不显示也不写入系统令牌。

- `NEWAPI_BASE_URL`：服务端访问的 new-api。
- `NEWAPI_CLIENT_BASE_URL`：客户端可访问的模型网关地址。
- 正式环境须通过 HTTPS。仅 `localhost` 可在开发环境直连 HTTP；可用 `ALLOW_INSECURE_GATEWAY=1` 为本地网关开发显式放宽。`NODE_ENV=production` 会禁止该放宽并以非 HTTPS 网关启动失败，生产必须先改用 HTTPS 网关地址。
- `APP_SECRET` 和 `CREDENTIAL_ENCRYPTION_SECRET` 各使用至少 32 个随机字符。备份并保护加密密钥；丢失后无法解密已存模型密钥。
- `DB_PATH`、`RESOURCES_DIR` 建议使用部署时解析的持久化绝对路径。

## 已交付的账户与网关流程

- new-api 普通用户：使用稳定本地映射用户名调用现有创建 API；超时后按精确用户名查询恢复，不会再次建号。
- 个人模型 Key：管理员填写 new-api 用户 ID、个人 `sk-...` Key 并勾选归属确认。服务端验证 key 可用、拒绝一用户绑定到另一网关用户，并用 AES-256-GCM 按用户 ID 绑定加密。
- 自动下发绑定 Key：当前登录用户通过 `/api/v1/gateway/credentials` 只拿到自己的模型 Key；登录 JWT 只访问 auth-server API。
- 模型列表：用个人模型 Key 调 `/v1/models`，并按当前用户隔离。旧匿名推荐接口没有绑定个人身份，因此只返回空列表，不会把管理员或其他用户模型泄露给匿名请求。
- 余额及用量：同一管理员系统令牌读取映射网关用户和管理员用量日志。查询按唯一用户名、消费类型、分页和时间窗过滤，并再次检查每条日志用户 ID，不符的单行跳过。未绑定或上游异常时软降级（余额返 0、列表返空并带 `degraded` 标记），不阻断客户端账户页；远端用户状态与模型列表在 `GATEWAY_OBSERVE_TTL_MS`（默认 15 秒）窗口内缓存复用，降低网关压力。
- 账号状态：本地停用立即吊销该用户全部网页与 OAuth 会话。网关启停走现有管理接口；当 new-api 要求安全验证时，任务转入 `waiting_verification`，由管理员在 new-api 后台完成，再回读确认。
- 浏览器注册自动开户生成的随机初始密码只显示一次并在短时间后销毁。初始密码未送达时，须用 new-api 原有密码重置流程恢复。

### 旧账号迁移

已有 `users.newapi_*` 字段和每用户系统访问令牌会保留在数据库中，便于迁移和回滚，不再参加新运行逻辑。旧密钥按目标网关和身份映射迁移时先加密，跨网关或映射不明确的账号会进入 `migration_required`，需要显式确认。旧每用户系统令牌不再使用，迁移稳定后再通过受控维护过程清理。

### 路由

- 网关账户：`GET /api/v1/gateway/status`、`GET /api/v1/gateway/credentials`、`GET /api/v1/gateway/models`
- 余额：`GET /api/v1/users/:userId/balance`
- 分页用量：`GET /api/v1/users/:userId/usages?page=1&size=50&start_timestamp=...&end_timestamp=...&model_name=...`
- 登出并撤销当前应用会话：`POST /api/v1/auth/logout`
- 管理任务：`/admin` 网关页；连接检查为只读检查加一次无副作用的写权限探测（用不存在的用户 Id），探测通过也不表示网关敏感写操作无需额外验证。

付款记录、套餐购买、组织管理及反馈令牌仍未接入。

## 检查

```powershell
bun run typecheck
bun run test
bun run build
```

端到端控制层测试通过本机临时 SQLite 和内存中的 new-api 替身运行，不连接或修改业务数据库/生产网关。部署前还需用实际 new-api 版本验证其列表、日志过滤和管理 API 契约。
