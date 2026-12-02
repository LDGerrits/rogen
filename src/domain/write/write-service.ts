import { Disposable } from "../../base/disposable.js";
import path from "path";
import { relativeTo, toNative, toPosix } from "../../base/path.js";
import { joinedWithOr } from "../../base/strings.js";
import { Result } from "../../base/result.js";
import {
	Diagnostic,
	RenameFix,
	isError,
	uniqueDiagnostics,
} from "../../platform/diagnostics/diagnostic.js";
import { DiagnosticsError } from "../../platform/diagnostics/diagnostics-error.js";
import { OutputShape } from "../../platform/output/output-shape.js";
import { FileChange } from "../../platform/file-system/file-changes.js";
import { FileDraft } from "../../platform/file-system/draft-file-reader.js";
import { IndexReader } from "../../platform/file-system/index-service.js";
import { createDecorator } from "../../platform/instantiation/instantiation.js";
import { ResolvedConfig } from "../config/resolved-config.js";
import { RojoProjectFile } from "../rojo/rojo-project.js";
import { ConfigSelection, ConfigService } from "../config/config-service.js";
import {
	InstanceReference,
	requireExpression,
	whyNotRequirable,
} from "../roblox/roblox.js";
import {
	WriteRun,
	WriteSet,
	LeftOut,
	LoadedConfig,
	RouteMatch,
	FolderNode,
	DiagnosticIndex,
} from "./write.js";

interface Located {
	readonly source: string;
	readonly exists: boolean;
}

export interface PlacedLocation extends Located {
	readonly status: "placed";
	readonly instancePath: readonly string[];
	readonly route: string;
	readonly routeMatch: RouteMatch;
	readonly routedBy?: string;
	readonly hoisted?: boolean;
	readonly folderNodes?: readonly FolderNode[];
	readonly named?: true;
	readonly code?: "module" | "script";
}

interface UnplacedLocation extends Located {
	readonly status: "outside" | "notInstance" | "missing" | "empty";
	readonly folder?: true;
	readonly instancePath?: readonly string[];
}

interface BlockedLocation extends Located {
	readonly status: "blocked";
	readonly by: Diagnostic;
	readonly own: boolean;
}

export interface MountedLocation extends Located {
	readonly status: "mounted";
	readonly node: readonly string[];
	readonly instancePath?: readonly string[];
	readonly code?: "module" | "script";
}

export interface CompiledLocation extends Located {
	readonly status: "compiled";
	readonly from: string;
	readonly instancePath: readonly string[];
}

export type FileLocation =
	| PlacedLocation
	| MountedLocation
	| CompiledLocation
	| (Exclude<LeftOut, { status: "mounted" }> & Located)
	| UnplacedLocation
	| BlockedLocation;

function requirable(
	location: FileLocation
): (PlacedLocation | MountedLocation) | undefined {
	return location.status === "placed" || location.status === "mounted"
		? location
		: undefined;
}

function moduleInstanceOf(
	location: FileLocation
): readonly string[] | undefined {
	const { instancePath, code } = requirable(location) ?? {};
	return code === "module" ? instancePath : undefined;
}

export function requireExpressionOf(
	location: FileLocation
): string | undefined {
	const instancePath = moduleInstanceOf(location);
	return instancePath && requireExpression(instancePath);
}

export function requireReasonOf(location: FileLocation): string | undefined {
	const instancePath = moduleInstanceOf(location);
	return instancePath && whyNotRequirable(instancePath);
}

export function requireNoteOf(location: FileLocation): string | undefined {
	const { instancePath, code } = requirable(location) ?? {};
	if (!instancePath || code === undefined) return undefined;
	if (location.status === "placed" && !location.named) return undefined;
	if (code === "script")
		return "no require by this path: a script runs on its own and is not a module";
	const expression = requireExpression(instancePath);
	if (expression) return `require(${expression})`;
	const reason = whyNotRequirable(instancePath);
	return reason && `no require by this path: ${reason}`;
}

export interface LandedFile {
	readonly source: string;
	readonly instancePath: readonly string[];
	readonly code?: "module" | "script";
}

/**
 * What the project file of a config puts in the game: the files it mounts
 * below the source paths, each asked file with every instance the project file
 * puts it at, and the asked files that it may put elsewhere than this says.
 */
export interface Landings {
	readonly placed: readonly LandedFile[];
	readonly mounted: readonly LandedFile[];
	readonly unsure: readonly string[];
}

export interface InstanceLocation {
	readonly reference: InstanceReference;
	readonly files: readonly (PlacedLocation | MountedLocation)[];
	readonly folders: readonly string[];
	readonly fixes: readonly InstanceFix[];
}

