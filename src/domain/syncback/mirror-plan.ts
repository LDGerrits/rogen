import { compareByCodePoint } from "../../base/collections.js";
import { ancestors, isInside } from "../../base/path.js";
import { FileSystemService } from "../../platform/file-system/file-system-service.js";
import { ResolvedConfig } from "../config/resolved-config.js";
import { instanceKey } from "../roblox/roblox.js";
import {
	CompiledChange,
	LeftBehind,
	SyncbackChange,
	SyncbackPlan,
	UnplacedInstance,
} from "./syncback.js";

const KIND_PRECEDENCE: Readonly<Record<CompiledChange["kind"], number>> = {
	removed: 0,
	changed: 1,
	added: 2,
};

export type Operation = {
	readonly file: string;
	readonly instance: string;
	readonly from?: string;
} & (
	| { readonly kind: "write"; readonly bytes: Uint8Array }
	| { readonly kind: "folder" }
	| { readonly kind: "remove" }
	| { readonly kind: "prune" }
);

export interface MovedFile {
	readonly bytes: Uint8Array;
	readonly rel?: string;
}

export type Intent =
	| {
			readonly kind: "write";
			readonly instance: string;
			readonly file: string;
			readonly bytes: Uint8Array;
			readonly from?: string;
	  }
	| {
			readonly kind: "folder";
			readonly instance: string;
			readonly file: string;
			readonly from?: string;
	  }
	| {
			readonly kind: "gone";
			readonly instance: string;
			readonly file: string;
			readonly from?: string;
			readonly folder?: true;
	  }
	| {
			readonly kind: "kept";
			readonly instance: string;
			readonly file: string;
			readonly from: string;
			readonly reason: string;
	  }
	| {
			readonly kind: "refused";
			readonly instance: string;
			readonly reason: string;
	  }
	| {
			readonly kind: "refusedMove";
			readonly instance: string;
			readonly moved: readonly MovedFile[];
			readonly reason: string;
	  };

export type GoneIntent = Extract<Intent, { kind: "gone" }>;

export type KeptIntent = Extract<Intent, { kind: "kept" }>;

export type HoldIntent = Extract<
	Intent,
	{ kind: "kept" | "refused" | "refusedMove" }
>;

export type ChangeIntent = Exclude<Intent, HoldIntent>;

export const isHold = (intent: Intent): intent is HoldIntent =>
	intent.kind === "kept" ||
	intent.kind === "refused" ||
	intent.kind === "refusedMove";

export function intentOf(operation: Operation): ChangeIntent {
	switch (operation.kind) {
		case "write":
		case "folder":
			return operation;
		case "remove":
			return { ...operation, kind: "gone" };
		case "prune":
			return { ...operation, kind: "gone", folder: true };
	}
}

export interface Rename {
	readonly from: string;
	readonly to: string;
}

export interface Expected {
	readonly file: string;
	readonly instance: readonly string[];
}

export class MirrorPlan implements SyncbackPlan {
	readonly changes: readonly SyncbackChange[];
	readonly compiled: readonly CompiledChange[];

	constructor(
		readonly project: ResolvedConfig,
		readonly unplaced: readonly UnplacedInstance[],
		compiled: readonly CompiledChange[],
		readonly operations: readonly Operation[],
		private readonly before: ReadonlyMap<string, Uint8Array | undefined>,
		readonly expected: readonly Expected[],
		readonly listed: readonly SyncbackChange[],
		readonly leftBehind: readonly LeftBehind[] = [],
		readonly goneFolders: readonly string[] = [],
		readonly renames: readonly Rename[] = []
	) {
		this.compiled = outermost(compiled);
		this.changes = withoutRemovedInside([
			...operations.map(({ kind, file }) => ({
				kind: (kind === "remove" || kind === "prune"
					? "remove"
					: "write") as SyncbackChange["kind"],
				file,
			})),
			...renames.flatMap(({ from, to }) => [
				{ kind: "remove" as const, file: from },
				{ kind: "write" as const, file: to },
			]),
		]);
	}

