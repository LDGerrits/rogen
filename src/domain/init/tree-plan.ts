import path from "path";
import { containsPosix, joinPosix, normalizeDir } from "../../base/path.js";
import { joinedWithAnd, joinedWithOr } from "../../base/strings.js";
import {
	Diagnostic,
	warningDiagnostic,
} from "../../platform/diagnostics/diagnostic.js";
import {
	DEFAULT_CONFIG_FILE,
	DEFAULT_SOURCE_PATH,
	RogenConfig,
} from "../config/config.js";
import { instanceKey } from "../roblox/roblox.js";
import {
	MountedPath,
	RemovedMount,
	RojoPath,
	rojoPathTarget,
} from "../rojo/rojo-project.js";
import { RojoFile } from "../rojo/rojo.js";
import { SyncRules } from "../rojo/sync-rules.js";
import { Mount } from "../toolchain/toolchain.js";
import { DerivedRoutes } from "./derived-routes.js";
import { InitKind } from "./init-service.js";
import { SampleGame } from "./sample-game.js";
import { StarterProject } from "./starter-project.js";

export type TreeChoice =
	{ readonly kind: "new" } | { readonly kind: "lift"; readonly from: string };

export type ProjectTree =
	| {
			readonly kind: "new";
			readonly game?: SampleGame;
	  }
	| {
			readonly kind: "template";
			readonly template: Exclude<InitKind, "place">;
			readonly project: StarterProject;
	  }
	| {
			readonly kind: "lift";
			readonly from: string;
			readonly project: StarterProject;
	  }
	| {
			readonly kind: "rojoTemplate";
			readonly project: StarterProject;
	  };

type LiftedTree = Extract<ProjectTree, { kind: "lift" | "rojoTemplate" }>;

interface TreeInputs {
	readonly tree: ProjectTree;
	readonly mounts: readonly Mount[];
	readonly dirs: readonly string[];
	readonly derived: DerivedRoutes | undefined;
	readonly landings: readonly string[];
	readonly literal: readonly string[];
	readonly bare: readonly string[];
}

const describeMount = ({ instancePath }: MountedPath): string =>
	instanceKey(instancePath);

export interface NarrowedMountWarning extends Diagnostic {
	readonly narrowedNode: string;
}

export const narrowedNodeOf = (warning: Diagnostic): string | undefined =>
	(warning as Partial<NarrowedMountWarning>).narrowedNode;

export class TreePlan {
	private constructor(
		readonly fields: RogenConfig,
		readonly notes: readonly string[],
		readonly edits: readonly string[],
		readonly warnings: readonly Diagnostic[] = []
	) {}

	static of({
		tree,
		mounts,
		dirs,
		derived,
		landings,
		literal,
		bare,
	}: TreeInputs): TreePlan {
		switch (tree.kind) {
			case "lift":
			case "rojoTemplate":
				return TreePlan.lifted(
					tree,
					mounts,
					dirs,
					derived,
					landings,
					literal,
					bare
				);
			case "template":
				return new TreePlan(
					tree.project.toConfig(),
					[
						`Started a ${tree.template} project: its tree mounts ${tree.project.mountedFolders().join(", ")}, and Rogen adds no routes to a ${tree.template}.`,
					],
					[]
				);
			case "new":
				return new TreePlan(
					StarterProject.fromMounts(mounts, tree.game).toConfig(),
					[],
					[]
				);
		}
	}

