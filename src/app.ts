import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { db } from "./db";
import { fail } from "./envelope";
import { account } from "./routes/account";
import { admin } from "./routes/admin";
import { auth } from "./routes/auth";
import { models } from "./routes/models";
import { pages } from "./routes/pages";
import { resources } from "./routes/resources";
import { originGuard } from "./security";
import { GatewayError } from "./newapi";

const IS_HTTPS = (process.env.BASE_URL ?? "").startsWith("https://");
const ACCESS_LOG_ENABLED =
	process.env.ACCESS_LOG !== "0" && process.env.NODE_ENV !== "test";

export const app = new Hono();
app.use("*", async (c, next) => {
	const requestId = crypto.randomUUID();
	const startedAt = Date.now();
	c.header("x-request-id", requestId);
	c.header("cache-control", "no-store");
	c.header("referrer-policy", "same-origin");
	c.header("x-content-type-options", "nosniff");
	c.header("x-frame-options", "DENY");
	if (IS_HTTPS) {
		c.header("strict-transport-security", "max-age=31536000; includeSubDomains");
	}
	await next();
	// Native Response envelopes don't inherit headers prepared on the Context.
	c.res.headers.set("cache-control", "no-store");
	c.res.headers.set("referrer-policy", "same-origin");
	c.res.headers.set("x-content-type-options", "nosniff");
	c.res.headers.set("x-frame-options", "DENY");
	if (IS_HTTPS) {
		c.res.headers.set(
			"strict-transport-security",
			"max-age=31536000; includeSubDomains",
		);
	}
	c.res.headers.set("x-request-id", c.res.headers.get("x-request-id") || requestId);
	if (ACCESS_LOG_ENABLED) {
		console.log(
			JSON.stringify({
				ts: new Date().toISOString(),
				event: "http.access",
				requestId,
				method: c.req.method,
				path: c.req.path,
				status: c.res.status,
				ms: Date.now() - startedAt,
			}),
		);
	}
});
app.use(
	"*",
	bodyLimit({
		maxSize: 16 * 1024 * 1024,
		onError: () => fail(413, "request_too_large"),
	}),
);
app.use("*", originGuard);
app.get("/healthz", (c) => {
	try {
		db.query("SELECT 1").get();
		return c.json({ status: "ok", db: "ok" });
	} catch {
		return c.json({ status: "degraded", db: "error" }, 503);
	}
});
app.route("/", pages);
app.route("/", auth);
app.route("/", account);
app.route("/", admin);
app.route("/", models);
app.route("/", resources);
app.notFound((c) =>
	fail(404, "not_found", `no route: ${c.req.method} ${c.req.path}`),
);
app.onError((error, c) => {
	if (error instanceof GatewayError) return fail(error.status, error.code);
	// Error objects can carry upstream credentials or SQL bind values.
	console.error(
		"[auth-server] request failed",
		c.req.method,
		c.req.path,
		error.name,
	);
	return fail(500, "server_error", "internal error, retry later");
});
