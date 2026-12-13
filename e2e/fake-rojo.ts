import fs from "fs";
import os from "os";
import path from "path";
import { WINDOWS } from "./harness.js";

export interface FakeLaunch {
	version?: string;
	project?: string;
	session?: string;
	body?: "rojo" | "other";
	listenAfterMs?: number;
	say?: readonly string[];
	sayOut?: readonly string[];
	exitAfterMs?: number;
	exitCode?: number;
	noListen?: boolean;
	crash?: boolean;
	noBuild?: boolean;
	stubborn?: boolean;
	hang?: boolean;
	shim?: boolean;
	inherit?: boolean;
}

export interface FakeRojoControl extends FakeLaunch {
	launches?: readonly FakeLaunch[];
	unusableVersion?: boolean;
	silentVersion?: boolean;
	lockAfterVersion?: boolean;
	versionDelayMs?: number;
}

const SCRIPT = String.raw`#!/usr/bin/env node
const fs = require("fs");
const http = require("http");
const path = require("path");
const dir = __dirname;
const args = process.argv.slice(2);
const read = (name) => {
	try {
		return fs.readFileSync(path.join(dir, name), "utf8");
	} catch {
		return "";
	}
};
const control = JSON.parse(read("fake-rojo.json") || "{}");
const out = (text) => process.stdout.write(text + "\n");
const err = (text) => process.stderr.write(text + "\n");
setTimeout(() => process.exit(0), 120000);

if (args[0] === "--version") {
	fs.appendFileSync(path.join(dir, "fake-rojo.versions"), process.pid + "\n");
	setTimeout(() => {
		if (control.unusableVersion) {
			err("rojo: broken install");
			process.exit(1);
		}
		if (control.silentVersion) process.exit(0);
		out("Rojo " + (control.version || "7.7.1"));
		if (control.lockAfterVersion) fs.chmodSync(__filename, 0o644);
		process.exit(0);
	}, control.versionDelayMs || 0);
} else {


const counter = path.join(dir, "fake-rojo.launches");
const count = Number(read("fake-rojo.launches") || "0");
fs.writeFileSync(counter, String(count + 1));
fs.appendFileSync(path.join(dir, "fake-rojo.pids"), process.pid + "\n");
fs.appendFileSync(path.join(dir, "fake-rojo.calls"), args.join(" ") + "\n");
fs.appendFileSync(path.join(dir, "fake-rojo.env"), (process.env.RUST_LOG || "-") + "\n");
const launches = control.launches || [];
const launch = Object.assign(
	{},
	control,
	launches.length > 0 ? launches[Math.min(count, launches.length - 1)] : {}
);
if (launch.stubborn) {
	process.on("SIGINT", () => {});
	process.on("SIGTERM", () => {});
}
const flag = (name) => {
	const at = args.findIndex((arg) => arg === name || arg.startsWith(name + "="));
	if (at < 0) return undefined;
	return args[at].includes("=") ? args[at].split("=")[1] : args[at + 1];
};
const output = () => flag("-o") || flag("--output");
const projectFile = args[1] && !args[1].startsWith("-") ? args[1] : undefined;
const projectName = () => {
	if (launch.project) return launch.project;
	try {
		return JSON.parse(fs.readFileSync(projectFile, "utf8")).name || "Game";
	} catch {
		return "Fake";
	}
};
const crash = () => {
	for (const line of [
		"Rojo crashed! You are running Rojo 7.7.1.",
		"Details: called Result::unwrap() on an Err value",
		"in file src/change_processor.rs on line 179",
	])
		err("[ERROR rojo] " + line);
	process.exit(1);
};
const exitNow = (code) => process.exit(code);

let seen = read("fake-rojo.cmd").split("\n").filter(Boolean).length;
const built = () => {
	const target = output();
	if (args[0] === "sourcemap") {
		if (target) out("Created sourcemap at " + target);
		else out('{"name":"' + projectName() + '"}');
	} else out("Built project to " + target);
};
const commands = {
	connect: () => err("[DEBUG librojo::web] WebSocket subscription established"),
	disconnect: () => err("[DEBUG librojo::web] WebSocket subscription closed"),
	built,
	crash,
	exit: (rest) => exitNow(Number(rest || "0")),
	interrupt: () => process.kill(process.pid, "SIGINT"),
	say: (rest) => err(rest),
	out: (rest) => out(rest),
};
const poll = () => {
	const lines = read("fake-rojo.cmd").split("\n").filter(Boolean);
	for (const line of lines.slice(seen)) {
		const [name, ...rest] = line.split(" ");
		if (commands[name]) commands[name](rest.join(" "));
	}
	seen = lines.length;
};
const afterwards = () => {
	for (const line of launch.say || []) err(line);
	for (const line of launch.sayOut || []) out(line);
	if (launch.crash) crash();
	if (launch.exitAfterMs !== undefined)
		setTimeout(() => exitNow(launch.exitCode || 0), launch.exitAfterMs);
	setInterval(poll, 50);
};

const SERVER = [
	'const http = require("http");',
	"const [port, project, session] = process.argv.slice(1);",
	"http.createServer((request, response) => {",
	'response.setHeader("content-type", "application/json");',
	'response.end(JSON.stringify({ projectName: project, serverVersion: "7.7.1", sessionId: session }));',
	'}).listen(Number(port), "127.0.0.1");',
	"setTimeout(() => process.exit(0), 120000);",
].join("\n");

if (args[0] === "serve") {
	if (launch.shim) {
		const child = require("child_process").spawn(
			process.execPath,
			["-e", SERVER, flag("--port"), projectName(), launch.session || "shim"],
			{ detached: true, stdio: launch.inherit ? "inherit" : "ignore" }
		);
		child.unref();
		fs.appendFileSync(path.join(dir, "fake-rojo.pids"), child.pid + "\n");
		setTimeout(afterwards, 500);
	} else if (launch.noListen) {
		afterwards();
		if (launch.exitAfterMs === undefined) exitNow(launch.exitCode || 1);
	} else {
		const port = Number(flag("--port"));
		const server = http.createServer((request, response) => {
			response.setHeader("content-type", "application/json");
			if (launch.body === "other") {
				response.end(JSON.stringify({ hello: "there" }));
				return;
			}
			response.end(
				JSON.stringify({
					projectName: projectName(),
					serverVersion: launch.version || control.version || "7.7.1",
					sessionId: launch.session || String(process.pid),
				})
			);
		});
		setTimeout(() => {
			server.listen(port, "127.0.0.1", afterwards);
		}, launch.listenAfterMs || 0);
	}
} else {
	if (args[0] === "build") out("Building project '" + projectName() + "'");
	for (const line of launch.say || []) err(line);
	for (const line of launch.sayOut || []) out(line);
	if (args.includes("--watch")) {
		if (!launch.noBuild) built();
		afterwards();
	} else {
		if (args[0] === "build" || args[0] === "sourcemap") {
			const target = output();
			if (target) fs.writeFileSync(path.resolve(target), "fake");
		}
		if (launch.exitCode) exitNow(launch.exitCode);
		if (args[0] === "build" || args[0] === "sourcemap") built();
		if (launch.hang) setInterval(poll, 50);
		else exitNow(0);
	}
}
}
`;

