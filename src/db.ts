import { Database } from "bun:sqlite";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";

export function hashToken(raw: string): string {
	return `sha256:${createHash("sha256").update(raw).digest("hex")}`;
}

function pkceS256Matches(verifier: string, challenge: string): boolean {
	if (verifier.length < 43 || verifier.length > 128) return false;
	const computed = createHash("sha256").update(verifier).digest("base64url");
	const a = Buffer.from(computed);
	const b = Buffer.from(challenge);
	return a.length === b.length && timingSafeEqual(a, b);
}

const DB_PATH = process.env.DB_PATH ?? "auth.db";

export const db = new Database(DB_PATH, { create: true });

db.run("PRAGMA journal_mode = WAL;");
db.run("PRAGMA synchronous = NORMAL;");
db.run("PRAGMA busy_timeout = 5000;");
db.run("PRAGMA foreign_keys = ON;");

db.run(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_codes (
  code TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  replaced_by TEXT,
  expires_at INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS resources (
  type TEXT NOT NULL,             -- 'mcp' | 'skill' | 'plugin'
  id TEXT NOT NULL,               -- catalog entry id (unique per type)
  name TEXT NOT NULL,
  description TEXT,
  args TEXT NOT NULL,             -- JSON string[]: install args handed to the client
  env TEXT,                       -- JSON {name,required,description,url}[]
  notes TEXT,
  version TEXT,
  file_path TEXT,                 -- stored filename under RESOURCES_DIR (optional)
  file_name TEXT,                 -- original uploaded name (optional)
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (type, id)
);

CREATE INDEX IF NOT EXISTS idx_refresh_session ON refresh_tokens (user_id, session_id);
CREATE INDEX IF NOT EXISTS idx_auth_codes_expiry ON auth_codes (expires_at);
`);

// --- lightweight migrations for databases created before admin support ---
for (const stmt of [
	`ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'`,
	`ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active'`,
	`ALTER TABLE users ADD COLUMN last_login_at TEXT`,
	// Legacy manual binding columns. Kept during migration; runtime uses gateway_bindings.
	`ALTER TABLE users ADD COLUMN newapi_token TEXT`,
	`ALTER TABLE users ADD COLUMN newapi_base TEXT`,
	`ALTER TABLE users ADD COLUMN newapi_user_id TEXT`,
	`ALTER TABLE users ADD COLUMN newapi_access_token TEXT`,
	`ALTER TABLE users ADD COLUMN gateway_bound_at TEXT`,
]) {
	const column = stmt.match(/ADD COLUMN (\w+)/)![1];
	const columns = db.query("PRAGMA table_info(users)").all() as {
		name: string;
	}[];
	if (!columns.some((c) => c.name === column)) db.run(stmt);
}
for (const stmt of [
	`ALTER TABLE auth_codes ADD COLUMN code_challenge TEXT`,
	`ALTER TABLE auth_codes ADD COLUMN code_challenge_method TEXT`,
]) {
	const column = stmt.match(/ADD COLUMN (\w+)/)![1];
	const columns = db.query("PRAGMA table_info(auth_codes)").all() as {
		name: string;
	}[];
	if (!columns.some((c) => c.name === column)) db.run(stmt);
}

db.run(`CREATE TABLE IF NOT EXISTS oauth_sessions (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 expires_at INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS oauth_user ON oauth_sessions(user_id);
INSERT OR IGNORE INTO oauth_sessions(id,user_id,expires_at)
 SELECT session_id,user_id,MAX(expires_at) FROM refresh_tokens
 WHERE revoked=0 AND expires_at > ${Date.now()} GROUP BY session_id,user_id;`);

export interface UserRow {
	id: string;
	email: string;
	password_hash: string;
	name: string;
	created_at: string;
	updated_at: string;
	role: string; // 'user' | 'admin'
	status: string; // 'active' | 'disabled'
	last_login_at: string | null;
	// new-api gateway binding, set manually by an admin:
	newapi_token: string | null; // legacy value; encrypted into gateway_bindings on first use
	newapi_base: string | null; // per-user gateway base override (optional)
	newapi_user_id: string | null; // matching new-api user id (optional bookkeeping)
	newapi_access_token: string | null; // legacy per-user PAT; never used by current server
	gateway_bound_at: string | null;
}

export interface AuthCodeRow {
	code: string;
	user_id: string;
	redirect_uri: string;
	expires_at: number;
	used: number;
	code_challenge?: string | null;
	code_challenge_method?: string | null;
}

export interface RefreshTokenRow {
	token: string;
	user_id: string;
	session_id: string;
	replaced_by: string | null;
	expires_at: number;
	revoked: number;
}

export interface SessionRow {
	id: string;
	user_id: string;
	expires_at: number;
}

