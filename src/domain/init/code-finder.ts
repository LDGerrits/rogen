import path from "path";
import { ignoringGlob } from "../../base/glob.js";
import { containsPosix, joinPosix, toPosix } from "../../base/path.js";
import {
	FileType,
	isDirectoryType,
	isFileType,
} from "../../platform/file-system/file-system-service.js";
import { DEFAULT_SOURCE_PATH } from "../config/config.js";
import { routeWordsOf } from "../write/write.js";
import { RojoFile } from "../rojo/rojo.js";
import { SyncRules } from "../rojo/sync-rules.js";
import { DetectedWorkspace } from "../toolchain/toolchain.js";
import { isPlayerScriptContainer, isRoutedService } from "../roblox/roblox.js";
import { ROJO_TEMPLATE_NODES } from "./starter-project.js";
import { FileSystemService } from "../../platform/file-system/file-system-service.js";

export interface DirectoryLayout {
	readonly codeFolders: readonly string[];
	readonly moduleFolders: readonly string[];
	readonly rootScripts: readonly string[];
	readonly templateFolders: readonly string[];
	readonly serviceFolders: readonly string[];
}

const TEMPLATE_FOLDERS = Object.keys(ROJO_TEMPLATE_NODES);

const isScript = (name: string): boolean =>
	new RojoFile(name, SyncRules.DEFAULT).kind === "script";

const isRojoScript = (name: string): boolean => {
	const file = new RojoFile(name, SyncRules.DEFAULT);
	return file.kind === "script" && file.isSyncedByRojo;
};

const isModuleInit = (name: string): boolean => {
	const file = new RojoFile(name, SyncRules.DEFAULT);
	return file.isInit && file.isLuauModule;
};

const isCompiledScript = (name: string): boolean =>
	isScript(name) && !isRojoScript(name);

const isHiddenOrVendored = (name: string): boolean =>
	name.startsWith(".") || name === "node_modules";

export class CodeFinder {
	constructor(
		@FileSystemService private readonly fileReader: FileSystemService
	) {}

	async layoutOf(
		cwd: string,
		workspace: DetectedWorkspace
	): Promise<DirectoryLayout> {
		const codeFolders = await this.codeFoldersIn(cwd, [
			...workspace.packageDirs,
			...workspace.languages.flatMap(
				({ reservedFolders }) => reservedFolders
			),
		]);
		const holdsModule = await Promise.all(
			codeFolders.map((folder) =>
				this.holdsModule(path.join(cwd, folder))
			)
		);
		const rootScripts = (await this.entriesOf(cwd))
			.filter(
				([name, type]) =>
					isFileType(type) &&
					!isHiddenOrVendored(name) &&
					isRojoScript(name)
			)
			.map(([name]) => name)
			.sort();
		const sourceFolders = codeFolders.includes(DEFAULT_SOURCE_PATH)
			? await this.luauFoldersIn(cwd, DEFAULT_SOURCE_PATH)
			: undefined;
		return {
			codeFolders,
			rootScripts,
			moduleFolders: codeFolders.filter((_, at) => holdsModule[at]),
			templateFolders: CodeFinder.templateFoldersOf(sourceFolders),
			serviceFolders: await this.serviceFoldersIn(
				cwd,
				sourceFolders ? DEFAULT_SOURCE_PATH : ".",
				sourceFolders ??
					(rootScripts.length > 0 ? undefined : codeFolders)
			),
		};
	}

	private async holdsModule(dir: string): Promise<boolean> {
		const entries = await this.entriesOf(dir);
		return entries.some(
			([name, type]) => isFileType(type) && isModuleInit(name)
		);
	}

