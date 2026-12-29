import { Diagnostic } from "../../platform/diagnostics/diagnostic.js";
import path from "path";
import { compareByCodePoint } from "../../base/collections.js";
import { ignoringGlob, literalGlob } from "../../base/glob.js";
import { failureReason } from "../../base/errors.js";
import { parse } from "../../base/jsonc.js";
import { isObject, isSameJson } from "../../base/objects.js";
import { contains, toNative, toPosix } from "../../base/path.js";
import { errorDiagnostic } from "../../platform/diagnostics/diagnostic.js";
import { DiagnosticsError } from "../../platform/diagnostics/diagnostics-error.js";
import { Result, err, ok, tryWithAsync } from "../../base/result.js";
import {
	FileSystemService,
	isDirectoryType,
	isMissingPath,
} from "../../platform/file-system/file-system-service.js";
import { isSyncbackFileName } from "../config/config.js";
import {
	LISTABLE_CONTAINERS,
	instanceKey,
	rojoInfersClassName,
} from "../roblox/roblox.js";
import { RojoFile } from "../rojo/rojo.js";
import {
	RojoNode,
	RojoPath,
	RojoProjectFile,
	childNodes,
	rojoPathTarget,
} from "../rojo/rojo-project.js";
import { SyncRules } from "../rojo/sync-rules.js";
import { ProjectText } from "../rojo/project-text.js";
import { ServerMessage } from "../runner/rojo-server.js";
import { AddedPath } from "./added-instances.js";
import { instanceNameOf, instancePathIn } from "./reverse-router.js";
import { RefusedNode, RojoSyncback } from "./rojo-syncback.js";
import { SyncbackRequest, UnplacedInstance } from "./syncback.js";
import { GITKEEP, SyncbackLayout } from "./syncback-layout.js";
import { SyncbackMirror, foldedName } from "./syncback-mirror.js";
import { MIRROR, SyncbackStaging } from "./syncback-staging.js";
import { InstantiationService } from "../../platform/instantiation/instantiation-service.js";

/**
 * How far apart two writes must be for every file system to give them different
 * times; a copy younger than this when Rojo starts is compared byte for byte.
 */
const COARSEST_CLOCK_MS = 2000;

const COPY_BATCH = 256;

const MODEL = /\.rbxmx?$/;

const LEGACY_INIT = /^(init(?:\.[^.]+)?)\.lua$/;

export async function inBatches<T, U>(
	items: readonly T[],
	run: (item: T) => Promise<U>
): Promise<U[]> {
	const done: U[] = [];
	for (let at = 0; at < items.length; at += COPY_BATCH)
		done.push(
			...(await Promise.all(items.slice(at, at + COPY_BATCH).map(run)))
		);
	return done;
}

export interface Copied {
	readonly mirror: string;
	readonly target: string;
	readonly modified: number;
	readonly saved: number;
}

type CopySource = Pick<Copied, "mirror" | "target">;

export interface PlaceLayout {
	readonly instances: readonly {
		readonly names: readonly string[];
		readonly bytes: Uint8Array;
	}[];
	readonly others: readonly {
		readonly names: readonly string[];
		readonly className?: string;
	}[];
	readonly scripts: ReadonlySet<string>;
	/** The scripts Rojo can list in services, where the project has nothing. */
	readonly outside: readonly {
		readonly names: readonly string[];
		readonly bytes: Uint8Array;
	}[];
}

const PROBE = "probe";

interface ProbedService {
	readonly names: readonly string[];
	readonly at: string;
}

/** A path in the mirror after each folder it is in, the outermost first. */
const withFolders = (file: string): string[] =>
	file
		.split("/")
		.map((_, depth, names) => names.slice(0, depth + 1).join("/"));

const isAtOrBelow = (names: readonly string[], above: readonly string[]) =>
	above.every((name, depth) => names[depth] === name);

/** The class of what a file holds, unless it is a `.rbxm` or doesn't say. */
export function classNameOf(
	file: RojoFile,
	bytes: Uint8Array
): string | undefined {
	if (file.isText) return "StringValue";
	if (file.isCsv) return "LocalizationTable";
	const read = parse(Buffer.from(bytes).toString()).unwrapOr(undefined);
	if (!isObject(read)) return undefined;
	const className = read.className ?? read.ClassName;
	return typeof className === "string" ? className : undefined;
}

