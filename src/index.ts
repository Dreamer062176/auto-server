import { Hono } from "hono";
import { fail } from "./envelope";
import { account } from "./routes/account";
import { admin } from "./routes/admin";
import { auth } from "./routes/auth";
import { models } from "./routes/models";
import { pages } from "./routes/pages";
import { resources } from "./routes/resources";
import { countAdmins, createUser, findUserByEmail, setUserRole } from "./db";

const app = new Hono();

// x-request-id on every response (the client collects it into error telemetry/logs)
app.use("*", async (c, next) => {
	c.header("x-request-id", crypto.randomUUID());
	await next();
});

app.get("/healthz", (c) => c.json({ status: "ok" }));

app.route("/", pages);
app.route("/", auth);
app.route("/", account);
app.route("/", admin);
app.route("/", models);
app.route("/", resources);

app.notFound((c) => fail(404, "not_found", `no route: ${c.req.method} ${c.req.path}`));

// Any uncaught error => 503-ish 5xx so the client keeps credentials & retries
app.onError((err, c) => {
	console.error("[auth-server] unhandled error:", err);
	return fail(500, "server_error", "internal error, retry later");
});

const port = Number(process.env.PORT ?? 8787);

// --- bootstrap the first admin account from ADMIN_EMAIL/ADMIN_PASSWORD ---
if (countAdmins() === 0) {
	const adminEmail = (process.env.ADMIN_EMAIL ?? "").trim().toLowerCase();
	const adminPassword = process.env.ADMIN_PASSWORD ?? "";
	if (adminEmail && adminPassword.length >= 8) {
		let u = findUserByEmail(adminEmail);
		if (!u) u = createUser(adminEmail, await Bun.password.hash(adminPassword), "Admin");
		if (u.role !== "admin") setUserRole(u.id, "admin");
		console.log(`[auth-server] bootstrapped admin account: ${adminEmail}`);
	} else {
		console.warn(
			"[auth-server] WARNING: no admin exists. Set ADMIN_EMAIL + ADMIN_PASSWORD (>=8 chars) and restart, or promote a user via SQL.",
		);
	}
}

console.log(`[auth-server] listening on http://0.0.0.0:${port}`);

export default {
	port,
	fetch: app.fetch,
};
