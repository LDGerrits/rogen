import path from "path";
import { parse } from "../../base/jsonc.js";
import { isObject } from "../../base/objects.js";
import { ancestors, toPosix } from "../../base/path.js";
import { ignoresPathCase } from "../../base/platform.js";
import { FileSystemService } from "../../platform/file-system/file-system-service.js";

const TSCONFIG = "tsconfig.json";
const MAX_EXTENDS_DEPTH = 10;
const CONFIG_DIR = "${configDir}";
const DEFAULT_EXCLUDE = ["node_modules", "bower_components", "jspm_packages"];

interface Link {
	readonly file: string;
	readonly value: unknown;
}

/** A tsconfig file with the files it extends, nearest first. */
export class Tsconfig {
	private constructor(private readonly chain: readonly Link[]) {}

	static async read(
		fileSystemService: FileSystemService,
		file: string
	): Promise<Tsconfig | undefined> {
		const chain = await readChain(fileSystemService, file);
		return chain.length === 0 ? undefined : new Tsconfig(chain);
	}

	get files(): readonly string[] {
		return this.chain.map(({ file }) => file);
	}

	/** A compiler option, with the folder of the file that sets it. */
	compilerOption(
		key: string
	): { readonly value: string; readonly dir: string } | undefined {
		for (const { file, value } of this.chain) {
			if (!isObject(value) || !isObject(value.compilerOptions)) continue;
			const option = value.compilerOptions[key];
			if (typeof option === "string" && option !== "")
				return { value: option, dir: path.dirname(file) };
		}
		return undefined;
	}

	resolvedOption(key: string): string | undefined {
		const option = this.compilerOption(key);
		return option && path.resolve(option.dir, option.value);
	}

	/** Whether the compiler reads the file, by `files`, `include` and `exclude`. */
	includes(
		file: string,
		caseInsensitive = ignoresPathCase
	): (source: string) => boolean {
		const flags = caseInsensitive ? "i" : "";
		const files = this.patterns("files");
		const include =
			this.patterns("include") ??
			(files ? [] : [path.join(path.dirname(file), "**/*")]);
		const outDir = this.resolvedOption("outDir");
		const exclude = this.patterns("exclude") ?? [
			...DEFAULT_EXCLUDE.map((name) =>
				path.join(path.dirname(file), name)
			),
			...(outDir ? [outDir] : []),
		];
		const listed = (files ?? []).map((each) =>
			wildcardRegExp(each, "", flags)
		);
		const included = include.map((each) =>
			wildcardRegExp(
				isFolderPattern(each) ? `${each}/**/*` : each,
				"",
				flags
			)
		);
		const excluded = exclude.map((each) =>
			wildcardRegExp(each, "(?:/.*)?", flags)
		);
		return (source) => {
			const posix = toPosix(source);
			return (
				listed.some((each) => each.test(posix)) ||
				(included.some((each) => each.test(posix)) &&
					!excluded.some((each) => each.test(posix)))
			);
		};
	}

	private patterns(key: string): string[] | undefined {
		const configDir = path.dirname(this.chain[0].file);
		for (const { file, value } of this.chain) {
			if (!isObject(value) || !Array.isArray(value[key])) continue;
			return value[key]
				.filter((each) => typeof each === "string")
				.map((each) =>
					each.startsWith(CONFIG_DIR)
						? path.join(configDir, each.slice(CONFIG_DIR.length))
						: path.resolve(path.dirname(file), each)
				);
		}
		return undefined;
	}
}

const isFolderPattern = (pattern: string): boolean => {
	const last = path.basename(pattern);
	return !/[*?]/.test(last) && path.extname(last) === "";
};

function wildcardRegExp(pattern: string, tail: string, flags: string): RegExp {
	let source = "";
	const posix = toPosix(pattern);
	for (let index = 0; index < posix.length; index++) {
		const char = posix[index];
		if (posix.startsWith("**/", index)) {
			source += "(?:[^/]+/)*";
			index += 2;
		} else if (
			posix.startsWith("/**", index) &&
			index + 3 === posix.length
		) {
			source += "(?:/.*)?";
			index += 2;
		} else if (char === "*") source += "[^/]*";
		else if (char === "?") source += "[^/]";
		else source += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
	}
	return new RegExp(`^${source}${tail}$`, flags);
}

async function readChain(
	fileSystemService: FileSystemService,
	file: string,
	seen: readonly string[] = []
): Promise<Link[]> {
	if (seen.includes(file) || seen.length >= MAX_EXTENDS_DEPTH) return [];
	let value: unknown;
	try {
		const parsed = parse(await fileSystemService.readFile(file));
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
		const parent = await resolveExtends(fileSystemService, file, specifier);
		if (parent)
			chain.push(
				...(await readChain(fileSystemService, parent, [...seen, file]))
			);
	}
	return chain;
}

async function resolveExtends(
	fileSystemService: FileSystemService,
	from: string,
	specifier: string
): Promise<string | undefined> {
	const relative = specifier.startsWith(".") || path.isAbsolute(specifier);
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
				(await fileSystemService.exists(candidate))
			)
				return candidate;
	}
	return undefined;
}