const CODE_TTL_MS = 60_000;
export const REFRESH_TTL_MS =
	Number(process.env.REFRESH_TTL_DAYS ?? 30) * 24 * 3600 * 1000;
export const WEB_SESSION_TTL_MS = 7 * 24 * 3600 * 1000;

export function nowIso(): string {
	return new Date().toISOString();
}

// ---------- users ----------

export function createUser(
	email: string,
	passwordHash: string,
	name: string,
): UserRow {
	const id = randomUUID();
	const ts = nowIso();
	db.prepare(
		`INSERT INTO users (id, email, password_hash, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
	).run(
		id,
		email.trim().toLowerCase(),
		passwordHash,
		name.trim() || email.split("@")[0],
		ts,
		ts,
	);
	return {
		id,
		email: email.trim().toLowerCase(),
		password_hash: passwordHash,
		name: name.trim() || email.split("@")[0],
		created_at: ts,
		updated_at: ts,
		role: "user",
		status: "active",
		last_login_at: null,
		newapi_token: null,
		newapi_base: null,
		newapi_user_id: null,
		newapi_access_token: null,
		gateway_bound_at: null,
	};
}

export function findUserByEmail(email: string): UserRow | null {
	return (
		(db
			.prepare(`SELECT * FROM users WHERE email = ?`)
			.get(email.trim().toLowerCase()) as UserRow | null) ?? null
	);
}

export function findUserById(id: string): UserRow | null {
	return (
		(db
			.prepare(`SELECT * FROM users WHERE id = ?`)
			.get(id) as UserRow | null) ?? null
	);
}

export function updateUserPassword(id: string, passwordHash: string): void {
	db.prepare(
		`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`,
	).run(passwordHash, nowIso(), id);
	revokeAllUserTokens(id); // password change kills all live credentials
}

export function setUserStatus(id: string, status: "active" | "disabled"): void {
	db.prepare(`UPDATE users SET status = ?, updated_at = ? WHERE id = ?`).run(
		status,
		nowIso(),
		id,
	);
	if (status === "disabled") revokeAllUserTokens(id);
}

export function setUserRole(id: string, role: "user" | "admin"): void {
	db.prepare(`UPDATE users SET role = ?, updated_at = ? WHERE id = ?`).run(
		role,
		nowIso(),
		id,
	);
}

export function updateLastLogin(id: string): void {
	db.prepare(`UPDATE users SET last_login_at = ? WHERE id = ?`).run(
		nowIso(),
		id,
	);
}

/** Admin binds a pre-created new-api api key (+ dashboard access token, optional base/user id) to a user. */
export function setGatewayBinding(
	id: string,
	binding: {
		token: string | null;
		accessToken?: string | null;
		base?: string | null;
		newapiUserId?: string | null;
	},
): void {
	db.prepare(
		`UPDATE users SET newapi_token = ?, newapi_access_token = ?, newapi_base = ?, newapi_user_id = ?, gateway_bound_at = ?, updated_at = ? WHERE id = ?`,
	).run(
		binding.token,
		binding.accessToken ?? null,
		binding.base ?? null,
		binding.newapiUserId ?? null,
		binding.token ? nowIso() : null,
		nowIso(),
		id,
	);
}

/** Hard delete user + every credential row they own. Prefer disabling instead. */
export function deleteUser(id: string): void {
	revokeAllUserTokens(id);
	db.prepare("DELETE FROM refresh_tokens WHERE user_id=?").run(id);
	db.prepare(`DELETE FROM users WHERE id = ?`).run(id);
}

export function revokeAllUserTokens(userId: string): void {
	db.query("UPDATE oauth_sessions SET revoked=1 WHERE user_id=?").run(userId);
	db.prepare(`UPDATE refresh_tokens SET revoked = 1 WHERE user_id = ?`).run(
		userId,
	);
	db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(userId);
	db.prepare(`DELETE FROM auth_codes WHERE user_id = ?`).run(userId);
}

export interface AdminUserListRow extends UserRow {
	active_sessions: number;
}

export function listUsers(query = ""): AdminUserListRow[] {
	const like = `%${query.trim()}%`;
	return db
		.prepare(
			`SELECT u.*,
     (SELECT COUNT(*) FROM refresh_tokens rt
      WHERE rt.user_id = u.id AND rt.revoked = 0 AND rt.expires_at > ?) AS active_sessions
   FROM users u
   WHERE (? = '%%' OR u.email LIKE ? OR u.name LIKE ? OR u.id LIKE ?)
   ORDER BY u.created_at DESC LIMIT 500`,
		)
		.all(Date.now(), like, like, like, like) as AdminUserListRow[];
}

export function countAdmins(): number {
	const row = db
		.prepare(
			`SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active'`,
		)
		.get() as { n: number };
	return row.n;
}
export function disableUserAndRevokeSessions(id: string): void {
	db.transaction(() => {
		db.query("UPDATE users SET status='disabled',updated_at=? WHERE id=?").run(
			nowIso(),
			id,
		);
		db.query("UPDATE oauth_sessions SET revoked=1 WHERE user_id=?").run(id);
		db.query("UPDATE refresh_tokens SET revoked=1 WHERE user_id=?").run(id);
		db.query("DELETE FROM sessions WHERE user_id=?").run(id);
		db.query("DELETE FROM auth_codes WHERE user_id=?").run(id);
	})();
}

