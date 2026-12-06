import path from "path";
import { parse } from "../../base/jsonc.js";
import { isObject } from "../../base/objects.js";
import { normalizeDir, samePath, selfAndAncestors } from "../../base/path.js";
import {
	FileSystemService,
	FileType,
	isDirectoryType,
	isFileType,
} from "../../platform/file-system/file-system-service.js";
import {
	CompiledFolder,
	Compiler,
	CompilerScope,
	Language,
	LanguageCopy,
	LanguageDetector,
	Mount,
	PackageManager,
	SyncTool,
} from "./toolchain.js";
import { Tsconfig } from "./tsconfig.js";

const TSCONFIG = "tsconfig.json";
const PACKAGE_JSON = "package.json";
const DEFAULT_OUT_DIR = "out";
const COMPILER_PACKAGE = "roblox-ts";
const DEPENDENCY_FIELDS = [
	"dependencies",
	"devDependencies",
	"peerDependencies",
	"optionalDependencies",
] as const;
const MAX_CODE_DEPTH = 16;
const INCLUDE_DIR = "include";
const RUNTIME_LIB = "RuntimeLib.lua";
const INCLUDE_LANDING = "ReplicatedStorage/rbxts_include";
const SCOPES = ["@rbxts", "@flamework", "@rbxts-js"] as const;
const ALWAYS_MOUNTED_SCOPES: readonly string[] = ["@rbxts"];

const scopePath = (scope: string) => `node_modules/${scope}`;
const scopeLanding = (scope: string) =>
	`${INCLUDE_LANDING}/${scopePath(scope)}`;

export interface RobloxTsFacts {
	readonly outDir?: string;
	readonly sourcePath?: string;
	readonly rbxtsScopes?: readonly string[];
	readonly watchScript?: boolean;
}

interface Manifest {
	readonly watchScript: boolean;
	readonly compiles: boolean;
}

interface TsconfigFacts {
	readonly outDir: string;
	readonly sourcePath?: string;
}

const firstSegment = (dir: string): string =>
	dir.split(/[\\/]/).find((segment) => segment !== "" && segment !== ".") ??
	dir;

const COMPILED_EXTENSION = /\.tsx?$/i;
const DECLARATION_FILE = /\.d\.ts$/i;

/** roblox-ts names a file `init` when the name's first dot part is `index`. */
const INDEX_FILE = /(?<=^|[\\/])index(?=\.[^\\/]*$)/;

export class RobloxTsCompiler implements Compiler {
	static readonly SYNC_TOOL: SyncTool = {
		id: "roblox-ts",
		emittedPath: (source) =>
			COMPILED_EXTENSION.test(source)
				? source
						.replace(COMPILED_EXTENSION, ".luau")
						.replace(INDEX_FILE, "init")
				: source,
		readsOnly: (source) => DECLARATION_FILE.test(source),
		initName: "index",
		runtimeFolder: INCLUDE_DIR,
		cacheFiles: ["rbxts.copyfiles.json"],
	};

	readonly name = "roblox-ts";

	constructor(private readonly facts: RobloxTsFacts) {}

	get compileCommand(): string {
		return this.facts.watchScript ? "npm run watch" : "npx rbxtsc -w";
	}

	get outDir(): string {
		return this.facts.outDir ?? DEFAULT_OUT_DIR;
	}
}

export class RobloxTs implements Language {
	readonly id = "roblox-ts";
	readonly copy: LanguageCopy = {
		label: "roblox-ts",
		detectedHint: "found tsconfig.json and roblox-ts",
	};
	readonly extension = "ts";
	readonly compiler: RobloxTsCompiler;
	readonly sharedName = "shared";
	readonly reservedFolders: readonly string[];

	constructor(
		private readonly facts: RobloxTsFacts,
		readonly present: boolean
	) {
		this.compiler = new RobloxTsCompiler(facts);
		this.reservedFolders = [
			INCLUDE_DIR,
			...(facts.outDir ? [firstSegment(facts.outDir)] : []),
		];
	}

	scaffolded(): RobloxTs {
		return new RobloxTs(
			{
				...this.facts,
				watchScript: true,
			},
			true
		);
	}

	featureName(word: string): string {
		return word;
	}

	routeKey(id: string): string {
		return id;
	}

	configuredSourcePath(): string | undefined {
		const { sourcePath } = this.facts;
		return sourcePath === undefined ? undefined : normalizeDir(sourcePath);
	}

	mounts(): Mount[] {
		const { rbxtsScopes = [] } = this.facts;
		return [
			{ path: INCLUDE_DIR, landing: INCLUDE_LANDING },
			...SCOPES.filter(
				(scope) =>
					ALWAYS_MOUNTED_SCOPES.includes(scope) ||
					rbxtsScopes.includes(scope)
			).map((scope) => ({
				path: scopePath(scope),
				landing: scopeLanding(scope),
			})),
		];
	}
}

export class RobloxTsDetector implements LanguageDetector {
	constructor(
		@FileSystemService private readonly fileSystemService: FileSystemService
	) {}