	private async luauFoldersIn(
		cwd: string,
		folder: string
	): Promise<string[] | undefined> {
		const source = path.join(cwd, folder);
		if (await this.holdsCode(source, isCompiledScript)) return undefined;
		const entries = await this.entriesOf(source);
		const visible = entries.filter(([name]) => !isHiddenOrVendored(name));
		if (visible.some(([name, type]) => isFileType(type) && isScript(name)))
			return undefined;
		const folders = visible
			.filter(([, type]) => isDirectoryType(type))
			.map(([name]) => name);
		const holding = await Promise.all(
			folders.map((name) => this.holdsCode(path.join(source, name)))
		);
		return folders.filter((_, at) => holding[at]).sort();
	}

	private async serviceFoldersIn(
		cwd: string,
		folder: string,
		code: readonly string[] | undefined
	): Promise<string[]> {
		const withCode = (code ?? []).filter(isRoutedService);
		const services =
			withCode.length > 0
				? [
						...withCode,
						...(await this.assetServicesIn(cwd, folder, withCode)),
					].sort()
				: [];
		const compiled = await Promise.all(
			services.map((service) =>
				this.holdsCode(
					path.join(cwd, folder, service),
					isCompiledScript
				)
			)
		);
		if (compiled.some(Boolean)) return [];
		const found: string[] = [];
		for (const service of services) {
			const containers =
				service === "StarterPlayer"
					? await this.luauFoldersIn(cwd, joinPosix(folder, service))
					: undefined;
			if (service !== "StarterPlayer") {
				found.push(joinPosix(folder, service));
				continue;
			}
			if (
				!containers?.length ||
				!containers.every((name) =>
					isPlayerScriptContainer([service, name])
				)
			)
				return [];
			found.push(
				...containers.map((name) => joinPosix(folder, service, name))
			);
		}
		return found;
	}

	private async assetServicesIn(
		cwd: string,
		folder: string,
		withCode: readonly string[]
	): Promise<string[]> {
		const folders = (await this.entriesOf(path.join(cwd, folder)))
			.filter(
				([name, type]) =>
					isDirectoryType(type) &&
					name !== "StarterPlayer" &&
					isRoutedService(name) &&
					!withCode.includes(name)
			)
			.map(([name]) => name);
		const filled = await Promise.all(
			folders.map(async (name) =>
				(await this.entriesOf(path.join(cwd, folder, name))).some(
					([entry]) => !isHiddenOrVendored(entry)
				)
			)
		);
		return folders.filter((_, at) => filled[at]).sort();
	}

	private static templateFoldersOf(
		code: readonly string[] | undefined
	): string[] {
		if (
			code === undefined ||
			code.length === 0 ||
			!code.every((name) => TEMPLATE_FOLDERS.includes(name.toLowerCase()))
		)
			return [];
		return TEMPLATE_FOLDERS.flatMap((template) =>
			code
				.filter((name) => name.toLowerCase() === template)
				.map((name) => joinPosix(DEFAULT_SOURCE_PATH, name))
		);
	}

	private async entriesOf(dir: string): Promise<[string, FileType][]> {
		try {
			return await this.fileReader.readDirectory(dir);
		} catch {
			return [];
		}
	}

	async holdsCode(dir: string, script = isScript): Promise<boolean> {
		const entries = await this.entriesOf(dir);
		const visible = entries.filter(([name]) => !isHiddenOrVendored(name));
		if (visible.some(([name, type]) => isFileType(type) && script(name)))
			return true;
		for (const [name, type] of visible)
			if (
				isDirectoryType(type) &&
				(await this.holdsCode(path.join(dir, name), script))
			)
				return true;
		return false;
	}

