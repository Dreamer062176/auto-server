// The original command now runs the isolated single-PAT control-layer suite.
import { resolve } from "node:path";
const child = Bun.spawn(
	[
		process.execPath,
		"--no-env-file",
		"test",
		resolve(import.meta.dir, "../tests/control-layer.test.ts"),
	],
	{ cwd: resolve(import.meta.dir, ".."), stdout: "inherit", stderr: "inherit" },
);
process.exit(await child.exited);
