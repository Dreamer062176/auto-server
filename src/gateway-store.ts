import { db, findUserById, nowIso } from "./db";
import { config } from "./config";
import { seal } from "./vault";

db.run(`CREATE TABLE IF NOT EXISTS gateway_bindings(
 user_id TEXT PRIMARY KEY REFERENCES users(id), remote_id INTEGER UNIQUE,
 username TEXT UNIQUE, key_cipher TEXT, version INTEGER NOT NULL DEFAULT 0,
 confirmed_by TEXT, confirmed_at TEXT, observed_status INTEGER, observed_at TEXT,
 state TEXT NOT NULL DEFAULT 'unprovisioned', migration_note TEXT,
 desired_status TEXT NOT NULL DEFAULT 'active', token_id INTEGER,
 token_name TEXT
);
CREATE TABLE IF NOT EXISTS gateway_operations(
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), actor_id TEXT NOT NULL,
 kind TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
 error_code TEXT, next_attempt_at INTEGER NOT NULL DEFAULT 0, lease_until INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 UNIQUE(user_id,kind)
);
CREATE TABLE IF NOT EXISTS audit_events(
 id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id TEXT NOT NULL, target_id TEXT NOT NULL,
 action TEXT NOT NULL, result TEXT NOT NULL, operation_id TEXT, created_at TEXT NOT NULL
);`);
const bindingColumns = db
	.query("PRAGMA table_info(gateway_bindings)")
	.all() as { name: string }[];
if (!bindingColumns.some((c) => c.name === "desired_status"))
	db.run(
		"ALTER TABLE gateway_bindings ADD COLUMN desired_status TEXT NOT NULL DEFAULT 'active'",
	);
// SQLite rejects ADD COLUMN with a UNIQUE constraint, so the wallet columns
// stay plain on both fresh and upgraded databases and gain uniqueness from
// indexes instead. A unique index still allows many NULL rows, which matches
// users whose key has not been provisioned yet.
if (!bindingColumns.some((c) => c.name === "token_id"))
	db.run("ALTER TABLE gateway_bindings ADD COLUMN token_id INTEGER");
if (!bindingColumns.some((c) => c.name === "token_name"))
	db.run("ALTER TABLE gateway_bindings ADD COLUMN token_name TEXT");
db.run(
	"CREATE UNIQUE INDEX IF NOT EXISTS gateway_bindings_token_id ON gateway_bindings(token_id)",
);
db.run(
	"CREATE UNIQUE INDEX IF NOT EXISTS gateway_bindings_token_name ON gateway_bindings(token_name)",
);

export interface Binding {
	user_id: string;
	remote_id: number | null;
	username: string | null;
	key_cipher: string | null;
	version: number;
	confirmed_by: string | null;
	confirmed_at: string | null;
	observed_status: number | null;
	observed_at: string | null;
	state: string;
	migration_note: string | null;
	desired_status: string;
	token_id: number | null;
	token_name: string | null;
}
export interface Operation {
	id: string;
	user_id: string;
	actor_id: string;
	kind: "provision" | "disable" | "enable";
	state: string;
	attempts: number;
	error_code: string | null;
	next_attempt_at: number;
	lease_until: number;
	created_at: string;
	updated_at: string;
}
export function bindingFor(userId: string): Binding {
	let row = db
		.query("SELECT * FROM gateway_bindings WHERE user_id=?")
		.get(userId) as Binding | null;
	if (row) return row;
	const user = findUserById(userId);
	if (!user) throw new Error("Unknown local user");
	const legacy = !!(
		user.newapi_token ||
		user.newapi_user_id ||
		user.newapi_base
	);
	const crossBase =
		user.newapi_base &&
		![config.gatewayBase, config.clientBase].includes(
			user.newapi_base.replace(/\/+$/, ""),
		);
	db.query(
		`INSERT OR IGNORE INTO gateway_bindings(user_id,key_cipher,state,migration_note) VALUES(?,?,?,?)`,
	).run(
		userId,
		user.newapi_token ? seal(user.newapi_token, userId) : null,
		legacy ? "migration_required" : "unprovisioned",
		legacy
			? crossBase
				? "different_gateway"
				: "confirm_user_mapping_and_key_ownership"
			: null,
	);
	return db
		.query("SELECT * FROM gateway_bindings WHERE user_id=?")
		.get(userId) as Binding;
}
export function updateBinding(
	userId: string,
	changes: Partial<Omit<Binding, "user_id">>,
) {
	const allowed = [
		"remote_id",
		"username",
		"key_cipher",
		"version",
		"confirmed_by",
		"confirmed_at",
		"observed_status",
		"observed_at",
		"state",
		"migration_note",
		"desired_status",
		"token_id",
		"token_name",
	];
	const entries = Object.entries(changes).filter(
		([k, v]) => allowed.includes(k) && v !== undefined,
	);
	if (entries.length)
		db.query(
			`UPDATE gateway_bindings SET ${entries.map(([k]) => `${k}=?`).join(",")} WHERE user_id=?`,
		).run(...entries.map(([, v]) => v as string | number | null), userId);
	return bindingFor(userId);
}
export function audit(
	actor: string,
	target: string,
	action: string,
	result: string,
	operation?: string,
) {
	db.query(
		"INSERT INTO audit_events(actor_id,target_id,action,result,operation_id,created_at) VALUES(?,?,?,?,?,?)",
	).run(actor, target, action, result, operation ?? null, nowIso());
}
export function operationFor(
	userId: string,
	kind: Operation["kind"],
	actorId: string,
): Operation {
	db.query(
		"INSERT OR IGNORE INTO gateway_operations(id,user_id,actor_id,kind,created_at,updated_at) VALUES(?,?,?,?,?,?)",
	).run(crypto.randomUUID(), userId, actorId, kind, nowIso(), nowIso());
	return db
		.query("SELECT * FROM gateway_operations WHERE user_id=? AND kind=?")
		.get(userId, kind) as Operation;
}
export function getOperation(id: string) {
	return db
		.query("SELECT * FROM gateway_operations WHERE id=?")
		.get(id) as Operation | null;
}
export function operationsFor(userId: string) {
	return db
		.query(
			"SELECT * FROM gateway_operations WHERE user_id=? ORDER BY created_at DESC",
		)
		.all(userId) as Operation[];
}
export function finishOperation(
	id: string,
	state: string,
	error: string | null = null,
) {
	const op = getOperation(id)!;
	const delay = Math.min(300000, 1000 * 2 ** Math.min(op.attempts, 8));
	db.query(
		"UPDATE gateway_operations SET state=?,error_code=?,lease_until=0,next_attempt_at=?,updated_at=? WHERE id=?",
	).run(state, error, Date.now() + delay, nowIso(), id);
}
