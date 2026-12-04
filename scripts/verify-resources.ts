/**
 * End-to-end verification of the resource-distribution module.
 * Requires a running server with a bootstrapped admin account.
 *
 *   PORT=8789 ADMIN_EMAIL=admin@test.local ADMIN_PASSWORD=adminpass123 bun run src/index.ts
 *   BASE_URL_SMOKE=http://127.0.0.1:8789 bun run scripts/verify-resources.ts
 */
const BASE = (process.env.BASE_URL_SMOKE ?? "http://127.0.0.1:8787").replace(
	/\/$/,
	"",
);
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? "admin@test.local";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "adminpass123";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean) {
	if (cond) {
		passed++;
		console.log(`  ok  - ${name}`);
	} else {
		failed++;
		console.log(`FAIL  - ${name}`);
	}
}

async function login(): Promise<string> {
	const form = new FormData();
	form.set("email", ADMIN_EMAIL);
	form.set("password", ADMIN_PASSWORD);
	form.set("next", "/admin");
	const res = await fetch(`${BASE}/login`, {
		method: "POST",
		body: form,
		redirect: "manual",
	});
	const cookies = res.headers.getSetCookie?.() ?? [];
	const sid = cookies
		.map((c) => c.split(";")[0])
		.find((c) => c.startsWith("sid="));
	if (!sid)
		throw new Error(`login did not set sid cookie (status ${res.status})`);
	return sid; // "sid=...."
}

async function main() {
	console.log(`[verify-resources] target ${BASE}`);
	const cookie = await login();
	check("admin login => sid cookie", !!cookie);

	// 1. create a skill resource with an uploaded file
	const fd = new FormData();
	fd.set("type", "skill");
	fd.set("id", "demo-skill");
	fd.set("name", "演示技能");
	fd.set("description", "smoke test skill");
	fd.set("args", "vercel-labs/agent-skills@demo\n--ref main");
	fd.set(
		"env",
		JSON.stringify([{ name: "DEMO_KEY", required: true, description: "x" }]),
	);
	fd.set("notes", "hello from smoke");
	fd.set("version", "1.0.0");
	fd.set("enabled", "1");
	fd.set(
		"file",
		new Blob([Buffer.from("print('hi')")], { type: "text/plain" }),
		"main.py",
	);
	const save = await fetch(`${BASE}/admin/resources/save`, {
		method: "POST",
		headers: { cookie },
		body: fd,
		redirect: "manual",
	});
	check(
		"save skill => redirect back to list",
		save.status === 302 || save.status === 200,
	);

	// 2. catalog.json must expose the entry with exact client shape
	const catalog = await fetch(`${BASE}/marketplace/catalog.json`, {
		headers: { cookie },
	});
	const cj = (await catalog.json()) as {
		entries: {
			id: string;
			type: string;
			name: string;
			install: { args: string[]; env?: unknown[]; notes?: string };
		}[];
	};
	check("catalog => { entries: [...] }", Array.isArray(cj.entries));
	const entry = cj.entries.find(
		(e) => e.type === "skill" && e.id === "demo-skill",
	);
	check("catalog contains demo-skill", !!entry);
	check(
		"entry.install.args parsed to string[]",
		!!entry &&
			Array.isArray(entry.install.args) &&
			entry.install.args[0] === "vercel-labs/agent-skills@demo",
	);
	check(
		"entry.install.env present",
		!!entry &&
			Array.isArray(entry.install.env) &&
			entry.install.env.length === 1,
	);
	check(
		"entry.install.notes present",
		!!entry && entry.install.notes === "hello from smoke",
	);

	// 3. uploaded file download
	const dl = await fetch(`${BASE}/marketplace/files/skill/demo-skill`, {
		headers: { cookie },
	});
	const text = await dl.text();
	check(
		"file download => 200 + content",
		dl.status === 200 && text === "print('hi')",
	);
	check(
		"file download sets attachment disposition",
		(dl.headers.get("content-disposition") ?? "").includes("main.py"),
	);

	// 4. toggle off => removed from catalog
	const toggle = new FormData();
	toggle.set("type", "skill");
	toggle.set("id", "demo-skill");
	await fetch(`${BASE}/admin/resources/toggle`, {
		method: "POST",
		headers: { cookie },
		body: toggle,
		redirect: "manual",
	});
	const catalog2 = (await (
		await fetch(`${BASE}/marketplace/catalog.json`, { headers: { cookie } })
	).json()) as { entries: { id: string; type: string }[] };
	check(
		"after toggle off => not in catalog",
		!catalog2.entries.some((e) => e.type === "skill" && e.id === "demo-skill"),
	);

	// 5. delete => gone from admin list + download 404s
	const del = new FormData();
	del.set("type", "skill");
	del.set("id", "demo-skill");
	await fetch(`${BASE}/admin/resources/delete`, {
		method: "POST",
		headers: { cookie },
		body: del,
		redirect: "manual",
	});
	const dlAfter = await fetch(`${BASE}/marketplace/files/skill/demo-skill`, {
		headers: { cookie },
	});
	check("after delete => file 404", dlAfter.status === 404);

	console.log(`\n[verify-resources] ${passed} passed, ${failed} failed`);
	process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
