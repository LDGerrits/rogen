import path from "path";
import { PathSet, samePath, stemOf, toPosix } from "../../../base/path.js";
import { listLimited } from "../../../base/strings.js";
import {
	Diagnostic,
	warningDiagnostic,
} from "../../../platform/diagnostics/diagnostic.js";
import {
	FileType,
	isDirectoryType,
	isFileType,
} from "../../../platform/file-system/file-system-service.js";
import { RojoFile } from "../../rojo/rojo.js";
import { MetaReplacement } from "../../toolchain/toolchain.js";
import { Placement } from "../placement.js";
import { CompiledLayout, isPlaceholder } from "../compiled-layout.js";
import { FileSystemService } from "../../../platform/file-system/file-system-service.js";

const LISTED_PATHS = 3;

/**
 * A compiled file's path with `.luau` read as `.lua`, since a processor may
 * write either.
 */
const compiledKey = (file: string): string => file.replace(/\.luau$/, ".lua");

interface EmittedTops {
	readonly paths: readonly string[];
	readonly synced: boolean;
}

interface CompiledPathRun {
	readonly placement: Placement;
	readonly compiledPath: string;
	readonly emittedTops: ReadonlyMap<string, EmittedTops>;
}

export class CompiledPathCheck {
	constructor(
		@FileSystemService private readonly fileSystemService: FileSystemService
	) {}

	async check(placement: Placement): Promise<Diagnostic[]> {
		const compiledPath = placement.layout.compiled.folder;
		if (compiledPath === undefined) return [];
		const run: CompiledPathRun = {
			placement,
			compiledPath,
			emittedTops: await this.emittedTops(placement),
		};
		return [
			...(await this.nothingEmitted(run)),
			...(await this.metaNotSynced(run)),
			...(await this.dataFileConverted(run)),
			...(await this.orphanCompiledFiles(run)),
			...(await this.placeholdersLeft(run)),
		];
	}

	private async placeholdersLeft({
		placement: { config, layout, files },
		compiledPath,
		emittedTops,
	}: CompiledPathRun): Promise<Diagnostic[]> {
		const left: { source: string; emitted: string }[] = [];
		for (const { entry } of files) {
			if (!emittedTops.get(entry.sourcePath)?.synced) continue;
			const emitted = layout.emittedPath(entry.source);
			if (
				(await this.fileSystemService.isFile(emitted)) &&
				isPlaceholder(await this.fileSystemService.readFile(emitted))
			)
				left.push({ source: entry.source, emitted });
		}
		if (left.length === 0) return [];

		let lastEmitted = -Infinity;
		for (const file of await this.filesUnder(compiledPath, true))
			if (!isPlaceholder(await this.fileSystemService.readFile(file)))
				lastEmitted = Math.max(
					lastEmitted,
					await this.fileSystemService.lastModified(file)
				);
		const passedOver: string[] = [];
		for (const { source, emitted } of left)
			if (
				(await this.fileSystemService.lastModified(source)) <
				lastEmitted
			)
				passedOver.push(layout.relativeToProject(emitted));
		if (passedOver.length === 0) return [];

		const many = passedOver.length > 1;
		return [
			warningDiagnostic(
				"output.placeholderLeft",
				{ resource: config.projectFile },
				`${listLimited(passedOver, LISTED_PATHS)} still ${many ? "hold Rogen's placeholders" : "holds Rogen's placeholder"}, though files were compiled after ${many ? "their sources" : "its source"} last changed. If your compiler or processor leaves ${many ? "the sources out, add them" : "the source out, add it"} to globIgnorePaths.`
			),
		];
	}

	private async emittedTops({
		config,
		layout,
	}: Placement): Promise<ReadonlyMap<string, EmittedTops>> {
		const tops = new Map<string, EmittedTops>();
		for (const sourcePath of config.sourcePaths) {
			const paths = await this.topLevelEmitted(sourcePath, layout);
			tops.set(sourcePath, {
				paths,
				synced: await this.anyEmitted(paths),
			});
		}
		return tops;
	}