	async detect(cwd: string): Promise<RobloxTs> {
		const has = (...segments: string[]) =>
			this.fileSystemService.exists(path.join(cwd, ...segments));
		const [hasTsconfig, installed, compilerFiles, manifest] =
			await Promise.all([
				has(TSCONFIG),
				Promise.all(
					SCOPES.map(async (scope) =>
						(await has("node_modules", scope)) ? scope : undefined
					)
				),
				Promise.all([
					has("node_modules", COMPILER_PACKAGE),
					has(INCLUDE_DIR, RUNTIME_LIB),
				]).then((found) => found.includes(true)),
				this.readManifest(path.join(cwd, PACKAGE_JSON)),
			]);
		const { watchScript } = manifest;
		const tsconfig = hasTsconfig
			? await this.readTsconfig(cwd, path.join(cwd, TSCONFIG))
			: undefined;
		const root = path.resolve(cwd, tsconfig?.sourcePath ?? ".");
		const code = tsconfig
			? await this.countCode(
					root,
					root === cwd
						? new Set([
								INCLUDE_DIR,
								firstSegment(tsconfig.outDir),
								...PackageManager.PRIORITY.flatMap(
									({ installedDirs }) => installedDirs
								),
							])
						: new Set()
				)
			: undefined;
		return new RobloxTs(
			{
				rbxtsScopes: installed.filter((scope) => scope !== undefined),
				...(watchScript && { watchScript }),
				...(tsconfig && {
					outDir: tsconfig.outDir,
					...(tsconfig.sourcePath && {
						sourcePath: tsconfig.sourcePath,
					}),
				}),
			},
			code !== undefined &&
				(code.typescript > code.luau ||
					((compilerFiles || manifest.compiles) &&
						(code.typescript > 0 || code.luau === 0)))
		);
	}

	// A roblox-ts installed globally leaves no sign in the project but its
	// TypeScript sources, and a Luau package keeps a tsconfig.json for the
	// typings it ships, so the code under the source folder says which it is.
	private async countCode(
		folder: string,
		skipped: ReadonlySet<string>,
		depth = 0
	): Promise<{ typescript: number; luau: number }> {
		const counts = { typescript: 0, luau: 0 };
		if (depth > MAX_CODE_DEPTH) return counts;
		const entries = await this.fileSystemService
			.readDirectory(folder)
			.catch((): [string, FileType][] => []);
		for (const [name, type] of entries) {
			if (isFileType(type)) {
				if (/\.tsx?$/i.test(name) && !/\.d\.ts$/i.test(name))
					counts.typescript++;
				else if (/\.luau?$/i.test(name)) counts.luau++;
			} else if (
				isDirectoryType(type) &&
				name !== "node_modules" &&
				!name.startsWith(".") &&
				!skipped.has(name)
			) {
				const inside = await this.countCode(
					path.join(folder, name),
					new Set(),
					depth + 1
				);
				counts.typescript += inside.typescript;
				counts.luau += inside.luau;
			}
		}
		return counts;
	}

	private async readManifest(file: string): Promise<Manifest> {
		const none = { watchScript: false, compiles: false };
		if (!(await this.fileSystemService.exists(file))) return none;
		try {
			const parsed = parse(await this.fileSystemService.readFile(file));
			if (parsed.isErr() || !isObject(parsed.value)) return none;
			const manifest = parsed.value;
			const scripts = isObject(manifest.scripts) ? manifest.scripts : {};
			return {
				watchScript: typeof scripts.watch === "string",
				compiles:
					DEPENDENCY_FIELDS.some(
						(field) =>
							isObject(manifest[field]) &&
							COMPILER_PACKAGE in manifest[field]
					) ||
					Object.values(scripts).some(
						(script) =>
							typeof script === "string" &&
							/\brbxtsc\b/.test(script)
					),
			};
		} catch {
			return none;
		}
	}

	private async readTsconfig(
		cwd: string,
		file: string
	): Promise<TsconfigFacts> {
		const tsconfig = await Tsconfig.read(this.fileSystemService, file);
		const option = (key: string): string | undefined => {
			const found = tsconfig?.compilerOption(key);
			if (found === undefined) return undefined;
			const { value, dir } = found;
			return dir === cwd || path.isAbsolute(value)
				? value
				: normalizeDir(path.relative(cwd, path.resolve(dir, value)));
		};
		const sourcePath = option("rootDir");
		return {
			outDir: option("outDir") ?? DEFAULT_OUT_DIR,
			...(sourcePath && { sourcePath }),
		};
	}
}

const TSCONFIG_NAME = /^tsconfig(\..+)?\.json$/i;

/** The tsconfig whose outDir is a place's compiled path says what it compiles. */
export class RobloxTsScopeReader {
	constructor(
		@FileSystemService private readonly fileSystemService: FileSystemService
	) {}

	async scopeOf({
		folder,
		projectDir,
	}: CompiledFolder): Promise<CompilerScope> {
		if (folder === undefined) return CompilerScope.ALL;
		let writing: { tsconfig: Tsconfig; file: string }[] = [];
		for (const dir of selfAndAncestors(projectDir)) {
			writing = await this.writing(dir, folder);
			if (writing.length > 0) break;
		}
		if (writing.length !== 1) return CompilerScope.ALL;
		const [{ tsconfig, file }] = writing;
		const includes = tsconfig.includes(file);
		return new CompilerScope(
			(source) =>
				!COMPILED_EXTENSION.test(source) ||
				DECLARATION_FILE.test(source) ||
				includes(source),
			tsconfig.files
		);
	}

	private async writing(
		dir: string,
		folder: string
	): Promise<{ tsconfig: Tsconfig; file: string }[]> {
		const writing: { tsconfig: Tsconfig; file: string }[] = [];
		const entries = await this.fileSystemService
			.readDirectory(dir)
			.catch((): [string, FileType][] => []);
		for (const [name, type] of entries) {
			if (!isFileType(type) || !TSCONFIG_NAME.test(name)) continue;
			const file = path.join(dir, name);
			const tsconfig = await Tsconfig.read(this.fileSystemService, file);
			const outDir =
				tsconfig?.resolvedOption("outDir") ??
				path.join(dir, DEFAULT_OUT_DIR);
			if (tsconfig && samePath(outDir, folder))
				writing.push({ tsconfig, file });
		}
		return writing;
	}
}
