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
		["install", "--no-audit", "--no-fund", path.join(work, tarball)],
		project
	);

	const modules = path.join(project, "node_modules");
	const fsevents = path.join(modules, "fsevents");
	const extra = fs
		.readdirSync(modules)
		.filter((name) => !name.startsWith(".") && name !== "@ldgerrits")
		.filter((name) => process.platform !== "darwin" || name !== "fsevents");
	if (extra.length > 0)
		throw new Error(
			`Installing the package also added ${extra.join(", ")}.`
		);

	const rogen = path.join(modules, "@ldgerrits", "rogen");
	const bundle = path.join(rogen, "dist", "bundle.cjs");
	const test = () => {
		if (fs.existsSync(fsevents)) createRequire(bundle)("fsevents");
		npm(["run", "test:e2e", "--", ...SUITES], ".", {
			...process.env,
			ROGEN_E2E_BINARY: bundle,
		});
	};
	test();

	// npm drops fsevents when its install script can't build it, as when
	// node-gyp can't run the Python it finds, so macOS runs both ways.
	if (process.platform === "darwin") {
		if (fs.existsSync(fsevents)) {
			fs.rmSync(fsevents, { recursive: true, force: true });
		} else {
			const manifest = JSON.parse(
				fs.readFileSync(path.join(rogen, "package.json"), "utf8")
			) as { optionalDependencies: Record<string, string> };
			npm(
				[
					"install",
					"--no-save",
					"--ignore-scripts",
					"--no-audit",
					"--no-fund",
					`fsevents@${manifest.optionalDependencies.fsevents}`,
				],
				project
			);
		}
		test();
	}
} finally {
	fs.rmSync(work, { recursive: true, force: true });
}
