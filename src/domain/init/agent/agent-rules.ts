import path from "path";
import { selfAndAncestors } from "../../../base/path.js";
import { tryWithAsync } from "../../../base/result.js";
import { utf8TextOf } from "../../../base/strings.js";
import { FileSystemService } from "../../../platform/file-system/file-system-service.js";
import { GitRepository } from "../git-repository.js";
import { agentBlock } from "./agent-block.js";
import { AgentFile, RULES_BLOCK } from "./agent-file.js";
import {
	CODING_AGENTS,
	HOOK_SCRIPT_FILE,
	withHookUpgraded,
} from "./coding-agent.js";
import { hookScript } from "./hook-script.js";

function refreshedRules(text: string): string | undefined {
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	const current = agentBlock.replaceAll("\n", eol);
	let first = true;
	const refreshed = text.replace(new RegExp(RULES_BLOCK.source, "g"), () => {
		if (!first) return "";
		first = false;
		return current;
	});
	return refreshed === text ? undefined : refreshed;
}

function refreshedScript(text: string): string | undefined {
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	const current = hookScript.replaceAll("\n", eol);
	const header = hookScript.slice(0, hookScript.indexOf("\n"));
	if (text === current || !text.startsWith(header)) return undefined;
	return current;
}

const REFRESHED = [
	...AgentFile.FILE_NAMES.map((fileName) => ({
		fileName,
		refresh: refreshedRules,
	})),
	{ fileName: HOOK_SCRIPT_FILE, refresh: refreshedScript },
	...CODING_AGENTS.flatMap(({ settingsFile, upgrade }) =>
		upgrade
			? [
					{
						fileName: settingsFile,
						refresh: (text: string) =>
							withHookUpgraded(text, upgrade),
					},
				]
			: []
	),
];

export class AgentRules {
	constructor(
		private readonly git: GitRepository,
		@FileSystemService private readonly fileSystemService: FileSystemService
	) {}

	async refresh(folder: string): Promise<string[]> {
		const updated: string[] = [];
		for (const directory of await this.foldersUp(folder)) {
			for (const { fileName, refresh } of REFRESHED) {
				const file = path.join(directory, fileName);
				if (!(await this.fileSystemService.exists(file))) continue;
				const bytes = await tryWithAsync(() =>
					this.fileSystemService.readFileBytes(file)
				);
				const text = bytes.isOk() ? utf8TextOf(bytes.value) : undefined;
				const refreshed =
					text === undefined ? undefined : refresh(text);
				if (refreshed === undefined) continue;
				const written = await tryWithAsync(() =>
					this.fileSystemService.writeFile(file, refreshed)
				);
				if (written.isOk()) updated.push(file);
			}
		}
		return updated;
	}

	private async foldersUp(folder: string): Promise<string[]> {
		const start = path.resolve(folder);
		const root = await this.git.workTreeOf(start);
		if (root === undefined) return [start];
		const folders: string[] = [];
		for (const current of selfAndAncestors(start)) {
			folders.push(current);
			if (current === root) break;
		}
		return folders;
	}
}