	private async nothingEmitted({
		placement: { config, layout },
		compiledPath,
		emittedTops,
	}: CompiledPathRun): Promise<Diagnostic[]> {
		const shown = (target: string) =>
			layout.relativeToProject(target) || ".";
		const warnings: Diagnostic[] = [];

		if (
			!(await this.fileSystemService.isDirectory(compiledPath)) &&
			[...emittedTops.values()].some(({ paths }) => paths.length > 0)
		)
			return [
				warningDiagnostic(
					"output.nothingEmitted",
					{ resource: compiledPath },
					`the compiled path "${shown(compiledPath)}" doesn't exist yet. Run your compiler or processor first.`
				),
			];

		for (const sourcePath of config.sourcePaths) {
			const tops = emittedTops.get(sourcePath);
			if (!tops || tops.paths.length === 0 || tops.synced) continue;
			const emitted = tops.paths;

			const expected = layout.compiled.of(sourcePath);
			const found = await this.findShifted(compiledPath, emitted[0]);
			const nearest = found
				? undefined
				: await this.nearestExistingAncestor(expected);
			const hint = found
				? `Found "${shown(found)}" — is the output of your compiler or processor rooted differently?`
				: nearest
					? `The nearest path that exists is "${shown(nearest)}" — has your compiler or processor run?`
					: "Has your compiler or processor run?";
			warnings.push(
				warningDiagnostic(
					"output.nothingEmitted",
					{ resource: sourcePath },
					`source path "${shown(sourcePath)}" has no output under "${shown(expected)}". ${hint}`
				)
			);
		}
		return warnings;
	}

	private static isMetaOfMount(
		meta: string,
		{ config, tree }: Placement
	): boolean {
		return tree.mounts.all.some(
			({ path: mounted }) =>
				samePath(path.dirname(mounted), path.dirname(meta)) &&
				RojoFile.at(
					toPosix(mounted),
					config.syncRules
				).metaFiles.includes(path.basename(meta))
		);
	}

	private async metaNotSynced({
		placement,
		compiledPath,
		emittedTops,
	}: CompiledPathRun): Promise<Diagnostic[]> {
		const { config, layout } = placement;
		const unclaimed = new Set(
			placement.unclaimedMeta().map(({ path }) => path)
		);
		const replacements = layout.metaReplacements;

		const missing: string[] = [];
		let conversion: MetaReplacement | undefined;

		for (const { sourcePath, file: source } of placement.metaFiles) {
			if (!emittedTops.get(sourcePath)?.synced) continue;
			if (unclaimed.has(toPosix(source))) continue;
			if (CompiledPathCheck.isMetaOfMount(source, placement)) continue;
			const emitted = layout.emittedPath(source);
			if (await this.fileSystemService.exists(emitted)) continue;
			missing.push(toPosix(source));
			const replacement = await this.replacementAt(
				emitted.slice(
					0,
					-(
						emitted.endsWith(RojoFile.META_SUFFIX_JSONC)
							? RojoFile.META_SUFFIX_JSONC
							: RojoFile.META_SUFFIX
					).length
				),
				replacements
			);
			if (replacement) conversion ??= replacement;
		}
		if (missing.length === 0) return [];

		const cause = conversion
			? `${conversion.note} Copy the .meta.json files into the compiled path after it runs.`
			: "Have the compiler or processor copy .meta.json files into its output.";
		return [
			warningDiagnostic(
				"output.metaNotSynced",
				{ resource: config.projectFile },
				`${missing.length} meta ${missing.length === 1 ? "file has" : "files have"} no copy under "${layout.relativeToProject(compiledPath) || "."}" (${listLimited(missing, LISTED_PATHS)}). ${cause}`
			),
		];
	}

	private async dataFileConverted({
		placement,
		compiledPath,
		emittedTops,
	}: CompiledPathRun): Promise<Diagnostic[]> {
		const { config, layout, files } = placement;
		const replacements = layout.dataReplacements;
		if (replacements.length === 0) return [];
		const converted: {
			source: string;
			found: string;
			note: string;
		}[] = [];
		for (const { entry } of files) {
			if (entry.kind !== "data") continue;
			if (!emittedTops.get(entry.sourcePath)?.synced) continue;

			const expected = layout.emittedPath(
				path.join(entry.sourcePath, entry.relativePath)
			);
			if (await this.fileSystemService.exists(expected)) continue;
			const base = stemOf(expected);
			const replacement = await this.replacementAt(base, replacements);
			if (replacement)
				converted.push({
					source: entry.source,
					found: `${base}${replacement.suffix}`,
					note: replacement.note,
				});
		}
		if (converted.length === 0) return [];

		const shown = (target: string) => layout.relativeToProject(target);
		const [{ note }] = converted;
		const many = converted.length > 1;
		const listed = listLimited(
			converted.map(
				({ source, found }) =>
					`${layout.relativeToProject(source)} -> ${shown(found)}`
			),
			LISTED_PATHS
		);
		return [
			warningDiagnostic(
				"output.dataFileConverted",
				{ resource: config.projectFile },
				`${converted.length} data ${many ? "files became Lua modules" : "file became a Lua module"} under "${shown(compiledPath) || "."}" (${listed}). ${note} Copy them there unchanged after it runs, or require them as modules.`
			),
		];
	}

