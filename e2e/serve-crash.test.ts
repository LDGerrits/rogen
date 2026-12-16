import { decode } from "@msgpack/msgpack";
import fs from "fs";
import os from "os";
import path from "path";
import { describeWithRojo } from "../src/domain/rojo/__tests__/rojo-cli.js";
import {
	RunningRogen,
	bundleCli,
	createProject,
	writeProjectFile,
	INTERRUPTED_EXIT,
} from "./harness.js";
import { freePort, projectFiles, useServeProject } from "./serve-fixtures.js";

/**
 * A Rojo that serves its project for a moment, then crashes as Rojo 7.7.1 does
 * on a deleted folder; started again, it crashes before it serves when `again`.
 */
const crashingRojo = (again: boolean) => `#!/usr/bin/env node
const fs = require("fs");
const http = require("http");
const args = process.argv.slice(2);
if (args[0] === "--version") {
	console.log("Rojo 7.7.1");
	process.exit(0);
}
const crash = () => {
	for (const line of [
		"Rojo crashed! You are running Rojo 7.7.1.",
		"Details: called \`Result::unwrap()\` on an \`Err\` value",
		"in file src/change_processor.rs on line 179",
	])
		console.error("[ERROR rojo] " + line);
	process.exit(1);
};
const crashed = __filename + ".crashed";
const first = !fs.existsSync(crashed);
if (!first && ${again}) crash();
fs.writeFileSync(crashed, "");
const port = Number(args[args.indexOf("--port") + 1]);
const project = JSON.parse(fs.readFileSync(args[1], "utf8")).name;
http
	.createServer((request, response) => {
		response.setHeader("content-type", "application/json");
		response.end(JSON.stringify({ projectName: project, serverVersion: "7.7.1", sessionId: String(process.pid) }));
	})
	.listen(port, "127.0.0.1");
if (first) setTimeout(crash, 1500);
`;

async function servedNames(port: number): Promise<string[]> {
	const base = `http://127.0.0.1:${port}/api`;
	const info = decode(
		new Uint8Array(await (await fetch(`${base}/rojo`)).arrayBuffer())
	) as { rootInstanceId: string };
	const read = decode(
		new Uint8Array(
			await (
				await fetch(`${base}/read/${info.rootInstanceId}`)
			).arrayBuffer()
		)
	) as { instances: Record<string, { Name: string }> };
	return Object.values(read.instances).map(({ Name }) => Name);
}

const describeOnUnix = process.platform === "win32" ? describe.skip : describe;

describeOnUnix("end to end serve with a crashing Rojo", () => {
	let bundle: ReturnType<typeof bundleCli>;
	let project: ReturnType<typeof createProject>;
	let bin: string;
	let serving: RunningRogen | undefined;

	beforeAll(() => {
		bundle = bundleCli();
	});

	afterAll(() => {
		bundle.dispose();
	});

	const start = (again: boolean) => {
		fs.writeFileSync(path.join(bin, "rojo"), crashingRojo(again), {
			mode: 0o755,
		});
		serving = new RunningRogen(
			bundle.cli,
			project.dir,
			[],
			project.dir,
			"serve",
			{ PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}` }
		);
		return serving;
	};

	beforeEach(async () => {
		project = createProject(projectFiles(await freePort(37000)));
		fs.rmSync(path.join(project.dir, "rokit.toml"));
		bin = fs.mkdtempSync(path.join(os.tmpdir(), "rogen-e2e-bin-"));
	});

	afterEach(async () => {
		await serving?.stop();
		project.dispose();
		fs.rmSync(bin, { recursive: true, force: true });
	});

	it("should start it again after it crashes while it serves, and keep serving", async () => {
		const rogen = start(false);

		await rogen.waitFor(() => {
			expect(rogen.output).toMatch(
				/Rojo crashed, so Rogen restarted it on localhost:\d+\./
			);
		}, 20_000);
		expect(rogen.output).not.toContain("error");
		expect(await rogen.stop()).toBe(INTERRUPTED_EXIT);
	}, 40_000);

	it("should restart it once, then give up with its crash text and exit 1 when the new one crashes before it serves", async () => {
		const rogen = start(true);

		expect(await rogen.exited).toBe(1);
		expect(rogen.output).toContain(
			[
				"error: Rojo crashed again right after a restart, so Rogen stopped serving Game: (rojo.crashed)",
				"  Rojo crashed! You are running Rojo 7.7.1.",
				"  Details: called `Result::unwrap()` on an `Err` value",
				"  in file src/change_processor.rs on line 179",
			].join("\n")
		);
		expect(rogen.output.match(/Rojo crashed!/g)).toHaveLength(1);
	}, 40_000);
});

describeWithRojo("end to end serve when a folder is deleted", () => {
	const serve = useServeProject(38000, { "src/Shop/Buy.luau": "" });

	it("should keep serving, as Rojo 7.8.0 no longer crashes on it", async () => {
		const serving = serve.start();
		await serving.waitFor(() => {
			expect(serving.output).toContain("Serving ");
		}, 20_000);

		fs.rmSync(path.join(serve.dir, "src/Shop"), { recursive: true });
		writeProjectFile(serve.dir, "src/Fresh.luau");
		await serving.waitFor(async () => {
			expect(await servedNames(serve.port)).toContain("Fresh");
		}, 20_000);
		expect(serving.output).not.toContain("Rojo crashed");
		expect(await serving.stop()).toBe(INTERRUPTED_EXIT);
	}, 60_000);
});
