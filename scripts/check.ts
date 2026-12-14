import { execFileSync, spawn } from "child_process";
import fs from "fs";
import path from "path";
import { performance } from "perf_hooks";
import { pathToFileURL } from "url";
import { discoverCases } from "../e2e/cases.js";
import { affectedChecks, AffectedChecks } from "./affected.js";
import * as agentBlock from "./generate-agent-block.js";
import * as agentHook from "./generate-agent-hook.js";
import * as help from "./generate-help.js";
import * as keeper from "./generate-keeper.js";
import * as templates from "./generate-templates.js";

interface Step {
	readonly name: string;
	readonly script: string;
	readonly args?: readonly string[];
	readonly env?: Readonly<Record<string, string>>;
}

const ROOT = path.resolve(import.meta.dirname, "..");
const NPM = process.env.npm_execpath;

const relative = (file: string) =>
	path.relative(ROOT, file).split(path.sep).join("/");

const git = (...args: string[]) =>
	execFileSync("git", args, { cwd: ROOT, encoding: "utf8" })
		.split("\n")
		.filter(Boolean);

function changedFiles(base: string): string[] {
	const [since] = git("merge-base", "HEAD", base);
	return [
		...new Set([
			...git("diff", "--name-only", since),
			...git("ls-files", "--others", "--exclude-standard"),
		]),
	].sort();
}

function layout() {
	const folders = (dir: string) =>
		fs
			.readdirSync(path.join(ROOT, dir), { withFileTypes: true })
			.filter(
				(entry) => entry.isDirectory() && entry.name !== "__tests__"
			)
			.map(({ name }) => name);
	return {
		modules: [...folders("src/commands"), ...folders("src/domain")],
		cases: discoverCases(),
		e2eTests: fs
			.readdirSync(path.join(ROOT, "e2e"))
			.filter((file) => file.endsWith(".test.ts"))
			.map((file) => `e2e/${file}`),
		generated: [agentBlock, agentHook, help, keeper, templates].map(
			({ INPUTS, OUTPUT }) => ({
				inputs: INPUTS.map(relative),
				output: relative(OUTPUT),
			})
		),
	};
}

function run({ name, script, args = [], env }: Step): Promise<boolean> {
	const started = performance.now();
	return new Promise((resolve) => {
		const child = spawn(
			process.execPath,
			[
				NPM!,
				"run",
				"--silent",
				"--ignore-scripts",
				script,
				"--",
				...args,
			],
			{ cwd: ROOT, env: { ...process.env, ...env } }
		);
		const output: Buffer[] = [];
		child.stdout.on("data", (chunk: Buffer) => output.push(chunk));
		child.stderr.on("data", (chunk: Buffer) => output.push(chunk));
		child.on("close", (code) => {
			const seconds = ((performance.now() - started) / 1000).toFixed(1);
			if (code === 0) console.log(`✓ ${name} (${seconds}s)`);
			else {
				console.log(`✗ ${name} (${seconds}s)`);
				process.stdout.write(Buffer.concat(output));
			}
			resolve(code === 0);
		});
	});
}

const counted = (count: number, noun: string) =>
	`${count} ${noun}${count === 1 ? "" : "s"}`;

const all = async (steps: readonly Step[]) =>
	(await Promise.all(steps.map(run))).every(Boolean);

const FULL: readonly Step[] = [
	{ name: "lint", script: "lint" },
	{ name: "build", script: "build" },
	{ name: "typecheck", script: "typecheck" },
	{ name: "unit tests with coverage", script: "test:coverage" },
];

async function full(withE2e = true): Promise<boolean> {
	return (
		(await all(FULL)) &&
		(!withE2e || run({ name: "end-to-end tests", script: "test:e2e" }))
	);
}

const { collectCoverageFrom: coverageExclusions } = (
	await import(pathToFileURL(path.join(ROOT, "jest.config.js")).href)
).default as { collectCoverageFrom: readonly string[] };

function affectedSteps(
	checks: AffectedChecks,
	exists: (file: string) => boolean
) {
	const lint = checks.lint.filter(exists);
	const unit = checks.unit.filter(exists);
	const covered = checks.covered.filter(exists);
	const excluded = coverageExclusions.filter((pattern) =>
		pattern.startsWith("!")
	);
	const first: Step[] = [
		...(lint.length > 0
			? [{ name: "lint", script: "lint", args: lint }]
			: []),
		{ name: "build", script: "build" },
		{ name: "typecheck", script: "typecheck" },
		...(unit.length > 0
			? [
					{
						name: `unit tests of ${counted(unit.length, "changed file")}`,
						script: "test:unit",
						args: [
							"--findRelatedTests",
							...unit,
							"--passWithNoTests",
							...(covered.length > 0
								? [
										"--coverage",
										...[...covered, ...excluded].map(
											(pattern) =>
												`--collectCoverageFrom=${pattern}`
										),
									]
								: []),
						],
					},
				]
			: []),
	];
	const e2e: Step | undefined =
		checks.e2eTests.length > 0
			? {
					name: `end-to-end tests (${counted(checks.e2eTests.length, "file")}, ${counted(checks.e2eCases.length, "case")})`,
					script: "test:e2e",
					args: checks.e2eTests,
					env: { ROGEN_E2E_CASES: checks.e2eCases.join("\n") },
				}
			: undefined;
	return { first, e2e };
}

async function affected(base: string, withE2e: boolean): Promise<boolean> {
	const changed = changedFiles(base);
	const checks = affectedChecks(changed, layout());
	if (checks.everything) {
		console.log("The shared setup changed, so every check runs.");
		return full(withE2e);
	}
	console.log(`${counted(changed.length, "file")} changed since ${base}.`);
	const { first, e2e } = affectedSteps(checks, (file) =>
		fs.existsSync(path.join(ROOT, file))
	);
	return (await all(first)) && (!withE2e || !e2e || (await run(e2e)));
}

if (!NPM) {
	console.error(
		"Run this through npm: npm run check, or npm run check:changed."
	);
	process.exit(2);
}
const args = process.argv.slice(2);
const passed = args.includes("--changed")
	? await affected(
			args.find((arg) => !arg.startsWith("--")) ?? "origin/main",
			!args.includes("--no-e2e")
		)
	: await full();
process.exit(passed ? 0 : 1);
