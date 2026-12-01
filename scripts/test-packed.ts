import { execFileSync } from "child_process";
import fs from "fs";
import { createRequire } from "module";
import os from "os";
import path from "path";

// The suites that load what the bundle carries in from npm: the prompts, the
// file watcher and the Rojo serve protocol.
const SUITES = [
	"e2e/first-success.test.ts",
	"e2e/watch.test.ts",
	"e2e/serve-rojo.test.ts",
];

// npm is a .cmd file on Windows, which only a shell can start; the script it
// runs can be started directly.
const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error('Run this as "npm run test:packed".');

const npm = (args: readonly string[], cwd: string, env = process.env) =>
	execFileSync(process.execPath, [npmCli, ...args], {
		cwd,
		env,
		stdio: "inherit",
	});

const work = fs.mkdtempSync(path.join(os.tmpdir(), "rogen-packed-"));
try {
	npm(["run", "bundle"], ".");
	npm(["pack", "--pack-destination", work], ".");
	const tarball = fs.readdirSync(work).find((name) => name.endsWith(".tgz"));
	if (!tarball) throw new Error(`npm pack left no tarball in ${work}`);

	const project = path.join(work, "project");
	fs.mkdirSync(project);
	fs.writeFileSync(path.join(project, "package.json"), '{ "private": true }');
	npm(
		[
			"install",
			"--no-audit",
			"--no-fund",
			"--foreground-scripts",
			"--loglevel=verbose",
			path.join(work, tarball),
		],
		project
	);

	const installed = fs
		.readdirSync(path.join(project, "node_modules"))
		.filter((name) => !name.startsWith("."));
	const expected =
		process.platform === "darwin"
			? ["@ldgerrits", "fsevents"]
			: ["@ldgerrits"];
	if (installed.join() !== expected.join())
		throw new Error(
			`Installing the package added ${installed.join(", ")}; expected only ${expected.join(", ")}.`
		);

	const bundle = path.join(
		project,
		"node_modules",
		"@ldgerrits",
		"rogen",
		"dist",
		"bundle.cjs"
	);
	if (process.platform === "darwin") createRequire(bundle)("fsevents");

	npm(["run", "test:e2e", "--", ...SUITES], ".", {
		...process.env,
		ROGEN_E2E_BINARY: bundle,
	});
} finally {
	fs.rmSync(work, { recursive: true, force: true });
}
