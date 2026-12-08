import fs from "fs";
import os from "os";
import path from "path";
import { RunningRogen, bundleCli, createProject } from "./harness.js";
import { createFakeRojo } from "./fake-rojo.js";
import { freePort, projectFiles } from "./serve-fixtures.js";

export function useFakeServe(
	firstPort: number,
	files: (port: number) => Readonly<Record<string, string>> = projectFiles
) {
	let bundle: ReturnType<typeof bundleCli>;
	let project: ReturnType<typeof createProject>;
	let fake: ReturnType<typeof createFakeRojo>;
	let records: string;
	let sessions: RunningRogen[];
	let port: number;

	beforeAll(() => {
		bundle = bundleCli();
	});

	afterAll(() => {
		bundle.dispose();
	});

	beforeEach(async () => {
		port = await freePort(firstPort);
		project = createProject(files(port));
		fs.rmSync(path.join(project.dir, "rokit.toml"));
		fake = createFakeRojo();
		records = fs.mkdtempSync(path.join(os.tmpdir(), "rogen-e2e-records-"));
		sessions = [];
	});

	afterEach(async () => {
		await Promise.all(sessions.map((session) => session.stop()));
		fake.dispose();
		fs.rmSync(records, { recursive: true, force: true });
		project.dispose();
	});

	return {
		get dir() {
			return project.dir;
		},
		get port() {
			return port;
		},
		get fake() {
			return fake;
		},
		get records() {
			return path.join(records, "rogen-serve");
		},
		start(args: readonly string[] = [], command = "serve") {
			const session = new RunningRogen(
				bundle.cli,
				project.dir,
				args,
				project.dir,
				command,
				{ ...fake.env, TMPDIR: records, TEMP: records, TMP: records }
			);
			sessions.push(session);
			return session;
		},
	};
}

export function jsonLines(stdout: string): Record<string, any>[] {
	return stdout
		.split("\n")
		.filter((line) => line.startsWith("{"))
		.map((line) => JSON.parse(line) as Record<string, any>);
}
