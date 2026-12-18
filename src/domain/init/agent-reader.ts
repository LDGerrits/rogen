import { ErrorUtils } from "../../base/errors.js";
import path from "path";
import { samePath } from "../../base/path.js";
import { Result, err, ok, tryWithAsync } from "../../base/result.js";
import { utf8TextOf } from "../../base/strings.js";
import { AgentFile, OwnFile } from "./agent/agent-file.js";
import { AgentHooks, AgentInUse } from "./agent/agent-hooks.js";
import { HOOK_SCRIPT_FILE, CODING_AGENTS } from "./agent/coding-agent.js";
import { EnvironmentService } from "../../platform/environment/environment-service.js";
import { InitDirectory } from "./init-directory.js";
import {
	FileSystemService,
	FileType,
	isMissingPath,
} from "../../platform/file-system/file-system-service.js";

const OWN_FILES = ["CLAUDE.md", "GEMINI.md"] as const;

export class AgentReader {
	constructor(
		@FileSystemService
		private readonly fileSystemService: FileSystemService,
		@EnvironmentService
		private readonly environmentService: EnvironmentService
	) {}

	async fileIn(directory: InitDirectory): Promise<Result<AgentFile, Error>> {
		const texts = new Map<string, string | undefined>();
		const notUtf8: string[] = [];
		const symlinks = await this.symlinksIn(directory);
		const broken: string[] = [];
		for (const fileName of AgentFile.FILE_NAMES) {
			const bytes = await this.bytesIfThere(
				directory,
				fileName,
				symlinks
			);
			if (bytes.isErr()) return bytes;
			if (bytes.value === undefined) {
				if (symlinks.has(fileName)) broken.push(fileName);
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
		const linked = await this.linkedToAgents(directory, texts);
		if (linked.isErr()) return linked;
		return ok(
			AgentFile.choose(
				(fileName) => texts.get(fileName),
				linked.value,
				notUtf8,
				broken
			)
		);
	}

	private async linkedToAgents(
		directory: InitDirectory,
		texts: ReadonlyMap<string, string | undefined>
	): Promise<Result<OwnFile[], Error>> {
		const own = OWN_FILES.filter((fileName) => texts.has(fileName));
		if (!texts.has("AGENTS.md") || own.length === 0) return ok([]);
		const real = async (fileName: string) =>
			tryWithAsync(() =>
				this.fileSystemService.realPath(
					path.join(directory.path, fileName)
				)
			);
		const agents = await real("AGENTS.md");
		if (agents.isErr())
			return err(
				ErrorUtils.wrap("Failed to resolve AGENTS.md", agents.error)
			);
		const linked: OwnFile[] = [];
		for (const fileName of own) {
			const resolved = await real(fileName);
			if (resolved.isErr())
				return err(
					ErrorUtils.wrap(
						`Failed to resolve ${fileName}`,
						resolved.error
					)
				);
			if (samePath(resolved.value, agents.value)) linked.push(fileName);
		}
		return ok(linked);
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
			const running = target.runningVariables.some((name) =>
				this.environmentService.readVariable(name)
			);
			if (!running && !signs.includes(true)) continue;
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