export interface MirrorRun {
	readonly copied: readonly Copied[];
	readonly started: number;
	readonly said: readonly ServerMessage[];
	readonly skipped: readonly UnplacedInstance[];
}

export class MirrorWorkspace {
	readonly file: string;
	readonly root: string;
	private readonly unread: readonly string[];
	private readonly unwritten: readonly string[];

	constructor(
		readonly request: SyncbackRequest,
		private readonly staging: SyncbackStaging,
		written: RojoProjectFile,
		readonly mirror: SyncbackMirror,
		readonly layout: SyncbackLayout,
		readonly diagnostics: readonly Diagnostic[],
		@FileSystemService
		private readonly fileSystemService: FileSystemService,
		@InstantiationService
		private readonly instantiationService: InstantiationService
	) {
		this.file = staging.file;
		this.root = staging.mirror;
		this.unread = written.globIgnorePaths ?? [];
		this.unwritten = MirrorWorkspace.ignorePathsOf(written);
	}

	/**
	 * The `ignorePaths` of the written file's `syncbackRules`, which Rogen
	 * applies itself, as Rojo would match them against the mirror's paths:
	 * unless `createIgnoreDirPaths` is false, a glob ending in `/**` also names
	 * its folder.
	 */
	private static ignorePathsOf({ syncbackRules }: RojoProjectFile): string[] {
		return (syncbackRules?.ignorePaths ?? []).flatMap((glob) =>
			syncbackRules?.createIgnoreDirPaths !== false &&
			glob.endsWith("/**")
				? [glob, glob.slice(0, -3)]
				: [glob]
		);
	}

	get trash(): string {
		return this.staging.trash;
	}

	keepTrash(): void {
		this.staging.keepTrash();
	}

	get keptByEarlierRuns(): readonly string[] {
		return this.staging.keptByEarlierRuns;
	}

	hold<T>(
		work: (signal: AbortSignal) => Promise<Result<T, Error>>
	): Promise<Result<T, Error>> {
		return this.staging.use(work);
	}

	async syncback(signal: AbortSignal): Promise<Result<MirrorRun, Error>> {
		const copied = await this.copy();
		const started = Date.now();
		const rojo = this.instantiationService.createInstance(
			RojoSyncback,
			this.request
		);
		const ran = await this.listSkippingRefusedYaml(rojo, copied, signal);
		if (ran.isErr()) return ran;
		const { said, refused } = ran.value;
		// With the old file gone, Rojo writes the file it lost as a new one.
		if (RojoSyncback.lostToCase(said)) {
			const again = await rojo.listOn(this.file, signal);
			if (again.isErr())
				return err(rojo.explain(again.error, this.layout, this.mirror));
		}
		const gone = this.goneTreeNode(said);
		if (gone) return err(rojo.refusal(gone, this.layout, this.mirror));
		await this.foldInitFiles(copied);
		return ok({
			copied,
			started,
			said,
			skipped: [...refused, ...RojoSyncback.skipped(said)],
		});
	}

	/**
	 * A node of the config's own `tree` with no `$path`, whose folder in the
	 * mirror Rojo removes: Rojo takes the folder for any other and removes it
	 * without a word, where it refuses the node of a project file.
	 */
	private goneTreeNode(
		said: readonly ServerMessage[]
	): RefusedNode | undefined {
		const { projectDir } = this.request.project;
		const removed = RojoSyncback.listed(said, projectDir)
			.filter(({ kind }) => kind === "remove")
			.map(({ file }) => toPosix(file));
		for (const [folder, instancePath] of this.mirror.treeFolders) {
			const at = toPosix(path.resolve(projectDir, MIRROR, folder));
			if (removed.includes(at))
				return {
					parent: instancePath[instancePath.length - 2],
					child: instancePath[instancePath.length - 1],
					path: instancePath,
				};
		}
		return undefined;
	}

