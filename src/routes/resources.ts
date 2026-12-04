import { existsSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import {
	findResource,
	findUserById,
	findWebSession,
	listResources,
	type ResourceRow,
} from "../db";
import { fail } from "../envelope";
import { authenticateAccess } from "../security";

export const resources = new Hono();

const RESOURCES_DIR = process.env.RESOURCES_DIR ?? "resources-store";

async function requireMarketplaceAuth(c: any, next: any) {
	const identity = await authenticateAccess(c.req.header("authorization"));
	if (identity) return next();
	const sid = getCookie(c, "sid");
	const session = sid ? findWebSession(sid) : null;
	const webUser = session ? findUserById(session.user_id) : null;
	if (webUser && webUser.status === "active") return next();
	return fail(401, "unauthorized", "authentication required");
}

resources.use("/marketplace/*", requireMarketplaceAuth);

/**
 * Catalog shape consumed by apps/examples/desktop-app/sidecar/marketplace.ts:
 *   { entries: [{ id, type, name, install: { args, env?, notes? } }] }
 * The client points CLINE_MARKETPLACE_CATALOG_URL at this endpoint. Entries
 * with empty `install.args` are silently dropped by the client reader, so we
 * filter them out here too.
 */
function toCatalogEntry(r: ResourceRow) {
	let args: string[] = [];
	try {
		args = JSON.parse(r.args);
	} catch {
		args = [];
	}
	if (!Array.isArray(args) || args.length === 0) return null;
	let env: unknown;
	if (r.env) {
		try {
			const parsed = JSON.parse(r.env);
			if (Array.isArray(parsed) && parsed.length) env = parsed;
		} catch {
			/* ignore malformed env */
		}
	}
	return {
		id: r.id,
		type: r.type,
		name: r.name,
		...(r.description ? { description: r.description } : {}),
		...(r.version ? { version: r.version } : {}),
		install: {
			args,
			...(env ? { env } : {}),
			...(r.notes ? { notes: r.notes } : {}),
		},
	};
}

resources.get("/marketplace/catalog.json", (c) => {
	const entries = listResources(false)
		.map(toCatalogEntry)
		.filter((e): e is NonNullable<typeof e> => e !== null);
	return c.json({ entries }, 200, { "cache-control": "no-store" });
});

// Convenience alias so either URL form can be handed to the client.
resources.get("/marketplace/catalog", (c) =>
	c.redirect("/marketplace/catalog.json", 302),
);

/** Serve an uploaded resource file (skill/plugin archive) as a download. */
resources.get("/marketplace/files/:type/:id", (c) => {
	const r = findResource(c.req.param("type"), c.req.param("id"));
	if (!r || !r.enabled || !r.file_path)
		return fail(404, "not_found", "file not available");
	const root = resolve(RESOURCES_DIR);
	const abs = resolve(join(root, r.file_path));
	if (!abs.startsWith(`${root}${sep}`)) {
		return fail(403, "forbidden", "invalid resource path");
	}
	const file = Bun.file(abs);
	if (!existsSync(abs)) return fail(404, "not_found", "file missing on disk");
	const safeName = (r.file_name ?? `${r.id}`).replace(/["\\\r\n]/g, "_");
	return new Response(file, {
		headers: {
			"content-type": "application/octet-stream",
			"content-disposition": `attachment; filename="${safeName}"`,
		},
	});
});