	private static lifted(
		tree: LiftedTree,
		mounts: readonly Mount[],
		dirs: readonly string[],
		derived: DerivedRoutes | undefined,
		landings: readonly string[],
		literal: readonly string[],
		bare: readonly string[]
	): TreePlan {
		const { project } = tree;
		const stripped = project.withoutNodesIn(dirs);
		const removed = stripped?.removed ?? [];
		const carried = (mount: RemovedMount) =>
			Object.keys(mount.settings).length > 0;
		const unrouted = derived?.unrouted ?? [];
		const restored = unrouted.filter(({ atRoot }) => !atRoot);
		const dropped = unrouted.filter(
			({ mount, atRoot }) => carried(mount) && atRoot
		);
		const placeOf = ({ instancePath }: MountedPath) =>
			instancePath.join("/");
		const unroutedPlaces = new Set(
			unrouted.map(({ mount }) => placeOf(mount))
		);
		const routedMounts = removed.filter(
			(mount) =>
				carried(mount) &&
				!unroutedPlaces.has(placeOf(mount)) &&
				landings.includes(placeOf(mount))
		);
		const emptyFolders = removed.filter(
			(mount) =>
				!carried(mount) &&
				!unroutedPlaces.has(placeOf(mount)) &&
				landings.includes(placeOf(mount)) &&
				bare.includes(normalizeDir(rojoPathTarget(mount.path)))
		);
		const settled = stripped
			? stripped.project
					.withMountsReturned(
						restored.map(({ mount }) => mount),
						true
					)
					.withMountsReturned(routedMounts, false)
					.withEmptyFolders(emptyFolders)
			: project;
		const outers = removed.filter(
			(other) =>
				landings.includes(placeOf(other)) &&
				!unroutedPlaces.has(placeOf(other))
		);
		const treeMounts = settled.mountedPlaces();
		const syntaxMounts = literal
			.filter(
				(folder) =>
					!treeMounts.some(({ path: mounted }) =>
						containsPosix(
							normalizeDir(rojoPathTarget(mounted)),
							folder
						)
					)
			)
			.map((folder) => ({ path: folder, instancePath: [] }));
		const alsoMounted = TreePlan.withoutNested(
			[
				...treeMounts.map((mount) => ({ mount, syntax: false })),
				...syntaxMounts.map((mount) => ({ mount, syntax: true })),
			].flatMap(({ mount, syntax }) => {
				const target = normalizeDir(rojoPathTarget(mount.path));
				return outers
					.filter(
						(other) =>
							normalizeDir(rojoPathTarget(other.path)) !==
								target &&
							containsPosix(
								normalizeDir(rojoPathTarget(other.path)),
								target
							)
					)
					.map((other) => ({
						...TreePlan.firstPlace(project, other, mount, target),
						syntax,
					}))
					.filter(
						(place) =>
							place.instancePath.join("/") !== placeOf(mount)
					);
			})
		);
		const mounted = settled.withMountsAt(alsoMounted).withMounts(mounts);
		const kept = project.keptMounts(dirs).map(describeMount);
		const restoredPlaces = new Set(
			restored.map(({ mount }) => placeOf(mount))
		);
		const leftOutMounts = removed.filter(
			(mount) => !restoredPlaces.has(placeOf(mount))
		);
		const leftOut = leftOutMounts.map(({ instancePath }) =>
			instanceKey(instancePath)
		);
		const leftOutDirs = dirs.filter((dir) =>
			leftOutMounts.some((mount) =>
				containsPosix(
					normalizeDir(dir),
					normalizeDir(rojoPathTarget(mount.path))
				)
			)
		);
		const unroutable = unrouted.filter(
			({ mount }) => !restoredPlaces.has(placeOf(mount))
		);
		const { added, skipped } = mounted;
		const resource = tree.kind === "lift" ? tree.from : DEFAULT_CONFIG_FILE;
		return new TreePlan(
			mounted.project.toConfig(),
			[
				...(tree.kind === "lift"
					? TreePlan.liftNotes(
							tree.from,
							project,
							leftOut,
							leftOutDirs
						)
					: [
							`${DEFAULT_SOURCE_PATH} is laid out as Rojo's place template, so ${DEFAULT_CONFIG_FILE} places its folders where the project file of 'rojo init' does.`,
						]),
				...(routedMounts.length > 0
					? [
							`Kept what ${joinedWithAnd(routedMounts.map(({ instancePath }) => instanceKey(instancePath)))} set in the tree, on the node the route lands on.`,
						]
					: []),
				...restored.map(
					({ node, mount, reason }) =>
						`Kept ${node} in the tree as a $path mount, since ${carried(mount) ? "a route can't carry its settings" : `no route can make it: ${reason}`}.`
				),
				...alsoMounted.map(({ instancePath, path: mounted, syntax }) =>
					syntax
						? `Mounted ${normalizeDir(rojoPathTarget(mounted))} at ${instanceKey(instancePath)}, since Rogen reads its name as route syntax.`
						: `Mounted ${normalizeDir(rojoPathTarget(mounted))} at ${instanceKey(instancePath)} too, where Rojo had it inside ${instanceKey(instancePath.slice(0, -1))}, since a route leaves out a folder that the tree mounts.`
				),
				...(kept.length > 0
					? [
							`Kept ${joinedWithAnd(kept)} in the tree as ${kept.length === 1 ? "a $path mount" : "$path mounts"}, since ${kept.length === 1 ? "its folder holds an init file, which Rojo reads" : "their folders hold an init file, which Rojo reads"} as the instance of the folder itself and a route can't.`,
						]
					: []),
				...(unroutable.length > 0
					? [
							`Couldn't route ${joinedWithOr(
								unroutable.map(({ node }) => node)
							)}, and a mount of a whole source path can't stay in the tree: ${unroutable[0].reason}. Give its folder a marker file such as ${path.posix.basename(unroutable[0].target)}/@server, or move it up into a source path.`,
						]
					: []),
				...(added.length > 0
					? [
							`Added ${joinedWithAnd(added)} to ${DEFAULT_CONFIG_FILE}.`,
						]
					: []),
				...(skipped.length > 0
					? [
							`Didn't add ${joinedWithAnd(skipped)} to ${DEFAULT_CONFIG_FILE}, since it already has ${skipped.length === 1 ? "a node" : "nodes"} there.`,
						]
					: []),
			],
			stripped
				? []
				: [
						`Remove the nodes in the tree of ${DEFAULT_CONFIG_FILE} that point into ${joinedWithOr(dirs)}; Rogen generates those now.`,
					],
			[
				...dropped.map(({ node, mount }) =>
					warningDiagnostic(
						"init.settingsDropped",
						{ resource },
						`${node} set ${joinedWithAnd(Object.keys(mount.settings))}, which ${DEFAULT_CONFIG_FILE} drops, since no route lands on it. Add them to its tree by hand.`
					)
				),
				...TreePlan.narrowedWarnings(resource, derived, landings),
			]
		);
	}

