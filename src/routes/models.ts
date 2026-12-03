import { Hono } from "hono";
import { authenticateAccess } from "../security";
import { personalModels } from "../gateway";
import { GatewayError } from "../newapi";

export const models = new Hono();
// Anonymous compatibility feed never uses an administrator or global model key.
models.get("/api/v1/ai/cline/recommended-models", async (c) => {
	c.header("cache-control", "no-store");
	const identity = await authenticateAccess(c.req.header("authorization"));
	if (!identity) return c.json({ free: [] });
	try {
		return c.json({ free: await personalModels(identity.user.id) });
	} catch (e) {
		// An unreachable gateway serves an empty catalog instead of an error.
		if (!(e instanceof GatewayError)) throw e;
		return c.json({ free: [] });
	}
});