export function createFakeRojo(): {
	readonly bin: string;
	readonly env: { PATH: string };
	configure(control: FakeRojoControl): void;
	command(line: string): void;
	launches(): number;
	calls(): string[];
	logFilters(): string[];
	versionChecks(): number;
	running(): number[];
	dispose(): void;
} {
	if (WINDOWS)
		throw new Error("The fake Rojo runs only where a shebang does.");
	const bin = fs.mkdtempSync(path.join(os.tmpdir(), "rogen-e2e-bin-"));
	fs.writeFileSync(path.join(bin, "rojo"), SCRIPT, { mode: 0o755 });
	const file = (name: string) => path.join(bin, name);
	const lines = (name: string): string[] =>
		fs.existsSync(file(name))
			? fs.readFileSync(file(name), "utf8").split("\n").filter(Boolean)
			: [];
	return {
		bin,
		env: { PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}` },
		configure: (control) =>
			fs.writeFileSync(file("fake-rojo.json"), JSON.stringify(control)),
		command: (line) =>
			fs.appendFileSync(file("fake-rojo.cmd"), `${line}\n`),
		launches: () => Number(lines("fake-rojo.launches")[0] ?? 0),
		calls: () => lines("fake-rojo.calls"),
		logFilters: () => lines("fake-rojo.env"),
		versionChecks: () => lines("fake-rojo.versions").length,
		running: () =>
			lines("fake-rojo.pids")
				.map(Number)
				.filter((pid) => {
					try {
						process.kill(pid, 0);
						return true;
					} catch {
						return false;
					}
				}),
		dispose: () => {
			for (const pid of lines("fake-rojo.pids")) {
				try {
					process.kill(Number(pid), "SIGKILL");
				} catch {
					// It has ended already.
				}
			}
			fs.rmSync(bin, { recursive: true, force: true });
		},
	};
}