	private static firstPlace(
		project: StarterProject,
		outer: RemovedMount,
		mount: MountedPath,
		target: string
	): { instancePath: string[]; path: RojoPath; target: string } {
		const from = normalizeDir(rojoPathTarget(outer.path));
		const names = path.posix.relative(from, target).split("/");
		const folderAt = (count: number) =>
			joinPosix(from, ...names.slice(0, count));
		const initAt = names.findIndex((_, at) =>
			project.holdsInit(folderAt(at + 1))
		);
		if (initAt >= 0)
			return {
				instancePath: [
					...outer.instancePath,
					...names.slice(0, initAt + 1),
				],
				path: folderAt(initAt + 1),
				target: folderAt(initAt + 1),
			};
		const file = RojoFile.at(target, SyncRules.DEFAULT);
		if (file.isProject) {
			const folder = path.posix.dirname(target);
			return {
				instancePath: [
					...outer.instancePath,
					...names.slice(0, -2),
					project.projectNameOf(folder),
				],
				path: folder,
				target: folder,
			};
		}
		if (project.holdsProject(target))
			return {
				instancePath: [
					...outer.instancePath,
					...names.slice(0, -1),
					project.projectNameOf(target),
				],
				path: mount.path,
				target,
			};
		return {
			instancePath: [
				...outer.instancePath,
				...(file.kind === undefined
					? names
					: [...names.slice(0, -1), file.instanceName]),
			],
			path: mount.path,
			target,
		};
	}

	private static withoutNested<
		T extends { instancePath: readonly string[]; target: string },
	>(places: readonly T[]): T[] {
		return places.filter(
			(place) =>
				!places.some(
					(outer) =>
						outer.target !== place.target &&
						containsPosix(outer.target, place.target) &&
						place.instancePath.join("/") ===
							[
								...outer.instancePath,
								...path.posix
									.relative(outer.target, place.target)
									.split("/")
									.slice(0, -1),
								place.instancePath.at(-1),
							].join("/")
				)
		);
	}

	private static liftNotes(
		from: string,
		project: StarterProject,
		leftOut: readonly string[],
		leftOutDirs: readonly string[]
	): string[] {
		return [
			`Lifting ${from} into ${DEFAULT_CONFIG_FILE}, since Rogen replaces ${from} on every write.`,
			...(project.takesRoutes
				? []
				: [
						`The root of ${from} is not a DataModel, so ${DEFAULT_CONFIG_FILE} keeps its tree and adds no routes.`,
					]),
			...(leftOut.length > 0
				? [
						`Left out ${joinedWithAnd(leftOut)}, since ${leftOut.length === 1 ? "it points" : "they point"} into ${joinedWithOr(leftOutDirs)} and Rogen generates that code now.`,
					]
				: []),
		];
	}

	private static narrowedWarnings(
		from: string,
		derived: DerivedRoutes | undefined,
		landings: readonly string[]
	): NarrowedMountWarning[] {
		const narrowed = derived?.narrowed;
		if (!narrowed || !landings.includes(narrowed.node)) return [];
		const { folders } = narrowed;
		const one = folders.length === 1;
		return [
			{
				...warningDiagnostic(
					"init.mountNarrowed",
					{ resource: from },
					`${narrowed.node} mounted all of ${narrowed.target}, which holds ${joinedWithAnd(folders.map(({ folder }) => folder))} too. Rogen routes ${one ? "it" : "them"} only to ${joinedWithAnd(folders.map(({ landing }) => landing))}, so a require through ${narrowed.node} breaks. Check with 'rogen where ${one ? folders[0].folder : narrowed.target}'.`
				),
				narrowedNode: narrowed.node,
			},
		];
	}
}
