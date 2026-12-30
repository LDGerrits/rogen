import path from "path";
import { isSameJson } from "../../base/objects.js";
import { PathSet, toNative } from "../../base/path.js";
import { Result, err, ok } from "../../base/result.js";
import { errorDiagnostic } from "../../platform/diagnostics/diagnostic.js";
import { DiagnosticsError } from "../../platform/diagnostics/diagnostics-error.js";
import { instanceKey } from "../roblox/roblox.js";
import { RojoNode, childNodes } from "../rojo/rojo-project.js";
import { RojoCommandService } from "../runner/rojo-command-service.js";
import { ServerMessage } from "../runner/rojo-server.js";
import {
	SyncbackChange,
	SyncbackRequest,
	SyncbackResult,
	UnplacedInstance,
} from "./syncback.js";
import { SyncbackLayout } from "./syncback-layout.js";
import { SyncbackMirror } from "./syncback-mirror.js";
import { MIRROR } from "./syncback-staging.js";
import { SYNCBACK_FILES } from "../config/config.js";

const SYNCBACK_SINCE = "7.7.0";

const SHOWN = 3;

const LISTED = /^(Writing|Removing) (.+)$/;

const SKIPPED = /Cannot syncback (?<kind>\S+) at (?<instance>.+?), skipping/;
/**
 * Rojo's error for a YAML file it can't write back, which it fails on where it
 * skips JSON and TOML.
 */
const REFUSED_YAML =
	/Failed to syncback (?<instance>.+) because cannot syncback Yaml middleware/;

const ONLY_IN_PROJECT =
	/The child '(?<child>.+)' of Instance '(?<parent>.+)' is present only in a project file/;

const DUPLICATED =
	/The child '(?<child>.+)' of '(?<parent>.+)' is duplicated in the place file/;

const FAILED_AT = /Failed to syncback (?<at>\S.*?)(?: because |$)/m;

const DUPLICATE_CHILDREN =
	/Failed to syncback (?<parent>.+) because Instance has children with duplicate name \(case may not exactly match\):\s+(?<child>\S.*)/;

const NOT_A_FOLDER =
	/^Could not syncback (?<instance>.+?) as a Directory because: (?<why>.+)$/;

const ILLEGAL_NAME = /^name '(?<name>.+)' is not legal/;

const UNREADABLE_INPUT =
	/^Could not (deserialize .+ file at |detect what kind)/;

const TOO_LONG = /failed to create file `(?<file>[^`]+)`/;

export interface RefusedNode {
	readonly parent: string;
	readonly child: string;
	readonly path?: readonly string[];
}

const unsyncable = (kind: string): string =>
	`Rojo can't sync back a ${kind} file, so its change stays in the place; copy it by hand`;

const linesOf = (failure: DiagnosticsError): string[] =>
	failure.diagnostics.flatMap(({ message, details }) => [
		message,
		...(details ?? []),
	]);

export class RojoSyncback {
	constructor(
		private readonly request: SyncbackRequest,
		@RojoCommandService private readonly rojoService: RojoCommandService
	) {}

	static listed(
		messages: readonly ServerMessage[],
		dir: string
	): SyncbackChange[] {
		return messages.flatMap(({ text }) => {
			const found = LISTED.exec(text.trim());
			if (!found || found[2].startsWith("to the file system")) return [];
			return [
				{
					kind:
						found[1] === "Writing"
							? ("write" as const)
							: ("remove" as const),
					file: path.resolve(dir, found[2]),
				},
			];
		});
	}

	static unwritableIn(
		messages: readonly ServerMessage[],
		instance: string
	): string | undefined {
		for (const { text, details } of messages) {
			const found = NOT_A_FOLDER.exec(text)?.groups;
			if (found?.instance !== instance) continue;
			const name = ILLEGAL_NAME.exec(found.why)?.groups?.name;
			if (name)
				return `an instance named ${name}, a name no file can have`;
			const list = details?.[0]?.replace(/\.$/, "");
			if (!list) continue;
			const shared = list.split(", ");
			return shared.length === 1
				? `two instances named ${shared[0]}`
				: `instances that share a name: ${shared.join(", ")}`;
		}
		return undefined;
	}

