import { Hono } from "hono";
import { authenticateAccess } from "../security";
import { personalModels } from "../gateway";

export const models = new Hono();
// Anonymous compatibility feed never uses an administrator or global model key.
models.get("/api/v1/ai/cline/recommended-models", async (c) => {
	c.header("cache-control", "no-store");
	const identity = await authenticateAccess(c.req.header("authorization"));
	return c.json({
		free: identity ? await personalModels(identity.user.id) : [],
	});
});