// ---------- auth codes (one-time, 60s TTL, bound to redirect_uri & optional PKCE) ----------

export function createAuthCode(
	userId: string,
	redirectUri: string,
	pkce?: { challenge: string; method: "S256" },
): string {
	const code = randomToken(24);
	db.prepare(
		`INSERT INTO auth_codes (code, user_id, redirect_uri, expires_at, code_challenge, code_challenge_method) VALUES (?, ?, ?, ?, ?, ?)`,
	).run(
		code,
		userId,
		redirectUri,
		Date.now() + CODE_TTL_MS,
		pkce?.challenge ?? null,
		pkce?.method ?? null,
	);
	return code;
}

/** Returns the code row only when valid+unused+matching redirect_uri+PKCE; marks it used atomically. */
export function consumeAuthCode(
	code: string,
	redirectUri: string | undefined,
	codeVerifier?: string,
): AuthCodeRow | null {
	const row = db
		.prepare(`SELECT * FROM auth_codes WHERE code = ? AND used = 0`)
		.get(code) as AuthCodeRow | null;
	if (!row) return null;
	if (row.expires_at <= Date.now()) return null;
	if (row.redirect_uri !== redirectUri) return null;
	if (row.code_challenge) {
		if (
			row.code_challenge_method !== "S256" ||
			typeof codeVerifier !== "string" ||
			!pkceS256Matches(codeVerifier, row.code_challenge)
		) {
			return null;
		}
	}
	const result = db
		.prepare(
			`UPDATE auth_codes SET used = 1 WHERE code = ? AND used=0 AND expires_at>?`,
		)
		.run(code, Date.now());
	if (result.changes !== 1) return null;
	return row;
}

// ---------- refresh tokens (rotating, hashed at rest, with reuse detection) ----------

export function createRefreshToken(userId: string, sessionId: string): string {
	const token = randomToken(32);
	db.prepare(
		`INSERT INTO refresh_tokens (token, user_id, session_id, expires_at) VALUES (?, ?, ?, ?)`,
	).run(hashToken(token), userId, sessionId, Date.now() + REFRESH_TTL_MS);
	return token;
}

export function findRefreshToken(token: string): RefreshTokenRow | null {
	const hashed = hashToken(token);
	return (
		(db
			.prepare(`SELECT * FROM refresh_tokens WHERE token = ?`)
			.get(hashed) as RefreshTokenRow | null) ??
		(db
			.prepare(`SELECT * FROM refresh_tokens WHERE token = ?`)
			.get(token) as RefreshTokenRow | null) ??
		null
	);
}

export function rotateRefreshToken(oldToken: string, newToken: string): void {
	const oldHashed = hashToken(oldToken);
	const newHashed = hashToken(newToken);
	const res = db
		.prepare(
			`UPDATE refresh_tokens SET revoked = 1, replaced_by = ? WHERE token = ?`,
		)
		.run(newHashed, oldHashed);
	if (res.changes === 0) {
		db.prepare(
			`UPDATE refresh_tokens SET revoked = 1, replaced_by = ? WHERE token = ?`,
		).run(newHashed, oldToken);
	}
}

/** Reuse of a revoked token is a theft signal: kill the whole session chain. */
export function revokeSessionRefreshTokens(
	userId: string,
	sessionId: string,
): void {
	db.query("UPDATE oauth_sessions SET revoked=1 WHERE id=? AND user_id=?").run(
		sessionId,
		userId,
	);
	db.prepare(
		`UPDATE refresh_tokens SET revoked = 1 WHERE user_id = ? AND session_id = ?`,
	).run(userId, sessionId);
}

// ---------- web cookie sessions (hashed at rest) ----------

export function createWebSession(userId: string): string {
	const id = randomToken(24);
	db.prepare(
		`INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)`,
	).run(hashToken(id), userId, Date.now() + WEB_SESSION_TTL_MS);
	return id;
}

export function findWebSession(id: string): SessionRow | null {
	const hashed = hashToken(id);
	const row =
		(db
			.prepare(`SELECT * FROM sessions WHERE id = ?`)
			.get(hashed) as SessionRow | null) ??
		(db
			.prepare(`SELECT * FROM sessions WHERE id = ?`)
			.get(id) as SessionRow | null);
	if (!row) return null;
	if (row.expires_at < Date.now()) {
		db.prepare(`DELETE FROM sessions WHERE id = ?`).run(row.id);
		return null;
	}
	return row;
}

