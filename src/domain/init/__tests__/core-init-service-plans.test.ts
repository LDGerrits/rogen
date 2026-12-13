import crypto from "crypto";
import fs from "fs";
import path from "path";
import { MockPromptService } from "../../../platform/prompt/__tests__/mock-prompt-service.js";
import { runInit, seamOf } from "./init-seam.js";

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

const planned = async (project: string) =>
	shared(
		await runInit(
			await seamOf(
				path.join(CASES, project, "project"),
				new MockPromptService([], false)
			),
			{}
		)
	);

describe("CoreInitService plans", () => {
	it("should find the init cases", () => {
		expect(projects.length).toBeGreaterThan(60);
	});

	let reference: string;
	beforeAll(async () => {
		reference = await planned(REFERENCE);
	});

	describe.each(projects)("%s", (project) => {
		it("should plan", async () => {
			const text = await planned(project);
			const diff = changes(reference, text);
			expect(
				project !== REFERENCE &&
					diff.split("\n").length < text.split("\n").length
					? `changes from the plan of ${REFERENCE}\n${diff}`
					: `whole plan\n${text}`
			).toMatchSnapshot();
		});
	});

	it("should keep each distinct file content once", () => {
		const text = [...contents.entries()]
			.sort(([a], [b]) => (a < b ? -1 : 1))
			.map(([id, content]) => `== ${id}\n${content}`)
			.join("\n\n");
		expect(text).toMatchSnapshot();
	});
});