export interface InstanceFix {
	readonly code: string;
	readonly rename: RenameFix["rename"];
}

export interface RaisedDiagnostics {
	readonly diagnostics: readonly Diagnostic[];
	readonly markers: readonly string[];
}

/** A folder that holds no instance, which the project file makes a Folder. */
export interface EmptyFolder {
	readonly folder: string;
	readonly instancePath: readonly string[];
}

export interface ConfigLocations extends RaisedDiagnostics {
	readonly config: ResolvedConfig;
	readonly files: readonly FileLocation[];
	readonly emptyFolders?: readonly EmptyFolder[];
	readonly instances: readonly InstanceLocation[];
	readonly queried: readonly string[];
	readonly projectFile?: RojoProjectFile;
}

export class LocatedDiagnosis {
	readonly reaching: readonly Diagnostic[];
	readonly stops: readonly Diagnostic[];
	readonly stoppedBy: readonly Diagnostic[];
	readonly unshown: readonly Diagnostic[];
	readonly placingNothing: readonly Diagnostic[];

	private readonly index: DiagnosticIndex;
	private readonly queried: ReadonlySet<string>;

	constructor(private readonly located: ConfigLocations) {
		const markers = new Set(located.markers);
		this.index = new DiagnosticIndex(located.diagnostics, (diagnostic) => {
			const resource = toPosix(diagnostic.resource);
			return markers.has(resource)
				? path.posix.dirname(resource)
				: resource;
		});
		this.queried = new Set(located.queried);
		const targets = [
			...located.files.map(({ source }) => source),
			...located.queried,
		];
		const renames = new Set(
			located.instances.flatMap(({ fixes }) =>
				fixes.map(({ code, rename }) => `${code}\0${rename.from}`)
			)
		);
		const proposing = new Set(
			located.diagnostics.filter((diagnostic) =>
				renames.has(
					`${diagnostic.code}\0${toPosix(diagnostic.resource)}`
				)
			)
		);
		const reaching = new Set([
			...targets.flatMap((target) =>
				this.index.reaching(target, this.metaPathsOf(target))
			),
			...proposing,
		]);
		this.reaching = [...reaching];
		this.stops = located.diagnostics.filter(isError);
		this.stoppedBy = this.stops.filter((error) => !reaching.has(error));
		const shown = new Set(
			[
				...located.files,
				...located.instances.flatMap(({ files }) => files),
			].flatMap((location) => this.of(location))
		);
		this.unshown = located.files.some(({ status }) => status === "blocked")
			? []
			: this.stops.filter(
					(error) => !shown.has(error) && !proposing.has(error)
				);
		this.placingNothing = located.diagnostics.filter(
			({ code }) => code === "scan.noSyncedFiles"
		);
	}

	of(location: FileLocation): Diagnostic[] {
		const { source } = location;
		const metaPaths = this.metaPathsOf(source);
		return this.queried.has(source)
			? this.index.reaching(source, metaPaths)
			: this.index.about(source, metaPaths);
	}

	private metaPathsOf(source: string): string[] {
		const posixSource = toPosix(source);
		const dir = path.posix.dirname(posixSource);
		return this.located.config.compiled
			.fileOf(posixSource)
			.metaFiles.map((name) => path.posix.join(dir, name));
	}
}

export class LocatedVerdict {
	readonly diagnoses: readonly LocatedDiagnosis[];
	readonly stops: readonly Diagnostic[];
	readonly errors: readonly Diagnostic[];
	readonly failing: readonly Diagnostic[];
	readonly elsewhere: readonly Diagnostic[];

	constructor({ everyFile, configs, errors }: Locations) {
		this.diagnoses = configs.map(
			(located) => new LocatedDiagnosis(located)
		);
		this.stops = uniqueDiagnostics(
			this.diagnoses.flatMap(({ stops }) => stops)
		);
		const unshown = uniqueDiagnostics(
			this.diagnoses.flatMap(({ unshown }) => unshown)
		);
		const stoppedBy = this.diagnoses.flatMap(({ stoppedBy }) => stoppedBy);
		this.elsewhere = everyFile
			? []
			: unshown.filter((error) => stoppedBy.includes(error));
		this.errors = uniqueDiagnostics([...errors, ...unshown]);
		this.failing = uniqueDiagnostics([
			...errors,
			...this.stops.filter((error) => !this.elsewhere.includes(error)),
		]);
	}
}

export type Asked = { readonly path: string } | { readonly instance: string };

export interface SkippedPath {
	readonly path: string;
	readonly reason: "outsideSourcePaths" | "noConfig" | "noFile" | "notFound";
	readonly config?: string;
	readonly readers?: readonly string[];
}

