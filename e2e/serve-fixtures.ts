import net from "net";
import { RunningRogen, bundleCli, createProject } from "./harness.js";

export const config = (port: number, fields: Record<string, unknown> = {}) =>
	JSON.stringify({
		name: "Game",
		servePort: port,
		tree: { $className: "DataModel" },
		routes: { server: "ServerScriptService", "*": "ReplicatedStorage" },
		...fields,
	});

export const rojoProjectFile = (port: number, name: string) =>
	JSON.stringify({
		name,
		servePort: port,
		tree: { $className: "DataModel" },
	});

export const projectFiles = (port: number) => ({
	"default.rogen.json": config(port),
	"src/A.server.luau": "",
});

const isFree = (port: number) =>
	new Promise<boolean>((resolve) => {
		const probe = net.createServer();
		probe.once("error", () => resolve(false));
		probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
	});

/**
 * Each test file serves from a block of its own, a thousand ports above the
 * last, and a test reaches up to 21 ports past the one it gets.
 */
const BLOCK = 1_000;
const REACH = 22;

export async function freePort(firstPort: number): Promise<number> {
	for (;;) {
		const port = firstPort + Math.floor(Math.random() * (BLOCK - REACH));
		const free = await Promise.all([0, 1, 2].map((n) => isFree(port + n)));
		if (free.every(Boolean)) return port;
	}
}

export function useServeProject(
	firstPort: number,
	files: Readonly<Record<string, string>> = {}
) {
	let bundle: ReturnType<typeof bundleCli>;
	let project: ReturnType<typeof createProject>;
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
		project = createProject({ ...files, ...projectFiles(port) });
		sessions = [];
	});

	afterEach(async () => {
		await Promise.all(sessions.map((session) => session.stop()));
		project.dispose();
	});

	return {
		get cli() {
			return bundle.cli;
		},
		get dir() {
			return project.dir;
		},
		get port() {
			return port;
		},
		start(args: readonly string[] = [], dir = project.dir) {
			const session = new RunningRogen(
				bundle.cli,
				dir,
				args,
				dir,
				"serve"
			);
			sessions.push(session);
			return session;
		},
	};
}
