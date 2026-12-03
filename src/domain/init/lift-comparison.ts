import path from "path";
import { joinedWithOr } from "../../base/strings.js";
import { ignoresPathCase } from "../../base/platform.js";
import { toPosix } from "../../base/path.js";
import { LandedFile, Landings } from "../write/write-service.js";
import { PlannedMove } from "./project-migration.js";

const CODE_CLASSES: Readonly<Record<string, "module" | "script">> = {
	ModuleScript: "module",
	Script: "script",
	LocalScript: "script",
};

const META_FILE = /\.meta\.json$/;
const PROJECT_FILE = /\.project\.json$/;

interface SourcemapNode {
	readonly name: string;
	readonly className: string;
	readonly filePaths?: readonly string[];
	readonly children?: readonly SourcemapNode[];
}

interface RojoPlacement {
	readonly source: string;
	readonly instancePath: readonly string[];
	readonly className: string;
}

function isSourcemapNode(value: unknown): value is SourcemapNode {
	const node = value as SourcemapNode | null;
	return (
		typeof node === "object" &&
		node !== null &&
		typeof node.name === "string" &&
		typeof node.className === "string" &&
		(node.filePaths === undefined || Array.isArray(node.filePaths)) &&
		(node.children === undefined || Array.isArray(node.children))
	);
}

const keyOf = (file: string): string =>
	ignoresPathCase ? file.toLowerCase() : file;

const placeKey = (source: string, instancePath: readonly string[]): string =>
	`${keyOf(source)}\0${instancePath.join("/")}`;

function tally(
	files: readonly {
		readonly source: string;
		readonly instancePath: readonly string[];
	}[]
): Map<string, number> {
	const counted = new Map<string, number>();
	for (const { source, instancePath } of files) {
		const key = placeKey(source, instancePath);
		counted.set(key, (counted.get(key) ?? 0) + 1);
	}
	return counted;
}

const named = (instancePath: readonly string[]): string =>
	instancePath.join("/");

/**
 * Compares what Rojo builds from a project file, read from its sourcemap, with
 * what a lifted config would put in the game. Each file Rojo reads must land
 * at the instance Rojo gave it, and each file the written project places must be
 * one Rojo read. A nested project file makes one instance of its folder, so
 * only the project file is compared, not the files its tree reads.
 */
export class LiftComparison {
	private constructor(
		private readonly directory: string,
		private readonly rojo: readonly RojoPlacement[],
		private readonly inProjects: ReadonlySet<string>,
		private readonly narrowed: readonly string[]
	) {}

	/**
	 * The files Rojo reads, at the paths the plan's renames give them. A file
	 * that Rojo also puts outside a `narrowed` node, which the plan warned it
	 * narrows, is put only there on purpose.
	 */
	static of(
		sourcemap: string,
		directory: string,
		moves: readonly PlannedMove[],
		narrowed: readonly string[] = []
	): LiftComparison | undefined {
		let root: unknown;
		try {
			root = JSON.parse(sourcemap);
		} catch {
			return undefined;
		}
		if (!isSourcemapNode(root)) return undefined;
		const renamed = (file: string): string =>
			moves.reduce((current, { from, to }) => {
				const [now, before] = [current, from].map(keyOf);
				return now === before || now.startsWith(`${before}/`)
					? to + current.slice(from.length)
					: current;
			}, file);
		const found: RojoPlacement[] = [];
		const inProjects = new Set<string>();
		const at = (file: string) =>
			toPosix(path.resolve(directory, renamed(toPosix(file))));
		const walk = (
			node: SourcemapNode,
			instancePath: readonly string[],
			inProject: boolean
		): void => {
			const files = (node.filePaths ?? []).filter(
				(file) => !META_FILE.test(file)
			);
			const project = files.find((file) => PROJECT_FILE.test(file));
			for (const file of files)
				if (!inProject && (project === undefined || file === project))
					found.push({
						source: at(file),
						instancePath,
						className: node.className,
					});
				else inProjects.add(keyOf(at(file)));
			for (const child of node.children ?? [])
				walk(
					child,
					[...instancePath, child.name],
					inProject || project !== undefined
				);
		};
		for (const child of root.children ?? [])
			walk(child, [child.name], false);
		return new LiftComparison(directory, found, inProjects, narrowed);
	}