	/**
	 * The plan once links are settled: `dropped` are the operations that went
	 * through a link and are gone, `operations` the ones now in the plan.
	 */
	withLinks(
		operations: readonly Operation[],
		dropped: readonly Operation[],
		renames: readonly Rename[],
		leftBehind: readonly LeftBehind[]
	): MirrorPlan {
		const gone = new Set(dropped.map(({ file }) => file));
		const listed = this.listed.filter(({ file }) => !gone.has(file));
		const shown = new Set(
			listed.map(({ kind, file }) => `${kind} ${file}`)
		);
		const show = (kind: SyncbackChange["kind"], file: string) => {
			if (!shown.has(`${kind} ${file}`)) listed.push({ kind, file });
		};
		for (const { kind, file } of operations)
			if (kind === "remove") show("remove", file);
		for (const { from, to } of renames) {
			show("remove", from);
			show("write", to);
		}
		return new MirrorPlan(
			this.project,
			this.unplaced,
			this.compiled,
			operations,
			this.before,
			this.expected,
			withoutRemovedInside(listed),
			leftBehind,
			this.goneFolders,
			renames
		);
	}

	withOperations(
		operations: readonly Operation[],
		unplaced: readonly UnplacedInstance[],
		leftBehind: readonly LeftBehind[],
		kept: readonly string[]
	): MirrorPlan {
		const removing = (list: readonly Operation[]) =>
			new Set(
				list
					.filter(({ kind }) => kind === "remove" || kind === "prune")
					.map(({ file }) => file)
			);
		const earlier = removing(this.operations);
		const now = removing(operations);
		const writing = (list: readonly Operation[]) =>
			new Set(
				list
					.filter(({ kind }) => kind === "write")
					.map(({ file }) => file)
			);
		const wrote = writing(this.operations);
		const writes = writing(operations);
		const listed = this.listed.filter(({ kind, file }) =>
			kind === "remove"
				? (!earlier.has(file) || now.has(file)) &&
					!kept.some((held) => isInside(held, file))
				: !wrote.has(file) || writes.has(file)
		);
		const shown = new Set(listed.map(({ file }) => file));
		for (const file of now)
			if (!shown.has(file)) listed.push({ kind: "remove", file });
		return new MirrorPlan(
			this.project,
			[...this.unplaced, ...unplaced],
			this.compiled,
			operations,
			this.before,
			this.expected,
			withoutRemovedInside(listed),
			[...this.leftBehind, ...leftBehind],
			this.goneFolders,
			this.renames
		);
	}

	async isCurrent(fileSystemService: FileSystemService): Promise<boolean> {
		for (const [file, bytes] of this.before)
			if (!sameBytes(await bytesOf(fileSystemService, file), bytes))
				return false;
		return true;
	}
}

export function withoutRemovedInside(
	changes: readonly SyncbackChange[]
): SyncbackChange[] {
	const removed = new Set(
		changes.filter(({ kind }) => kind === "remove").map(({ file }) => file)
	);
	return changes.filter(
		({ kind, file }) =>
			kind !== "remove" ||
			![...ancestors(file)].some((dir) => removed.has(dir))
	);
}

export function sameBytes(
	a: Uint8Array | undefined,
	b: Uint8Array | undefined
): boolean {
	if (a === b) return true;
	if (a === undefined || b === undefined || a.length !== b.length)
		return false;
	for (let at = 0; at < a.length; at++) if (a[at] !== b[at]) return false;
	return true;
}

export async function bytesOf(
	fileSystemService: FileSystemService,
	file: string
): Promise<Uint8Array | undefined> {
	return (await fileSystemService.isFile(file))
		? await fileSystemService.readFileBytes(file)
		: undefined;
}

function outermost(changes: readonly CompiledChange[]): CompiledChange[] {
	const kinds = new Map<string, CompiledChange["kind"]>();
	for (const { instance, kind } of changes) {
		const listed = kinds.get(instance);
		if (
			listed === undefined ||
			KIND_PRECEDENCE[kind] > KIND_PRECEDENCE[listed]
		)
			kinds.set(instance, kind);
	}
	return [...kinds]
		.filter(([instance, kind]) => {
			const names = instance.split("/");
			return !names.slice(1).some((_, depth) => {
				const above = kinds.get(instanceKey(names.slice(0, depth + 1)));
				return (
					above === "removed" ||
					(above === "added" && kind === "added")
				);
			});
		})
		.map(([instance, kind]) => ({ instance, kind }))
		.sort((a, b) => {
			const [left, right] = [a, b].map(({ instance }) =>
				instance.split("/")
			);
			for (let at = 0; at < Math.min(left.length, right.length); at++)
				if (left[at] !== right[at])
					return compareByCodePoint(left[at], right[at]);
			return left.length - right.length;
		});
}
