import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { fail } from "./envelope";
import { account } from "./routes/account";
import { admin } from "./routes/admin";
import { auth } from "./routes/auth";
import { models } from "./routes/models";
import { pages } from "./routes/pages";
import { resources } from "./routes/resources";
import { originGuard } from "./security";
import { GatewayError } from "./newapi";

export const app = new Hono();
app.use("*", async (c, next) => {
	c.header("x-request-id", crypto.randomUUID());
	c.header("cache-control", "no-store");
	c.header("referrer-policy", "same-origin");
	c.header("x-content-type-options", "nosniff");
	c.header("x-frame-options", "DENY");
	await next();
	// Native Response envelopes don't inherit headers prepared on the Context.
	c.res.headers.set("cache-control", "no-store");
	c.res.headers.set("referrer-policy", "same-origin");
	c.res.headers.set("x-content-type-options", "nosniff");
	c.res.headers.set("x-frame-options", "DENY");
	c.res.headers.set(
		"x-request-id",
		c.res.headers.get("x-request-id") || crypto.randomUUID(),
	);
});
app.use(
	"*",
	bodyLimit({
		maxSize: 16 * 1024 * 1024,
		onError: () => fail(413, "request_too_large"),
	}),
);
app.use("*", originGuard);
app.get("/healthz", (c) => c.json({ status: "ok" }));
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