	get files(): string[] {
		return [...new Set(this.rojo.map(({ source }) => source))];
	}

	/**
	 * What differs, with the files Rojo read as `mounted` says they land, and
	 * the files the project file places as `placed` says.
	 */
	differences({ placed, mounted, unsure }: Landings): string[] {
		const unsureOf = new Set(unsure.map(keyOf));
		const wanted = tally(this.rojo);
		const landed = tally(mounted);
		const byFile = new Map<string, LandedFile[]>();
		for (const file of mounted)
			byFile.set(keyOf(file.source), [
				...(byFile.get(keyOf(file.source)) ?? []),
				file,
			]);
		const lines: string[] = [];
		const reported = new Set<string>();
		for (const rojo of this.rojo) {
			const key = placeKey(rojo.source, rojo.instancePath);
			const times = wanted.get(key);
			if (times === undefined) continue;
			wanted.delete(key);
			const line = this.difference(
				rojo,
				{ times, landed: landed.get(key) ?? 0 },
				byFile.get(keyOf(rojo.source)) ?? [],
				unsureOf.has(keyOf(rojo.source))
			);
			if (line) {
				lines.push(line);
				reported.add(keyOf(rojo.source));
			}
		}
		const read = new Set(
			this.rojo.map(({ source, instancePath }) =>
				placeKey(source, instancePath)
			)
		);
		for (const { source, instancePath } of placed)
			if (
				!read.has(placeKey(source, instancePath)) &&
				!reported.has(keyOf(source)) &&
				!this.inProjects.has(keyOf(source))
			)
				lines.push(
					`${named(instancePath)}: the lifted config puts ${this.shown(source)} here; Rojo doesn't.`
				);
		return lines;
	}

	private difference(
		{ source, instancePath, className }: RojoPlacement,
		count: { readonly times: number; readonly landed: number },
		at: readonly LandedFile[],
		unsure: boolean
	): string | undefined {
		const here = named(instancePath);
		const file = this.shown(source);
		if (count.landed < count.times && unsure) return undefined;
		if (this.isNarrowed(here) && this.isPlacedBeyondNarrowed(source))
			return undefined;
		const match = at.find((landed) => named(landed.instancePath) === here);
		if (!match)
			return at.length === 0
				? `${here}: Rojo puts ${file} here; the lifted config doesn't place it.`
				: `${here}: Rojo puts ${file} here; the lifted config puts it at ${joinedWithOr([...new Set(at.map((landed) => named(landed.instancePath)))])}.`;
		if (count.landed !== count.times)
			return `${here}: Rojo puts ${file} here ${count.times === 1 ? "once" : `${count.times} times`}; the lifted config puts it ${count.landed === 1 ? "once" : `${count.landed} times`}.`;
		const code = CODE_CLASSES[className];
		return code && match.code && code !== match.code
			? `${here}: Rojo makes ${file} a ${className}; the lifted config makes it ${match.code === "module" ? "a ModuleScript" : "a Script"}.`
			: undefined;
	}

	private isNarrowed(instance: string): boolean {
		return this.narrowed.some(
			(node) => instance === node || instance.startsWith(`${node}/`)
		);
	}

	private isPlacedBeyondNarrowed(source: string): boolean {
		return this.rojo.some(
			(rojo) =>
				keyOf(rojo.source) === keyOf(source) &&
				!this.isNarrowed(named(rojo.instancePath))
		);
	}

	private shown(source: string): string {
		return toPosix(path.relative(this.directory, source));
	}
}