	static written(messages: readonly ServerMessage[]): string[] {
		return messages.flatMap(({ text }) => {
			const found = LISTED.exec(text.trim());
			return found?.[1] === "Writing" &&
				!found[2].startsWith("to the file system")
				? [found[2]]
				: [];
		});
	}

	/**
	 * Whether Rojo renamed a file by only the letter case of its name, where
	 * the file system folds case: it writes the new name over the old file,
	 * then its removal of the old name takes what it wrote.
	 */
	static lostToCase(messages: readonly ServerMessage[]): boolean {
		const listed = RojoSyncback.listed(messages, ".");
		const written = listed
			.filter(({ kind }) => kind === "write")
			.map(({ file }) => file);
		const folded = new PathSet(written);
		return listed.some(
			({ kind, file }) =>
				kind === "remove" && !written.includes(file) && folded.has(file)
		);
	}

	static skipped(messages: readonly ServerMessage[]): UnplacedInstance[] {
		return messages.flatMap(({ text }) => {
			const found = SKIPPED.exec(text)?.groups;
			return found
				? [{ instance: found.instance, reason: unsyncable(found.kind) }]
				: [];
		});
	}

	static refusedYaml(error: Error): UnplacedInstance | undefined {
		if (!(error instanceof DiagnosticsError)) return undefined;
		for (const line of linesOf(error)) {
			const found = REFUSED_YAML.exec(line)?.groups;
			if (found)
				return { instance: found.instance, reason: unsyncable("Yaml") };
		}
		return undefined;
	}

	async plain(dryRun: boolean): Promise<Result<SyncbackResult, Error>> {
		const { project } = this.request;
		const ran = await this.run(project.projectFile, [
			...(dryRun ? ["--dry-run"] : []),
			"--list",
		]);
		if (ran.isErr()) return ran;
		const listed = RojoSyncback.listed(ran.value, project.projectDir);
		return ok({
			project,
			changes: listed.filter(
				({ file }) =>
					!listed.some(
						(other) =>
							other.file !== file &&
							other.file.startsWith(file + path.sep)
					)
			),
			listed,
			unplaced: [],
			compiled: [],
			leftBehind: [],
			warnings: [],
		});
	}

	dryOn(
		projectFile: string,
		signal: AbortSignal
	): Promise<Result<readonly ServerMessage[], Error>> {
		return this.run(projectFile, ["--dry-run", "--list"], signal);
	}

	listOn(
		projectFile: string,
		signal: AbortSignal
	): Promise<Result<readonly ServerMessage[], Error>> {
		return this.run(projectFile, ["--list"], signal);
	}

	private async run(
		projectFile: string,
		flags: readonly string[],
		signal?: AbortSignal
	): Promise<Result<readonly ServerMessage[], Error>> {
		const { request } = this;
		const ran = await this.rojoService.runOn(request.selection, {
			command: "syncback",
			flags: ["--input", request.input, "--non-interactive", ...flags],
			cwd: request.cwd,
			project: request.project,
			projectFile,
			since: SYNCBACK_SINCE,
			signal,
		});
		if (ran.isErr()) return ran;
		if (ran.value.failure) return err(this.unstaged(ran.value.failure));
		return ok(ran.value.messages);
	}

	/**
	 * Rojo names the staging files Rogen runs it on, which the user never
	 * made.
	 */
	private unstaged(failure: Error): Error {
		if (!(failure instanceof DiagnosticsError)) return failure;
		const { input, cwd, project } = this.request;
		const file = path.resolve(cwd, input);
		const swap = (text: string) =>
			text
				.replaceAll(
					SYNCBACK_FILES.project,
					path.basename(project.projectFile)
				)
				.replaceAll(`${MIRROR}/`, "")
				.replaceAll(file, input);
		const swapped = failure.diagnostics.map((diagnostic) => ({
			...diagnostic,
			message: swap(diagnostic.message),
			...(diagnostic.details && {
				details: diagnostic.details.map(swap),
			}),
			...(diagnostic.details?.some((line) =>
				UNREADABLE_INPUT.test(line)
			) && {
				resource: file,
				message: "Rojo couldn't read the input as a place or model:",
			}),
		}));
		return isSameJson(swapped, failure.diagnostics)
			? failure
			: new DiagnosticsError(swapped, failure.kind);
	}