	/**
	 * Rojo writes an edited folder script to `init.luau`, beside the `init.lua`
	 * it read, and reads `init.luau` first; the edit belongs in the old file.
	 */
	private async foldInitFiles(copied: readonly Copied[]): Promise<void> {
		const { fileSystemService, root } = this;
		const known = new Set(copied.map(({ mirror }) => mirror));
		for (const { mirror } of copied) {
			const stem = LEGACY_INIT.exec(path.posix.basename(mirror))?.[1];
			const staged = stem && `${path.posix.dirname(mirror)}/${stem}.luau`;
			if (
				staged &&
				!known.has(staged) &&
				(await fileSystemService.exists(path.join(root, staged)))
			)
				await fileSystemService.rename(
					path.join(root, staged),
					path.join(root, mirror),
					true
				);
		}
	}

	/**
	 * What the place holds, found by having Rojo write it into empty folders
	 * for each service of the project. The mirror lacks the scripts
	 * Rojo can't write there, such as the children of a script that is one
	 * file, or a module it writes as a meta file without its source. Rojo first
	 * only lists them, and writes them when one is wanted or outside the project.
	 */
	async placeLayout(
		signal: AbortSignal,
		isWanted: (
			names: readonly string[],
			scripts: ReadonlySet<string>
		) => boolean
	): Promise<Result<PlaceLayout | undefined, Error>> {
		const { tree } = this.mirror.file;
		const dir = path.join(path.dirname(this.root), PROBE);
		const mounts: (readonly string[])[] = [];
		const unknown: (readonly string[])[] = [];
		const scripts = new Set<string>();
		const probed = async (
			node: RojoNode,
			names: readonly string[]
		): Promise<RojoNode | undefined> => {
			const className =
				node.$className ??
				(rojoInfersClassName(names)
					? names[names.length - 1]
					: undefined);
			const made: RojoNode = {
				...(className !== undefined && { $className: className }),
			};
			if (node.$path === undefined) {
				for (const [name, child] of childNodes(node)) {
					const below = await probed(child, [...names, name]);
					if (below) made[name] = below;
				}
				return made;
			}
			const files = await this.standInFor(node.$path, className);
			if (!files) {
				unknown.push(names);
				return undefined;
			}
			const at = `${mounts.push(names) - 1}`;
			await this.fileSystemService.createDirectory(path.join(dir, at));
			for (const [name, text] of files) {
				await this.fileSystemService.writeFile(
					path.join(dir, at, name),
					text
				);
				if (RojoFile.INIT_FILES.has(name))
					scripts.add(instanceKey(names));
			}
			return { ...made, $path: at };
		};
		if (tree.$path !== undefined) return ok(undefined);
		const own: RojoNode = {
			...(await probed(tree, [])),
			$className: tree.$className,
		};
		if (mounts.length === 0) return ok(undefined);
		const reached = mounts.length;
		const file = path.join(dir, "probe.project.json");
		const rojo = this.instantiationService.createInstance(
			RojoSyncback,
			this.request
		);
		const listed = await this.listProbe(rojo, file, own, mounts, signal);
		const found = RojoSyncback.written(listed.unwrapOr([])).flatMap(
			(written) => {
				const [mount, ...below] = written.split("/");
				const container = mounts[Number(mount)];
				const name = below[below.length - 1];
				const made = RojoFile.at(written, SyncRules.DEFAULT);
				if (
					container === undefined ||
					name === undefined ||
					(made.kind === undefined && !RojoFile.isInitMeta(name))
				)
					return [];
				const isOutside = Number(mount) >= reached;
				const isScript = made.kind === "script";
				const folder = [...container, ...below.slice(0, -1)];
				const names =
					isScript && !made.isInit
						? [...folder, made.instanceName]
						: instancePathIn(folder, name);
				if (
					isOutside &&
					(!isScript ||
						unknown.some(
							(mounted) =>
								mounted.length > container.length &&
								isAtOrBelow(names, mounted)
						))
				)
					return [];
				if (isScript && made.isInit && !isOutside)
					scripts.add(instanceKey(names));
				return [{ written, names, made, isScript, isOutside }];
			}
		);
		const wrote = found.some(
			({ names, isOutside }) => isOutside || isWanted(names, scripts)
		)
			? await rojo.listOn(file, signal)
			: undefined;
		const instances: { names: string[]; bytes: Uint8Array }[] = [];
		const outside: { names: string[]; bytes: Uint8Array }[] = [];
		const others: { names: string[]; className?: string }[] = [];
		for (const { written, names, made, isScript, isOutside } of found) {
			const read =
				wrote &&
				(await tryWithAsync(() =>
					this.fileSystemService.readFileBytes(
						path.join(dir, written)
					)
				));
			const bytes = read?.unwrapOr(undefined);
			if (!isScript)
				others.push({
					names,
					className: bytes && classNameOf(made, bytes),
				});
			else if (bytes)
				(isOutside ? outside : instances).push({ names, bytes });
		}
		await this.fileSystemService.delete(dir, true);
		return (wrote ?? listed).map(() => ({
			instances,
			others,
			scripts,
			outside,
		}));
	}

