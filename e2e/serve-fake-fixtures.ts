import { spawn } from "child_process";
import fs from "fs";
import http from "http";
import net from "net";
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
	let closers: (() => Promise<void>)[];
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
		closers = [];
	});

	afterEach(async () => {
		await Promise.all(sessions.map((session) => session.stop()));
		await Promise.all(closers.map((close) => close()));
		fake.dispose();
		fs.rmSync(records, { recursive: true, force: true });
		project.dispose();
	});

	return {
		get dir() {
			return project.dir;
		},
		get cli() {
			return bundle.cli;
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
		start(
			args: readonly string[] = [],
			command = "serve",
			extraEnv: Readonly<Record<string, string>> = {}
		) {
			const session = new RunningRogen(
				bundle.cli,
				project.dir,
				args,
				project.dir,
				command,
				{
					...fake.env,
					TMPDIR: records,
					TEMP: records,
					TMP: records,
					...extraEnv,
				}
			);
			sessions.push(session);
			return session;
		},
		async pretendRojo(onPort: number, name: string, session: string) {
			const server = await pretendRojo(onPort, name, session);
			closers.push(server.close);
			return server;
		},
		async holdPort(onPort: number) {
			const server = await holdPort(onPort);
			closers.push(server.close);
			return server;
		},
		cleanUp(close: () => Promise<void>) {
			closers.push(close);
		},
	};
}

export function jsonLines(stdout: string): Record<string, unknown>[] {
	return stdout
		.split("\n")
		.filter((line) => line.startsWith("{"))
		.map((line) => JSON.parse(line) as Record<string, unknown>);
}

const PRETENDER = `
const http = require("http");
const [port, project, session] = process.argv.slice(1);
http.createServer((request, response) => {
	response.setHeader("content-type", "application/json");
	response.end(JSON.stringify({ projectName: project, serverVersion: "7.7.1", sessionId: session }));
}).listen(Number(port), "127.0.0.1");
`;

export function pretendRojo(
	port: number,
	project: string,
	session: string
): Promise<{ close(): Promise<void> }> {
	const server = http.createServer((_request, response) => {
		response.setHeader("content-type", "application/json");
		response.end(
			JSON.stringify({
				projectName: project,
				serverVersion: "7.7.1",
				sessionId: session,
			})
		);
	});
	return new Promise((resolve) => {
		server.listen(port, "127.0.0.1", () =>
			resolve({
				close: () =>
					new Promise<void>((done) => {
						server.closeAllConnections();
						server.close(() => done());
					}),
			})
		);
	});
}

export async function pretendRojoProcess(
	port: number,
	project: string,
	session: string
): Promise<{ pid: number; kill(): void }> {
	const child = spawn(
		process.execPath,
		["-e", PRETENDER, String(port), project, session],
		{ stdio: "ignore", detached: true }
	);
	for (let waited = 0; waited < 5_000; waited += 100) {
		const listening = await new Promise<boolean>((resolve) => {
			const probe = net.connect(port, "127.0.0.1");
			probe.once("connect", () => probe.destroy() && resolve(true));
			probe.once("error", () => resolve(false));
		});
		if (listening) break;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	return { pid: child.pid!, kill: () => child.kill("SIGKILL") };
}

export function holdPort(port: number): Promise<{ close(): Promise<void> }> {
	const server = net.createServer((socket) => socket.destroy());
	return new Promise((resolve) => {
		server.listen(port, "127.0.0.1", () =>
			resolve({
				close: () =>
					new Promise<void>((done) => server.close(() => done())),
			})
		);
	});
}

export function writeServeRecord(
	records: string,
	record: {
		port: number;
		project: string;
		session: string;
		projectFile: string;
		configFile?: string;
		owner?: number;
		pid?: number;
	}
): void {
	fs.mkdirSync(records, { recursive: true });
	fs.writeFileSync(
		path.join(records, `${record.port}-${record.session}.json`),
		JSON.stringify({ host: "127.0.0.1", ...record })
	);
}

export async function endedPid(): Promise<number> {
	const child = spawn(process.execPath, ["-e", "0"], { stdio: "ignore" });
	await new Promise((resolve) => child.once("close", resolve));
	return child.pid!;
}