	static refusedNode(error: Error): RefusedNode | undefined {
		if (!(error instanceof DiagnosticsError)) return undefined;
		const found = ONLY_IN_PROJECT.exec(linesOf(error).join("\n"))?.groups;
		return found && { parent: found.parent, child: found.child };
	}

	/**
	 * The path of the instance Rojo fails on, or only the name of a node: one the
	 * place lacks, or whose children share a name. It is empty when Rojo doesn't
	 * say, as for a name no file can have just below a node.
	 */
	static failedAt(error: Error): readonly string[] {
		if (!(error instanceof DiagnosticsError)) return [];
		const text = linesOf(error).join("\n");
		const node =
			DUPLICATED.exec(text)?.groups?.parent ??
			RojoSyncback.refusedNode(error)?.child;
		return node === undefined
			? (FAILED_AT.exec(text)?.groups?.at.split("/") ?? [])
			: [node];
	}

	private unwritable(failure: Error): Error | undefined {
		if (!(failure instanceof DiagnosticsError)) return undefined;
		const lines = linesOf(failure);
		const text = lines.join("\n");
		const duplicate =
			DUPLICATED.exec(text)?.groups ??
			DUPLICATE_CHILDREN.exec(text)?.groups;
		const long = lines.some((line) => /File name too long/.test(line))
			? lines.map((line) => TOO_LONG.exec(line)?.groups).find(Boolean)
			: undefined;
		const what = duplicate
			? `${duplicate.parent} holds two instances named ${duplicate.child}, which Rojo can't write as files. Rename one in Studio`
			: long
				? `${long.file} has a name too long for a file. Rename it in Studio`
				: undefined;
		if (what === undefined) return undefined;
		return new DiagnosticsError([
			errorDiagnostic(
				"syncback.unwritableName",
				{ resource: this.request.project.file },
				`${what}, then run syncback again.`
			),
		]);
	}

	explain(
		failure: Error,
		layout: SyncbackLayout,
		mirror: Pick<SyncbackMirror, "holdsNode">
	): Error {
		const unwritable = this.unwritable(failure);
		if (unwritable) return unwritable;
		const refused = RojoSyncback.refusedNode(failure);
		return refused ? this.refusal(refused, layout, mirror) : failure;
	}

	private isInTree({ parent, child }: RefusedNode): boolean {
		const { tree } = this.request.project.project.getFile();
		const below = (node: RojoNode, name: string): boolean =>
			childNodes(node).some(
				([key, inside]) =>
					(key === child && name === parent) || below(inside, key)
			);
		return below(tree, parent);
	}

	refusal(
		refused: RefusedNode,
		layout: SyncbackLayout,
		mirror: Pick<SyncbackMirror, "holdsNode">
	): Error {
		const made = [
			...layout.placed.map(({ source, instancePath }) => ({
				source,
				instancePath,
			})),
			...layout.emptyFolders.map(({ folder, instancePath }) => ({
				source: folder,
				instancePath,
			})),
		].flatMap(({ source, instancePath }) => {
			const at = instancePath.findIndex(
				(name, depth) =>
					name === refused.child &&
					(depth === 0 || instancePath[depth - 1] === refused.parent)
			);
			return at < 0
				? []
				: [
						{
							source,
							instance: instancePath.slice(0, at + 1),
							isWhole: at === instancePath.length - 1,
							isNode: mirror.holdsNode(instancePath),
						},
					];
		});
		const nodes = made.filter(({ isNode }) => isNode);
		const held = [
			...new Set(
				(nodes.length > 0 ? nodes : made).map(({ source }) =>
					toNative(source)
				)
			),
		];
		const instance = refused.path ??
			made[0]?.instance ?? [refused.parent, refused.child];
		const gone = `${instanceKey(instance)} is gone from the place`;
		const advice =
			held.length === 0 || this.isInTree(refused)
				? `${gone}, but the tree of the config defines it. Remove its node from the tree, then run syncback again.`
				: `${gone}, but the project file holds it as a node of its own. Delete ${held.slice(0, SHOWN).join(", ")}${held.length > SHOWN ? ` and ${held.length - SHOWN} more` : ""}, or put it back in Studio, then run syncback again.`;
		return new DiagnosticsError([
			errorDiagnostic(
				"syncback.removedFromProjectFile",
				{
					resource:
						made.find(({ isWhole }) => isWhole)?.source ??
						this.request.project.file,
				},
				advice
			),
		]);
	}
}