	/**
	 * Lists the project's own mounts, and the services it has nothing in where
	 * Rojo can. Rojo fails on a service the place lacks or with a child it can't
	 * write, so such a service goes. When Rojo doesn't say which one it is, it
	 * lists them by halves, from the last one: the first is ServerStorage, whose
	 * models most often have such a name.
	 */
	private async listProbe(
		rojo: RojoSyncback,
		file: string,
		own: RojoNode,
		mounts: (readonly string[])[],
		signal: AbortSignal
	): Promise<Result<readonly ServerMessage[], Error>> {
		const added = this.servicesBeside(own).map((names) => ({
			names,
			at: `${mounts.push(names) - 1}`,
		}));
		for (const { at } of added)
			await this.fileSystemService.createDirectory(
				path.join(path.dirname(file), at)
			);
		const list = async (services: readonly ProbedService[]) => {
			await this.writeProbe(file, own, services);
			const ran = await rojo.dryOn(file, signal);
			return { services, ran, failed: this.failedIn(ran, mounts) };
		};
		let last = await list(added);
		const listable = async (
			services: readonly ProbedService[],
			fails = false
		): Promise<readonly ProbedService[]> => {
			if (!fails && last.services !== services)
				last = await list(services);
			const failed = fails ? [] : last.failed;
			if (!failed || services.length === 0 || signal.aborted)
				return services;
			const left = services.filter(
				({ names }) =>
					!isAtOrBelow(failed, names) &&
					!(failed.length === 1 && names.includes(failed[0]))
			);
			if (left.length < services.length) return listable(left);
			if (failed.length > 0 || services.length === 1) return [];
			const half = Math.ceil(services.length / 2);
			const later = await listable(services.slice(half));
			const areFine = later.length === services.length - half;
			return [
				...(await listable(services.slice(0, half), areFine)),
				...later,
			];
		};
		const services = await listable(added);
		if (last.services !== services) last = await list(services);
		return last.failed && last.ran.isOk()
			? err(new Error("Rojo can't list what the project mounts."))
			: last.ran;
	}

	private servicesBeside(own: RojoNode): (readonly string[])[] {
		if (own.$className !== "DataModel") return [];
		return LISTABLE_CONTAINERS.filter((names) => {
			let node: RojoNode | undefined = own;
			for (const name of names) {
				node = node[name] as RojoNode | undefined;
				if (node === undefined) return true;
				if (node.$path !== undefined) return false;
			}
			return true;
		});
	}

	private async writeProbe(
		file: string,
		own: RojoNode,
		services: readonly ProbedService[]
	): Promise<void> {
		const { name, emitLegacyScripts } = this.mirror.file;
		const tree = structuredClone(own);
		for (const { names, at } of services) {
			let node = tree;
			for (const child of names) node = (node[child] ??= {}) as RojoNode;
			node.$path = at;
		}
		await this.fileSystemService.writeFile(
			file,
			ProjectText.of({
				name,
				...(emitLegacyScripts !== undefined && { emitLegacyScripts }),
				// A map in ServerStorage would be thousands of files.
				...(services.length > 0 && {
					syncbackRules: {
						ignorePaths: services.flatMap(({ at }) => [
							`${at}/**/*.rbxm`,
							`${at}/**/*.model.json`,
						]),
					},
				}),
				tree,
			})
		);
	}