export interface SkippedPathJson {
	readonly path: string;
	readonly reason: SkippedPath["reason"];
	readonly config?: string;
	readonly readers?: string[];
}

export const skippedPathShape = OutputShape.named(
	"SkippedPath",
	OutputShape.object({
		path: OutputShape.string,
		reason: OutputShape.enum(
			"outsideSourcePaths",
			"noConfig",
			"noFile",
			"notFound"
		),
		config: OutputShape.optional(OutputShape.string),
		readers: OutputShape.optional(OutputShape.array(OutputShape.string)),
	})
);

function skippedPathToJson(
	{ path, reason, config, readers }: SkippedPath,
	cwd: string
): SkippedPathJson {
	return {
		path: toNative(path),
		reason,
		...(config && { config: relativeTo(cwd, config) }),
		...(readers?.length && {
			readers: readers.map((file) => relativeTo(cwd, file)),
		}),
	};
}

export function skippedJson(
	skipped: readonly SkippedPath[],
	cwd: string
): {
	readonly skipped?: SkippedPathJson[];
} {
	return skipped.length > 0
		? { skipped: skipped.map((one) => skippedPathToJson(one, cwd)) }
		: {};
}

export interface Locations {
	readonly everyFile: boolean;
	readonly asked: readonly Asked[];
	readonly configs: readonly ConfigLocations[];
	readonly errors: readonly Diagnostic[];
	readonly skipped: readonly SkippedPath[];
}

export interface LocateQuery {
	readonly args: readonly string[];
	readonly cwd: string;
}

export interface Skips {
	readonly skipped: readonly SkippedPath[];
	readonly named: readonly string[];
}

export interface Diagnosis extends Skips {
	readonly diagnostics: readonly Diagnostic[];
	readonly stoppedBy: readonly Diagnostic[];
	readonly failing: readonly Diagnostic[];
}

export interface AskedLocations extends Skips {
	readonly locations: Locations;
}

export function skippedNotes(
	{ skipped, named }: Skips,
	cwd: string,
	ask: { readonly command: string; readonly lead: string }
): string[] {
	const configs = named.map((file) => relativeTo(cwd, file));
	const notes = skipped.map((one) => {
		if (one.reason === "noFile")
			return `note: ${one.path}: no file places it, so there is nothing to check.`;
		const path = relativeTo(cwd, one.path);
		if (one.reason === "notFound")
			return `note: ${path}: does not exist, so Rogen checked it as a new path. Check the spelling.`;
		if (one.reason === "outsideSourcePaths")
			return `note: ${path}: in no source path of ${relativeTo(cwd, one.config!)}, so Rogen leaves it out of the project file.`;
		const readers = one.readers ?? [];
		if (readers.length > 0) {
			const commands = readers.map(
				(file) => `'rogen ${ask.command} ${relativeTo(cwd, file)}'`
			);
			return readers.length === 1
				? `note: ${path}: no config at or above it reads it, but another config's source paths overlap it. ${ask.lead} through that config: ${commands[0]}.`
				: `note: ${path}: no config at or above it reads it, but other configs' source paths overlap it. ${ask.lead} through one: ${joinedWithOr(commands)}.`;
		}
		const hint =
			configs.length > 0
				? ` ${ask.lead} through one: rogen ${ask.command} ${joinedWithOr(configs)}.`
				: "";
		return `note: ${path}: no config at or above it reads it.${hint}`;
	});
	return [...new Set(notes)];
}

export interface WriteDraft extends Disposable {
	readonly configService: ConfigService;
	readonly writeService: WriteService;
}

export interface WriteService {
	readonly _serviceBrand: undefined;

	write(
		selection: ConfigSelection,
		options?: { readonly independent?: boolean }
	): Promise<WriteRun>;

	check(selection: ConfigSelection): Promise<WriteRun>;

	rewrite(
		set: WriteSet,
		projectFile: string,
		listing: IndexReader,
		previous?: LoadedConfig,
		force?: boolean
	): Promise<LoadedConfig>;

	recheck(
		set: WriteSet,
		projectFile: string,
		listing: IndexReader,
		previous: LoadedConfig,
		changes: readonly FileChange[]
	): Promise<LoadedConfig>;

	diagnose(query: LocateQuery): Promise<Result<Diagnosis, Error>>;

	locateAsked(query: LocateQuery): Promise<Result<AskedLocations, Error>>;

	locate(
		selection: ConfigSelection,
		targets?: LocateQuery
	): Promise<Result<Locations, DiagnosticsError>>;

	landings(
		selection: ConfigSelection,
		asked: readonly string[]
	): Promise<Result<Landings, DiagnosticsError>>;

	openDraft(draft: FileDraft): WriteDraft;
}

export const WriteService = createDecorator<WriteService>("writeService");
