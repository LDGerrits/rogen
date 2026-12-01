import { ErrorUtils } from "../../base/errors.js";
import path from "path";
import { Result, err, ok, tryWithAsync } from "../../base/result.js";
import { utf8TextOf } from "../../base/strings.js";
import { AgentFile } from "./agent/agent-file.js";
import { AgentHooks, AgentInUse } from "./agent/agent-hooks.js";
import { HOOK_SCRIPT_FILE, CODING_AGENTS } from "./agent/coding-agent.js";
import { InitDirectory } from "./init-directory.js";
import {
	FileSystemService,
	FileType,
	isMissingPath,
} from "../../platform/file-system/file-system-service.js";

const OWN_FILES = ["CLAUDE.md", "GEMINI.md"] as const;

export class AgentReader {
	constructor(
		@FileSystemService private readonly fileSystemService: FileSystemService
	) {}

	async fileIn(directory: InitDirectory): Promise<Result<AgentFile, Error>> {
		const texts = new Map<string, string | undefined>();
		const notUtf8: string[] = [];
		const symlinks = await this.symlinksIn(directory);
		const dangling = new Set<string>();
		for (const fileName of AgentFile.FILE_NAMES) {
			const bytes = await this.bytesIfThere(
				directory,
				fileName,
				symlinks
			);
			if (bytes.isErr()) return bytes;
			if (bytes.value === undefined) {
				if (symlinks.has(fileName)) dangling.add(fileName);
				continue;
			}
			const text = utf8TextOf(bytes.value);
			if (text === undefined) notUtf8.push(fileName);
			texts.set(
				fileName,
				text ??
					new TextDecoder("utf-8", { ignoreBOM: true }).decode(
						bytes.value
					)
			);
		}
		const agents = texts.get("AGENTS.md");
		return ok(
			AgentFile.choose(
				(fileName) => texts.get(fileName),
				// A link to AGENTS.md reads as AGENTS.md, so the same text
				// beside it, in a link, is one file.
				OWN_FILES.filter(
					(fileName) =>
						dangling.has(fileName) ||
						(agents !== undefined &&
							texts.get(fileName) === agents &&
							(symlinks.has(fileName) ||
								symlinks.has("AGENTS.md")))
				),
				notUtf8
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

	// A link to nothing reads as a file that isn't there.
	private async bytesIfThere(
		directory: InitDirectory,
		fileName: string,
		symlinks: ReadonlySet<string>
	): Promise<Result<Uint8Array | undefined, Error>> {
		if (!directory.has(fileName)) return ok(undefined);
		const file = path.join(directory.path, fileName);
		const bytes = await tryWithAsync(() =>
			this.fileSystemService.readFileBytes(file)
		);
		if (bytes.isOk()) return bytes;
		return symlinks.has(fileName) && isMissingPath(bytes.error)
			? ok(undefined)
			: err(ErrorUtils.wrap(`Failed to read ${fileName}`, bytes.error));
	}

	private async readIfThere(
		directory: InitDirectory,
		fileName: string
	): Promise<Result<string | undefined, Error>> {
		const file = path.join(directory.path, fileName);
		if (!(await this.fileSystemService.exists(file))) return ok(undefined);
		const text = await tryWithAsync(() =>
			this.fileSystemService.readFile(file)
		);
		return text.isErr()
			? err(ErrorUtils.wrap(`Failed to read ${fileName}`, text.error))
			: text;
	}
}