	/**
	 * The mount that can't be listed: the one Rojo fails on, one it writes as a
	 * model, or one with a name such as `..` or `/x`, by which Rojo would write
	 * outside the probe.
	 */
	private failedIn(
		ran: Result<readonly ServerMessage[], Error>,
		mounts: readonly (readonly string[])[]
	): readonly string[] | undefined {
		if (ran.isErr()) return RojoSyncback.failedAt(ran.error);
		const file = RojoSyncback.written(ran.value).find(
			(written) =>
				path.isAbsolute(written) ||
				toPosix(written).split("/").includes("..") ||
				(MODEL.test(written) && !written.includes("/"))
		);
		return file === undefined
			? undefined
			: (mounts[Number.parseInt(file)] ?? []);
	}

	/**
	 * The files that make an empty folder stand for what a node mounts. Rojo
	 * refuses to change the class of a node, so without a `$className` a script
	 * needs an init file, and a mount whose class only Rojo can tell has none.
	 */
	private async standInFor(
		mount: RojoPath,
		className: string | undefined
	): Promise<ReadonlyMap<string, string> | undefined> {
		const { fileSystemService, root } = this;
		const { projectDir, syncRules } = this.request.project;
		const target = path.resolve(projectDir, rojoPathTarget(mount));
		if (className !== undefined)
			return typeof mount === "string" ||
				(await fileSystemService.exists(target))
				? new Map()
				: undefined;
		if (await fileSystemService.isDirectory(target)) {
			const names = (await fileSystemService.readDirectory(target)).map(
				([name]) => name
			);
			if (RojoFile.DEFAULT_PROJECTS.some((name) => names.includes(name)))
				return undefined;
			const files = new Map<string, string>();
			for (const name of names)
				if (RojoFile.INIT_FILES.has(name)) files.set(name, "");
				else if (RojoFile.isInitMeta(name))
					files.set(
						name,
						await fileSystemService.readFile(
							path.join(target, name)
						)
					);
			return files;
		}
		if (!(await fileSystemService.isFile(target))) return undefined;
		const source = this.mirror.targetOf(
			toPosix(path.relative(root, target))
		)!;
		const file = RojoFile.at(source, syncRules);
		if (file.codeKind === undefined) return undefined;
		const run = file.scriptSuffix;
		return new Map([
			[`${RojoFile.INIT_NAME}${run ? `.${run}` : ""}.luau`, ""],
		]);
	}

	walk(): Promise<Result<AddedPath[], Error>> {
		return this.walkBelow("");
	}

	read(at: string): Promise<Uint8Array> {
		return this.fileSystemService.readFileBytes(path.join(this.root, at));
	}

	readText(at: string): Promise<string> {
		return this.fileSystemService.readFile(path.join(this.root, at));
	}

	async isLeftAlone(
		{ mirror: at, modified }: Copied,
		started: number
	): Promise<boolean> {
		return (
			modified < started - COARSEST_CLOCK_MS &&
			(await this.fileSystemService.lastModified(
				path.join(this.root, at)
			)) === modified
		);
	}

	async wasSaved({ target, saved }: Copied): Promise<boolean> {
		const now = await tryWithAsync(() =>
			this.fileSystemService.lastModified(toNative(target))
		);
		if (now.isOk()) return now.value !== saved;
		if (isMissingPath(now.error)) return true;
		throw now.error;
	}

	async rewrittenTree(): Promise<RojoProjectFile["tree"] | undefined> {
		const ran = await tryWithAsync(async () => {
			const text = await this.fileSystemService.readFile(this.file);
			return (JSON.parse(text) as RojoProjectFile).tree;
		});
		return ran.isOk() ? ran.value : undefined;
	}

	isIgnored(target: string): boolean {
		return (
			this.isUnread(target) ||
			ignoringGlob(this.relative(target), this.unwritten) !== undefined
		);
	}

	isForeign(
		file: string,
		{
			mounted,
			readByRojo = false,
		}: { mounted?: ReadonlySet<string>; readByRojo?: boolean }
	): boolean {
		const name = path.basename(file);
		if (
			name === GITKEEP ||
			name.startsWith("@") ||
			RojoFile.metaStemOf(name) !== undefined
		)
			return false;
		const posix = toPosix(file);
		if (mounted?.has(posix)) return false;
		return (
			(!readByRojo && this.isIgnored(posix)) ||
			RojoFile.at(posix, this.request.project.syncRules).kind ===
				undefined
		);
	}

