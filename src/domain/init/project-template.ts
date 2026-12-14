import { PlannedFile } from "../toolchain/toolchain.js";
import { fillTemplate } from "./fill-template.js";
import { InitKind } from "./init-service.js";
import { templateFiles } from "./template-files.js";

const README = "README.md";

const ROBLOX_LOCKS =
	"# Roblox Studio lock files\n/*.rbxlx.lock\n/*.rbxl.lock\n";

export interface IgnoredFiles {
	readonly compiled: readonly string[];
	readonly installed: readonly string[];
	readonly handWritten?: readonly string[];
	// Wally leaves out what .gitignore lists, so a package it publishes
	// keeps its project files tracked.
	readonly published?: boolean;
}

/** The line that keeps a file out of an earlier ignore, as gitignore reads it. */
export const keepLine = (file: string): string =>
	`!/${file.replace(/[\\[\]*?]/g, "\\$&").replace(/ +$/, (spaces) => spaces.replace(/ /g, "\\ "))}`;

const section = (heading: string, lines: readonly string[]): string =>
	lines.length > 0 ? `\n# ${heading}\n${lines.join("\n")}\n` : "";

export const GITIGNORE = ".gitignore";

const PROJECT_FILES = "*.project.json";

export class ProjectTemplate {
	constructor(
		readonly kind: InitKind,
		readonly name: string,
		readonly ignored: IgnoredFiles = { compiled: [], installed: [] }
	) {}

	get readme(): PlannedFile | undefined {
		return this.ownFile((file) => file === README);
	}

	get gitignore(): PlannedFile {
		const { name } = this;
		const project =
			this.kind === "place"
				? `# Place files\n/*.rbxl\n/*.rbxlx\n\n${ROBLOX_LOCKS}`
				: this.kind === "plugin"
					? `# Plugin model files\n/${name}.rbxmx\n/${name}.rbxm\n`
					: ROBLOX_LOCKS;
		const {
			compiled,
			installed,
			handWritten = [],
			published,
		} = this.ignored;
		const generated = published ? "" : `${PROJECT_FILES}\n`;
		return {
			fileName: GITIGNORE,
			content: `${project}\nsourcemap.json\n${generated}/.rogen-syncback/\n${section(
				"Project files Rogen doesn't write",
				published ? [] : handWritten.map(keepLine)
			)}${section("Compiler output", compiled)}${section("Installed packages", installed)}`,
		};
	}

	ignoreAddition(existing: string): PlannedFile[] {
		const lines = existing.split(/\r?\n/).map((line) => line.trim());
		if (this.ignored.published || lines.includes(PROJECT_FILES)) return [];
		const { handWritten = [] } = this.ignored;
		const eol = existing.includes("\r\n") ? "\r\n" : "\n";
		const end = existing === "" || existing.endsWith("\n") ? "" : eol;
		const added = `${PROJECT_FILES}\n${section(
			"Project files Rogen doesn't write",
			handWritten.map(keepLine)
		)}`;
		return [
			{
				fileName: GITIGNORE,
				content: `${existing}${end}${added.replace(/\n/g, eol)}`,
				addition: PROJECT_FILES,
			},
		];
	}

	get script(): PlannedFile | undefined {
		return this.ownFile((file) => file !== README);
	}

	private ownFile(
		matches: (file: string) => boolean
	): PlannedFile | undefined {
		if (this.kind === "place") return undefined;
		const found = [...templateFiles(this.kind)].find(([file]) =>
			matches(file)
		);
		return (
			found && {
				fileName: found[0],
				content: fillTemplate(found[1], { name: this.name }),
			}
		);
	}
}