	private async orphanCompiledFiles({
		placement: { config, layout, tree },
		emittedTops,
	}: CompiledPathRun): Promise<Diagnostic[]> {
		const orphans = new Map<string, string[]>();
		for (const sourcePath of config.sourcePaths) {
			if (!emittedTops.get(sourcePath)?.synced) continue;
			const compiledDir = layout.compiled.of(sourcePath);
			const made = await this.madeBy(sourcePath, layout);
			for (const file of await this.filesUnder(compiledDir, true)) {
				if (
					made.has(compiledKey(file)) ||
					layout.isCacheFile(file) ||
					tree.mounts.covering(file)
				)
					continue;
				if (
					!RojoFile.at(toPosix(file), config.syncRules).isSyncedByRojo
				)
					continue;
				const dir = path.dirname(file);
				orphans.set(dir, [...(orphans.get(dir) ?? []), file]);
			}
		}

		return [...orphans].map(([dir, files]) => {
			const shown = files.map((file) => layout.relativeToProject(file));
			const many = files.length > 1;
			return warningDiagnostic(
				"compiled.orphan",
				{ resource: dir },
				`${listLimited(shown, LISTED_PATHS)} ${many ? "are" : "is"} in the compiled path and no source file makes ${many ? "them" : "it"}. Delete ${many ? "them" : "it"}, or compile again from a clean folder.`
			);
		});
	}

	private async madeBy(
		sourcePath: string,
		layout: CompiledLayout
	): Promise<PathSet> {
		const made: string[] = [];
		for (const source of await this.filesUnder(sourcePath, false)) {
			if (!layout.compiles(source)) continue;
			const emitted = layout.emittedPath(source);
			made.push(compiledKey(emitted));
			for (const { suffix } of layout.dataReplacements)
				made.push(compiledKey(`${stemOf(emitted)}${suffix}`));
			for (const { suffix } of layout.metaReplacements)
				for (const metaSuffix of [
					RojoFile.META_SUFFIX,
					RojoFile.META_SUFFIX_JSONC,
				])
					if (emitted.endsWith(metaSuffix))
						made.push(
							compiledKey(
								`${emitted.slice(0, -metaSuffix.length)}${suffix}`
							)
						);
		}
		return new PathSet(made);
	}

	private async filesUnder(
		dir: string,
		skipHidden: boolean
	): Promise<string[]> {
		const files: string[] = [];
		for (const [name, type] of await this.fileSystemService.readDirectory(
			dir
		)) {
			if (skipHidden && name.startsWith(".")) continue;
			const child = path.join(dir, name);
			if ((type & FileType.SymbolicLink) !== 0) continue;
			if (isDirectoryType(type))
				files.push(...(await this.filesUnder(child, skipHidden)));
			else if (isFileType(type)) files.push(child);
		}
		return files;
	}

	private async replacementAt<T extends { readonly suffix: string }>(
		stem: string,
		replacements: readonly T[]
	): Promise<T | undefined> {
		for (const replacement of replacements)
			if (
				await this.fileSystemService.exists(
					`${stem}${replacement.suffix}`
				)
			)
				return replacement;
		return undefined;
	}

	private async topLevelEmitted(
		sourcePath: string,
		layout: CompiledLayout
	): Promise<string[]> {
		if (!(await this.fileSystemService.isDirectory(sourcePath))) return [];
		return (await this.fileSystemService.readDirectory(sourcePath))
			.filter(([name]) => !name.startsWith("."))
			.map(([name, type]) =>
				isDirectoryType(type)
					? layout.compiled.of(path.join(sourcePath, name))
					: layout.emittedPath(path.join(sourcePath, name))
			);
	}

	private async anyEmitted(paths: readonly string[]): Promise<boolean> {
		for (const target of paths) {
			const files = (await this.fileSystemService.isFile(target))
				? [target]
				: (await this.fileSystemService.isDirectory(target))
					? await this.filesUnder(target, false)
					: [];
			for (const file of files)
				if (!isPlaceholder(await this.fileSystemService.readFile(file)))
					return true;
		}
		return false;
	}

	private async findShifted(
		compiledPath: string,
		emitted: string
	): Promise<string | undefined> {
		const segments = path.relative(compiledPath, emitted).split(path.sep);
		const candidates = segments
			.slice(1)
			.map((_, index) =>
				path.join(compiledPath, ...segments.slice(index + 1))
			);

		for (const [name, type] of await this.fileSystemService.readDirectory(
			compiledPath
		))
			if (isDirectoryType(type))
				candidates.push(path.join(compiledPath, name, ...segments));

		for (const candidate of candidates)
			if (await this.fileSystemService.exists(candidate))
				return candidate;
		return undefined;
	}

	private async nearestExistingAncestor(
		target: string
	): Promise<string | undefined> {
		if (await this.fileSystemService.exists(target)) return undefined;
		let dir = path.dirname(target);
		while (!(await this.fileSystemService.exists(dir)))
			dir = path.dirname(dir);
		return dir;
	}
}