	isUnreadInstance(target: string): boolean {
		const name = path.posix.basename(target);
		return (
			this.isUnread(target) &&
			RojoFile.metaStemOf(name) === undefined &&
			RojoFile.at(target, this.request.project.syncRules).kind !==
				undefined
		);
	}

	instanceAt(at: string): string {
		const names = this.mirror.instancePathOf(at);
		if (names.length === 0) return instanceKey(names);
		return instanceKey(
			instancePathIn(names.slice(0, -1), names[names.length - 1])
		);
	}

	private isUnread(target: string): boolean {
		return ignoringGlob(this.relative(target), this.unread) !== undefined;
	}

	private relative(target: string): string {
		return path.posix.relative(
			toPosix(this.request.project.projectDir),
			target
		);
	}

	private async listSkippingRefusedYaml(
		rojo: RojoSyncback,
		copied: readonly Copied[],
		signal: AbortSignal
	): Promise<
		Result<
			{ said: readonly ServerMessage[]; refused: UnplacedInstance[] },
			Error
		>
	> {
		const skippedYaml: string[] = [];
		const refused: UnplacedInstance[] = [];
		for (;;) {
			const ran = await this.listChecked(rojo, copied, signal);
			if (ran.isOk()) return ok({ said: ran.value, refused });
			// Rojo refuses a node of the project that the place doesn't hold,
			// so a route's target the place lacks goes before the next run.
			const missing = RojoSyncback.refusedNode(ran.error);
			const yaml = RojoSyncback.refusedYaml(ran.error);
			const file = yaml && this.yamlFileOf(copied, yaml.instance);
			if (missing && (await this.dropRefused(missing)))
				await this.writeProject(copied, skippedYaml);
			else if (yaml && file && !skippedYaml.includes(file)) {
				skippedYaml.push(file);
				refused.push(yaml);
				await this.writeProject(copied, skippedYaml);
			} else
				return err(rojo.explain(ran.error, this.layout, this.mirror));
		}
	}

	private async dropRefused({
		parent,
		child,
	}: RefusedNode): Promise<boolean> {
		if (this.mirror.dropAdded(parent, child)) return true;
		const files = this.mirror.dropCompiled(parent, child);
		if (files === undefined) return false;
		for (const mirror of files)
			await this.fileSystemService.delete(
				path.join(this.root, mirror),
				true
			);
		return true;
	}

	/**
	 * A file with a suffix and no name, which Rojo writes for an instance
	 * named `""` and reads back as an instance named for the suffix.
	 */
	private static isNameless(file: string, rules: SyncRules): boolean {
		const posix = toPosix(file);
		const probe = RojoFile.at(
			path.posix.join(
				path.posix.dirname(posix),
				`x${path.posix.basename(posix)}`
			),
			rules
		);
		return probe.kind !== undefined && probe.instanceName === "x";
	}

	private static isMisnamed(file: string, listed: ReadonlySet<string>) {
		const names = file.split("/");
		const climbs = Math.max(
			names.lastIndexOf(".."),
			names.lastIndexOf(".")
		);
		return (
			names.some((name) => name.includes("\\")) ||
			(climbs >= 0 && listed.has(names.slice(0, climbs + 2).join("/")))
		);
	}

