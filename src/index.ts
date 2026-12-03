import { app } from "./app";
import {
	countAdmins,
	createUser,
	findUserByEmail,
	purgeExpired,
	setUserRole,
} from "./db";
import { startGatewayWorker } from "./gateway";

if (countAdmins() === 0) {
	const email = (process.env.ADMIN_EMAIL ?? "").trim().toLowerCase(),
		password = process.env.ADMIN_PASSWORD ?? "";
	if (email && password.length >= 8) {
		const user =
			findUserByEmail(email) ??
			createUser(email, await Bun.password.hash(password), "Admin");
		setUserRole(user.id, "admin");
		console.log("[auth-server] administrator bootstrapped");
	} else
		console.warn(
			"[auth-server] set ADMIN_EMAIL and ADMIN_PASSWORD to bootstrap an administrator",
		);
}
startGatewayWorker();
const housekeeping = setInterval(purgeExpired, 3600000);
housekeeping.unref();
const port = Number(process.env.PORT ?? 8787);
console.log(`[auth-server] listening on port ${port}`);
export default {
	port,
	hostname: process.env.HOST ?? "0.0.0.0",
	fetch: app.fetch,
};
