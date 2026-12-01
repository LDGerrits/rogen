import { ErrorUtils } from "../../base/errors.js";
import path from "path";
import { Result, err, ok, tryWithAsync } from "../../base/result.js";
import { AgentFile } from "./agent/agent-file.js";
import { AgentHooks, AgentInUse } from "./agent/agent-hooks.js";
import { HOOK_SCRIPT_FILE, CODING_AGENTS } from "./agent/coding-agent.js";
import { InitDirectory } from "./init-directory.js";
import {
	FileSystemService,
	FileType,
} from "../../platform/file-system/file-system-service.js";

const OWN_FILES = ["CLAUDE.md", "GEMINI.md"] as const;

export class AgentReader {
	constructor(
		@FileSystemService private readonly fileSystemService: FileSystemService
	) {}

	async fileIn(directory: InitDirectory): Promise<Result<AgentFile, Error>> {
		const texts = new Map<string, string | undefined>();
		const symlinks = await this.symlinksIn(directory);
		for (const fileName of AgentFile.FILE_NAMES) {
			const text = await this.readIfThere(
				directory,
				fileName,
				directory.has(fileName)
			);
			if (text.isErr()) return text;
			texts.set(fileName, text.value);
		}
		const agents = texts.get("AGENTS.md");
		return ok(
			AgentFile.choose(
				(fileName) => texts.get(fileName),
				// A link to AGENTS.md reads as AGENTS.md, so the same text
				// beside it, in a link, is one file.
				OWN_FILES.filter(
					(fileName) =>
						agents !== undefined &&
						texts.get(fileName) === agents &&
						(symlinks.has(fileName) || symlinks.has("AGENTS.md"))
				)
			)
		);
	}

	private async symlinksIn(directory: InitDirectory): Promise<Set<string>> {
		const entries = await tryWithAsync(() =>
			this.fileSystemService.readDirectory(directory.path)
		);
		return new Set(
			entries
				.unwrapOr([])
				.filter(([, type]) => (type & FileType.SymbolicLink) !== 0)
				.map(([name]) => name)
		);
	}

	async hooksIn(
		directory: InitDirectory
	): Promise<Result<AgentHooks, Error>> {
		const inUse: AgentInUse[] = [];
		for (const target of CODING_AGENTS) {
			const signs = await Promise.all(
				target.signs.map((sign) =>
					this.fileSystemService.exists(
						path.join(directory.path, sign)
					)
				)
			);
			if (!signs.includes(true)) continue;
			const text = await this.readIfThere(directory, target.settingsFile);
			if (text.isErr()) return text;
			inUse.push({ agent: target, text: text.value });
		}
		return ok(
			new AgentHooks({
				scriptExists: await this.fileSystemService.exists(
					path.join(directory.path, HOOK_SCRIPT_FILE)
				),
				inUse,
			})
		);
	}

	private async readIfThere(
		directory: InitDirectory,
		fileName: string,
		there?: boolean
	): Promise<Result<string | undefined, Error>> {
		const file = path.join(directory.path, fileName);
		if (!(there ?? (await this.fileSystemService.exists(file))))
			return ok(undefined);
		const text = await tryWithAsync(() =>
			this.fileSystemService.readFile(file)
		);
		return text.isErr()
			? err(ErrorUtils.wrap(`Failed to read ${fileName}`, text.error))
			: text;
	}
}