	/**
	 * Rojo writes an instance named `..` or `../x` outside the folder it is
	 * given, and one named `a/b` as the folders `a` and `b`. A folder with
	 * such a child, or with children that share a name, it writes as one model
	 * file in place of the folder, and removes the folder's files. It also takes
	 * `Maß` and `Mass` for two files where macOS has one. A dry run first finds
	 * all of these.
	 */
	private async listChecked(
		rojo: RojoSyncback,
		copied: readonly Copied[],
		signal: AbortSignal
	): Promise<Result<readonly ServerMessage[], Error>> {
		const dry = await rojo.dryOn(this.file, signal);
		if (dry.isErr()) return dry;
		const { projectDir } = this.request.project;
		const written = RojoSyncback.written(dry.value);
		const made = new Set(
			written.map((file) => path.resolve(projectDir, file))
		);
		const listed = new Set(written);
		const removed = new Set(
			RojoSyncback.listed(dry.value, projectDir)
				.filter(({ kind }) => kind === "remove")
				.map(({ file }) => file)
		);
		const spelled = new Map(
			copied.flatMap(({ mirror }) =>
				withFolders(mirror).map((at) => [foldedName(at), at] as const)
			)
		);
		for (const file of written) {
			const parent = path.dirname(path.resolve(projectDir, file));
			const at = path.resolve(projectDir, file);
			const oneOnMac = await this.oneOnMac(at, spelled, made, removed);
			if (oneOnMac) return err(this.unwritableName(oneOnMac));
			if (
				MirrorWorkspace.isMisnamed(file, listed) ||
				MirrorWorkspace.isNameless(
					at,
					this.request.project.syncRules
				) ||
				!(
					made.has(parent) ||
					(await this.fileSystemService.isDirectory(parent))
				) ||
				(await this.replacesFolder(at))
			)
				return err(this.unwritable(file, dry.value));
		}
		return rojo.listOn(this.file, signal);
	}

	private async oneOnMac(
		file: string,
		spelled: Map<string, string>,
		made: ReadonlySet<string>,
		removed: ReadonlySet<string>
	): Promise<string | undefined> {
		for (const at of withFolders(toPosix(path.relative(this.root, file)))) {
			const other = spelled.get(foldedName(at)) ?? at;
			spelled.set(foldedName(at), at);
			if (other.toLowerCase() === at.toLowerCase()) continue;
			const old = path.resolve(this.root, other);
			const goes = [...removed].some((file) => contains(old, file));
			if (
				!made.has(old) &&
				goes &&
				!(await this.fileSystemService.exists(path.join(this.root, at)))
			)
				continue;
			return removed.has(old) && !made.has(old)
				? `macOS takes ${this.instanceAt(at)} for ${this.instanceAt(other)}, so syncback can't rename the file. Rename it by hand, or give it another name`
				: `macOS takes ${this.instanceAt(at)} and ${this.instanceAt(other)} for one name, so they can't both have a file. Rename one`;
		}
		return undefined;
	}

	private unwritable(
		file: string,
		said: readonly ServerMessage[]
	): DiagnosticsError {
		const written = file.split("/").slice(MIRROR.split("/").length);
		return this.unwritableName(
			MODEL.test(file)
				? this.holdsUnwritable(written, said)
				: `an instance has a name no file can have, so Rojo would write ${written.join("/")}. Rename it`
		);
	}

	private unwritableName(what: string): DiagnosticsError {
		return new DiagnosticsError([
			errorDiagnostic(
				"syncback.unwritableName",
				{ resource: this.request.project.file },
				`${what} in Studio, then run syncback again.`
			),
		]);
	}

	private holdsUnwritable(
		written: readonly string[],
		said: readonly ServerMessage[]
	): string {
		const folder = this.instanceAt(written.join("/").replace(MODEL, ""));
		const named = RojoSyncback.unwritableIn(said, folder);
		return named
			? `${folder} holds ${named}. Rename ${named.startsWith("an ") ? "it" : "one"}`
			: `${folder} holds instances that share a name, or one with a name no file can have. Rename them`;
	}

	private async replacesFolder(file: string): Promise<boolean> {
		const { project } = this.request;
		const folder = file.replace(MODEL, "");
		if (
			folder === file ||
			project.routes.size === 0 ||
			!(await this.fileSystemService.isDirectory(folder))
		)
			return false;
		const instance = this.mirror.instancePathOf(
			toPosix(path.relative(this.root, folder))
		);
		return !(
			instance.length > 1 &&
			[...project.routes.values()].some((route) =>
				isSameJson(route.instancePath, instance)
			)
		);
	}

	private async copy(): Promise<Copied[]> {
		const { mirror, root } = this;
		const copied: Copied[] = [];
		for (const folder of mirror.folders)
			await this.fileSystemService.createDirectory(
				path.join(root, folder)
			);
		for (const entry of mirror.entries)
			if (entry.kind === "folder")
				await this.copyFolder(entry.target, entry.mirror, copied);
		const files = mirror.entries.filter(({ kind }) => kind === "file");
		for (const entry of await inBatches(files, (file) =>
			this.copyInto(file)
		))
			if (entry) copied.push(entry);
		copied.sort((a, b) => compareByCodePoint(a.mirror, b.mirror));
		await this.writeProject(copied, []);
		return copied;
	}

