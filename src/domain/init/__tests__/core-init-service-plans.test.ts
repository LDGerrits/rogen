import crypto from "crypto";
import fs from "fs";
import path from "path";
import { MockPromptService } from "../../../platform/prompt/__tests__/mock-prompt-service.js";
import { InitChoices } from "../init-service.js";
import { ToolProfile, runInit, seamOf } from "./init-seam.js";

const CASES = path.resolve(import.meta.dirname, "../../../../e2e/cases");

const projects = fs
	.readdirSync(CASES)
	.filter((area) => area.startsWith("init"))
	.flatMap((area) =>
		fs
			.readdirSync(path.join(CASES, area))
			.filter((name) =>
				fs.existsSync(path.join(CASES, area, name, "project"))
			)
			.map((name) => `${area}/${name}`)
	)
	.sort();

const FLAGS: readonly (readonly [string, InitChoices])[] = [
	["no flags", {}],
	["--kind model", { kind: "model" }],
	["--kind plugin", { kind: "plugin" }],
	["--places", { places: true }],
	["--no-sample", { sample: false }],
	["--skip-git", { skipGit: true }],
	["--agent-hook", { agentHook: true }],
	["--no-agent-rules", { agentRules: false }],
	["--language roblox-ts", { language: "roblox-ts" }],
	["--language luau", { language: "luau" }],
];

const PROFILES: readonly ToolProfile[] = ["rokit", "none"];

const contents = new Map<string, string>();

const plannedFilesOnce = (lines: string[]): string[] => {
	const from = lines.indexOf("== written (dry run)");
	const to = lines.indexOf("== ran");
	if (from < 0 || to < from) return lines;
	const planned = lines
		.slice(0, from)
		.filter((line) => line.startsWith("file "))
		.map((line) => line.slice(5).replace(/ (\(added.*\) )?-> \w+$/, ""));
	const written = lines
		.slice(from, to)
		.filter((line) => line.startsWith("file "))
		.map((line) => line.slice(5));
	if (planned.join("\n") !== written.join("\n")) return lines;
	const first = lines.findIndex(
		(line, at) => at > from && at < to && line.startsWith("file ")
	);
	return lines
		.filter(
			(line, at) =>
				at === first - 0 ||
				!(at > from && at < to && line.startsWith("file "))
		)
		.map((line, at) => (at === first ? "file items: as planned" : line));
};

const shared = (text: string): string => {
	const lines = text.split("\n");
	const out: string[] = [];
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		if (!line.startsWith("file ") || !lines[i + 1]?.startsWith("  | ")) {
			out.push(line);
			continue;
		}
		const body: string[] = [];
		while (lines[i + 1]?.startsWith("  | ")) body.push(lines[++i]);
		const content = body.join("\n");
		const id = crypto
			.createHash("sha1")
			.update(content)
			.digest("hex")
			.slice(0, 8);
		contents.set(id, content);
		out.push(`${line} -> ${id}`);
	}
	return plannedFilesOnce(out).join("\n");
};

const changes = (base: string, text: string): string => {
	const a = base.split("\n");
	const b = text.split("\n");
	const lcs = Array.from({ length: a.length + 1 }, () =>
		new Array<number>(b.length + 1).fill(0)
	);
	for (let i = a.length - 1; i >= 0; i--)
		for (let j = b.length - 1; j >= 0; j--)
			lcs[i][j] =
				a[i] === b[j]
					? lcs[i + 1][j + 1] + 1
					: Math.max(lcs[i + 1][j], lcs[i][j + 1]);
	const out: string[] = [];
	let marked = false;
	let removed = 0;
	let last = "(start)";
	let i = 0;
	let j = 0;
	const flush = () => {
		if (removed > 0)
			out.push(`- ${removed} line${removed === 1 ? "" : "s"}`);
		removed = 0;
	};
	while (i < a.length || j < b.length) {
		if (i < a.length && j < b.length && a[i] === b[j]) {
			flush();
			last = b[j];
			i++;
			j++;
			marked = false;
			continue;
		}
		if (!marked) out.push(`@@ after ${last}`);
		marked = true;
		if (j >= b.length || (i < a.length && lcs[i + 1][j] >= lcs[i][j + 1])) {
			removed++;
			i++;
		} else {
			flush();
			out.push(`+ ${b[j++]}`);
		}
	}
	flush();
	return out.join("\n");
};

const REFERENCE = "init/sample-luau";

const blocks = new Map<string, string>();

const pooled = (from: string, text: string, label: string): string => {
	const diff = changes(from, text);
	const body =
		from !== text && diff.split("\n").length < text.split("\n").length
			? `changes from ${label}\n${diff}`
			: `whole plan\n${text}`;
	const id = crypto.createHash("sha1").update(body).digest("hex").slice(0, 8);
	blocks.set(id, body);
	return id;
};

const planned = async (
	project: string,
	choices: InitChoices,
	profile?: ToolProfile
) =>
	shared(
		await runInit(
			await seamOf(
				path.join(CASES, project, "project"),
				new MockPromptService([], false),
				profile
			),
			choices
		)
	);

describe("CoreInitService plans", () => {
	it("should find the init cases", () => {
		expect(projects.length).toBeGreaterThan(60);
	});

	describe.each(projects)("%s", (project) => {
		it("should plan for every flag and tool profile", async () => {
			const base = await planned(project, {});
			const reference = await planned(REFERENCE, {});
			const seen: [string, string][] = [["no flags", base]];
			const results: string[] = [];
			const variants: [string, () => Promise<string>][] = [
				...FLAGS.slice(1).map(
					([name, choices]): [string, () => Promise<string>] => [
						`with ${name}`,
						() => planned(project, choices),
					]
				),
				...PROFILES.map((profile): [string, () => Promise<string>] => [
					`with only ${profile} on the machine`,
					() => planned(project, {}, profile),
				]),
			];
			results.push(
				`== no flags -> ${pooled(reference, base, "the plan of " + REFERENCE)}`
			);
			for (const [name, run] of variants) {
				const text = await run();
				const same = seen.find(([, other]) => other === text);
				results.push(
					same
						? `== ${name} -> same as ${same[0]}`
						: `== ${name} -> ${pooled(base, text, "no flags")}`
				);
				if (!same) seen.push([name, text]);
			}
			expect(results.join("\n")).toMatchSnapshot();
		});
	});

	it("should keep each distinct file content once", () => {
		const text = [...contents.entries()]
			.sort(([a], [b]) => (a < b ? -1 : 1))
			.map(([id, content]) => `== ${id}\n${content}`)
			.join("\n\n");
		expect(text).toMatchSnapshot();
	});

	it("should keep each distinct change once", () => {
		const text = [...blocks.entries()]
			.sort(([a], [b]) => (a < b ? -1 : 1))
			.map(([id, body]) => `== ${id}: ${body}`)
			.join("\n\n");
		expect(text).toMatchSnapshot();
	});
});