	async keySpellings(
		cwd: string,
		dirs: readonly string[],
		keys: readonly string[],
		skipped: readonly string[] = [],
		ignored: readonly string[] = []
	): Promise<Map<string, string>> {
		const given = new Map(keys.map((key) => [key.toLowerCase(), key]));
		const counts = new Map<string, Map<string, number>>();
		const note = (token: string) => {
			const key = token.toLowerCase();
			if (!given.has(key)) return;
			const spelled = counts.get(key) ?? new Map<string, number>();
			spelled.set(token, (spelled.get(token) ?? 0) + 1);
			counts.set(key, spelled);
		};
		const visit = async (dir: string): Promise<void> => {
			for (const [name, type] of await this.entriesOf(dir)) {
				const relative = toPosix(
					path.relative(cwd, path.join(dir, name))
				);
				if (
					isHiddenOrVendored(name) ||
					skipped.includes(relative) ||
					ignoringGlob(relative, ignored) !== undefined
				)
					continue;
				const folder = isDirectoryType(type);
				for (const word of routeWordsOf(
					name,
					folder ? "folder" : "file"
				))
					note(word);
				if (folder) await visit(path.join(dir, name));
			}
		};
		for (const dir of dirs) await visit(path.join(cwd, dir));
		return new Map(
			[...counts].map(([key, spelled]) => {
				const most = Math.max(...spelled.values());
				const tied = [...spelled]
					.filter(([, count]) => count === most)
					.map(([spelling]) => spelling);
				const preferred = given.get(key)!;
				return [key, tied.includes(preferred) ? preferred : tied[0]];
			})
		);
	}

	async scriptSuffixKeys(
		cwd: string,
		dirs: readonly string[],
		routed: readonly string[],
		skipped: readonly string[],
		ignored: readonly string[]
	): Promise<Set<string>> {
		const found = new Set<string>();
		const visit = async (dir: string): Promise<void> => {
			for (const [name, type] of await this.entriesOf(dir)) {
				const relative = toPosix(
					path.relative(cwd, path.join(dir, name))
				);
				if (
					isHiddenOrVendored(name) ||
					skipped.includes(relative) ||
					ignoringGlob(relative, ignored) !== undefined
				)
					continue;
				if (isDirectoryType(type)) {
					if (!routed.includes(name))
						await visit(path.join(dir, name));
					continue;
				}
				const file = new RojoFile(name, SyncRules.DEFAULT);
				if (file.isLuau && file.scriptSuffix !== undefined)
					found.add(file.scriptSuffix);
			}
		};
		for (const dir of dirs) await visit(path.join(cwd, dir));
		return found;
	}

	async holdsNoInstances(dir: string): Promise<boolean> {
		let entries: [string, FileType][];
		try {
			entries = await this.fileReader.readDirectory(dir);
		} catch {
			return false;
		}
		return entries.every(([name, type]) => {
			if (isDirectoryType(type)) return false;
			const file = new RojoFile(name, SyncRules.DEFAULT);
			return file.kind === undefined && !file.isMeta;
		});
	}

	async codeOutside(
		cwd: string,
		held: readonly string[],
		excluded: readonly string[],
		folder = "."
	): Promise<string[]> {
		if (held.includes(".")) return [];
		const entries = await this.entriesOf(path.join(cwd, folder));
		const found: string[] = [];
		for (const [name, type] of entries) {
			const relative = joinPosix(folder, name);
			if (
				isHiddenOrVendored(name) ||
				[...held, ...excluded].some((dir) =>
					containsPosix(dir, relative)
				)
			)
				continue;
			if (isDirectoryType(type)) {
				if (held.some((dir) => containsPosix(relative, dir)))
					found.push(
						...(await this.codeOutside(
							cwd,
							held,
							excluded,
							relative
						))
					);
				else if (await this.holdsCode(path.join(cwd, relative)))
					found.push(relative);
			} else if (
				isFileType(type) &&
				isScript(name) &&
				(folder !== "." || !isCompiledScript(name))
			)
				found.push(relative);
		}
		return found.sort();
	}

	private async codeFoldersIn(
		cwd: string,
		excluded: readonly string[]
	): Promise<string[]> {
		const entries = await this.entriesOf(cwd);
		const candidates = entries
			.filter(
				([name, type]) =>
					isDirectoryType(type) &&
					!isHiddenOrVendored(name) &&
					!excluded.includes(name)
			)
			.map(([name]) => name);
		const holding = await Promise.all(
			candidates.map((name) => this.holdsCode(path.join(cwd, name)))
		);
		return candidates.filter((_, index) => holding[index]).sort();
	}
}