	private async writeProject(
		copied: readonly Copied[],
		ignored: readonly string[]
	): Promise<void> {
		const { mirror } = this;
		const rules = mirror.rulesFor(
			copied,
			MIRROR,
			this.request.project.projectDir
		);
		const { syncbackRules } = mirror.file;
		await this.fileSystemService.writeFile(
			this.file,
			ProjectText.of({
				...mirror.file,
				...(rules.length > 0 && { syncRules: rules }),
				...(ignored.length > 0 && {
					syncbackRules: {
						...syncbackRules,
						ignorePaths: [
							...(syncbackRules?.ignorePaths ?? []),
							...ignored.map((at) =>
								literalGlob(path.posix.join(MIRROR, at))
							),
						],
					},
				}),
			})
		);
	}

	private yamlFileOf(
		copied: readonly Copied[],
		instance: string
	): string | undefined {
		const yaml = copied.filter((file) => /\.ya?ml$/.test(file.mirror));
		const nameOf = (at: string) => instanceNameOf(path.posix.basename(at));
		const instanceOf = ({ mirror: at, target }: Copied) =>
			this.layout.placed
				.find(({ source }) => toPosix(source) === target)
				?.instancePath.join("/") ?? this.instanceAt(at);
		const exact = yaml.find((file) => instanceOf(file) === instance);
		if (exact) return exact.mirror;
		const named = yaml.filter(
			(file) => nameOf(file.mirror) === instance.split("/").pop()
		);
		return named.length === 1 ? named[0].mirror : undefined;
	}

	private async copyFolder(
		target: string,
		mirror: string,
		copied: Copied[]
	): Promise<void> {
		const { fileSystemService } = this;
		await fileSystemService.createDirectory(path.join(this.root, mirror));
		const entries = await tryWithAsync(() =>
			fileSystemService.readDirectory(toNative(target))
		);
		if (entries.isErr()) {
			if (isMissingPath(entries.error)) return;
			throw entries.error;
		}
		const files: CopySource[] = [];
		for (const [name, type] of entries.value) {
			const from = path.posix.join(target, name);
			const to = `${mirror}/${name}`;
			if (
				this.isUnread(from) ||
				isSyncbackFileName(name) ||
				name === ".git"
			)
				continue;
			if (isDirectoryType(type)) await this.copyFolder(from, to, copied);
			else files.push({ mirror: to, target: from });
		}
		for (const entry of await inBatches(files, (file) =>
			this.copyInto(file)
		))
			if (entry) copied.push(entry);
	}

	private async copyInto({
		mirror,
		target,
	}: CopySource): Promise<Copied | undefined> {
		const { fileSystemService } = this;
		const to = path.join(this.root, mirror);
		let saved: number;
		try {
			saved = await fileSystemService.lastModified(toNative(target));
			await fileSystemService.copyFile(toNative(target), to);
		} catch (error) {
			if (isMissingPath(error as Error)) return undefined;
			throw Object.assign(
				new Error(
					`${toNative(target)}: ${failureReason(error as Error)}`,
					{ cause: error }
				),
				{ code: (error as NodeJS.ErrnoException).code }
			);
		}
		return {
			mirror,
			target,
			modified: await fileSystemService.lastModified(to),
			saved,
		};
	}

	private async walkBelow(
		below: string
	): Promise<Result<AddedPath[], Error>> {
		const entries = await tryWithAsync(() =>
			this.fileSystemService.readDirectory(path.join(this.root, below))
		);
		if (entries.isErr()) return entries;
		const found: AddedPath[] = [];
		for (const [name, type] of entries.value) {
			const at = below === "" ? name : `${below}/${name}`;
			if (!isDirectoryType(type)) found.push({ path: at, folder: false });
			else {
				const inside = await this.walkBelow(at);
				if (inside.isErr()) return inside;
				found.push(
					...(inside.value.length > 0
						? inside.value
						: [{ path: at, folder: true }])
				);
			}
		}
		return ok(found);
	}
}