export function deleteWebSession(id: string): void {
	db.prepare(`DELETE FROM sessions WHERE id = ? OR id = ?`).run(
		hashToken(id),
		id,
	);
}

// ---------- resources (skills / mcp / plugin catalog) ----------

export type ResourcePrimitive = "mcp" | "skill" | "plugin";

export interface ResourceRow {
	type: string;
	id: string;
	name: string;
	description: string | null;
	args: string; // JSON string[]
	env: string | null; // JSON {name,required,description,url}[]
	notes: string | null;
	version: string | null;
	file_path: string | null;
	file_name: string | null;
	enabled: number;
	created_at: string;
	updated_at: string;
}

export interface ResourceInput {
	type: ResourcePrimitive;
	id: string;
	name: string;
	description?: string;
	args: string[];
	env?: {
		name: string;
		required?: boolean;
		description?: string;
		url?: string;
	}[];
	notes?: string;
	version?: string;
	filePath?: string | null;
	fileName?: string | null;
	enabled?: boolean;
}

export function listResources(includeDisabled = true): ResourceRow[] {
	return db
		.prepare(
			`SELECT * FROM resources ${includeDisabled ? "" : "WHERE enabled = 1"}
       ORDER BY type ASC, id ASC`,
		)
		.all() as ResourceRow[];
}

export function findResource(type: string, id: string): ResourceRow | null {
	return (
		(db
			.prepare(`SELECT * FROM resources WHERE type = ? AND id = ?`)
			.get(type, id) as ResourceRow | null) ?? null
	);
}

export function upsertResource(input: ResourceInput): void {
	const ts = nowIso();
	const existing = findResource(input.type, input.id);
	const args = JSON.stringify(input.args ?? []);
	const env = input.env && input.env.length ? JSON.stringify(input.env) : null;
	if (existing) {
		db.prepare(
			`UPDATE resources SET name=?, description=?, args=?, env=?, notes=?, version=?,
         file_path=COALESCE(?, file_path), file_name=COALESCE(?, file_name), enabled=?, updated_at=?
         WHERE type=? AND id=?`,
		).run(
			input.name,
			input.description ?? null,
			args,
			env,
			input.notes ?? null,
			input.version ?? null,
			input.filePath ?? null,
			input.fileName ?? null,
			input.enabled === false ? 0 : 1,
			ts,
			input.type,
			input.id,
		);
		return;
	}
	db.prepare(
		`INSERT INTO resources
     (type, id, name, description, args, env, notes, version, file_path, file_name, enabled, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
	).run(
		input.type,
		input.id,
		input.name,
		input.description ?? null,
		args,
		env,
		input.notes ?? null,
		input.version ?? null,
		input.filePath ?? null,
		input.fileName ?? null,
		input.enabled === false ? 0 : 1,
		ts,
		ts,
	);
}

export function deleteResource(type: string, id: string): ResourceRow | null {
	const row = findResource(type, id);
	db.prepare(`DELETE FROM resources WHERE type = ? AND id = ?`).run(type, id);
	return row;
}

export function setResourceEnabled(
	type: string,
	id: string,
	enabled: boolean,
): void {
	db.prepare(
		`UPDATE resources SET enabled = ?, updated_at = ? WHERE type = ? AND id = ?`,
	).run(enabled ? 1 : 0, nowIso(), type, id);
}

/** Housekeeping: drop expired codes/sessions; call periodically or on boot. */
export function purgeExpired(): void {
	const now = Date.now();
	db.prepare(`DELETE FROM auth_codes WHERE expires_at < ?`).run(now);
	db.prepare(`DELETE FROM sessions WHERE expires_at < ?`).run(now);
	db.prepare(`DELETE FROM refresh_tokens WHERE expires_at < ?`).run(now);
	db.query("DELETE FROM oauth_sessions WHERE expires_at < ?").run(now);
}

export function createOAuthSession(id: string, userId: string): void {
	db.query(
		"INSERT INTO oauth_sessions(id,user_id,expires_at) VALUES(?,?,?)",
	).run(id, userId, Date.now() + REFRESH_TTL_MS);
}
export function activeOAuthSession(id: string, userId: string): boolean {
	return !!db
		.query(
			"SELECT id FROM oauth_sessions WHERE id=? AND user_id=? AND revoked=0 AND expires_at>?",
		)
		.get(id, userId, Date.now());
}

purgeExpired();

function randomToken(bytes: number): string {
	const arr = new Uint8Array(bytes);
	crypto.getRandomValues(arr);
	return Buffer.from(arr).toString("hex");
}
