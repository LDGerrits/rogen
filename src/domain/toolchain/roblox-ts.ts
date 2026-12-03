import path from "path";
import { parse } from "../../base/jsonc.js";
import { isObject } from "../../base/objects.js";
import { ancestors, normalizeDir } from "../../base/path.js";
import {
	FileSystemService,
	FileType,
	isDirectoryType,
	isFileType,
} from "../../platform/file-system/file-system-service.js";
import {
	Compiler,
	Language,
	LanguageCopy,
	LanguageDetector,
	Mount,
	PackageManager,
	SyncTool,
} from "./toolchain.js";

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
const MAX_EXTENDS_DEPTH = 10;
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

function compilerOption(tsconfig: unknown, key: string): string | undefined {
	if (!isObject(tsconfig) || !isObject(tsconfig.compilerOptions)) {
		return undefined;
	}
	const value = tsconfig.compilerOptions[key];
	return typeof value === "string" && value !== "" ? value : undefined;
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
		const chain = await this.readChain(file);
		const option = (key: string): string | undefined => {
			for (const { file: defined, value } of chain) {
				const found = compilerOption(value, key);
				if (found === undefined) continue;
				return path.dirname(defined) === cwd || path.isAbsolute(found)
					? found
					: normalizeDir(
							path.relative(
								cwd,
								path.resolve(path.dirname(defined), found)
							)
						);
			}
			return undefined;
		};
		const sourcePath = option("rootDir");
		return {
			outDir: option("outDir") ?? DEFAULT_OUT_DIR,
			...(sourcePath && { sourcePath }),
		};
	}

	private async readChain(
		file: string,
		seen: readonly string[] = []
	): Promise<{ file: string; value: unknown }[]> {
		if (seen.includes(file) || seen.length >= MAX_EXTENDS_DEPTH) return [];
		let value: unknown;
		try {
			const parsed = parse(await this.fileSystemService.readFile(file));
			if (parsed.isErr()) return [];
			value = parsed.value;
		} catch {
			return [];
		}
		const base = isObject(value) ? value.extends : undefined;
		const specifiers = (Array.isArray(base) ? base : [base])
			.filter((specifier) => typeof specifier === "string")
			.reverse();
		const chain = [{ file, value }];
		for (const specifier of specifiers) {
			const parent = await this.resolveExtends(file, specifier);
			if (parent)
				chain.push(...(await this.readChain(parent, [...seen, file])));
		}
		return chain;
	}

	private async resolveExtends(
		from: string,
		specifier: string
	): Promise<string | undefined> {
		const relative =
			specifier.startsWith(".") || path.isAbsolute(specifier);
		const bases = relative
			? [path.resolve(path.dirname(from), specifier)]
			: [...ancestors(from)].map((dir) =>
					path.join(dir, "node_modules", specifier)
				);
		for (const base of bases) {
			const candidates = [
				base,
				`${base}.json`,
				...(relative ? [] : [path.join(base, TSCONFIG)]),
			];
			for (const candidate of candidates)
				if (
					candidate.endsWith(".json") &&
					(await this.fileSystemService.exists(candidate))
				)
					return candidate;
		}
		return undefined;
	}
}
