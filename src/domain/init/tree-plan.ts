import path from "path";
import { normalizeDir } from "../../base/path.js";
import { joinedWithAnd, joinedWithOr } from "../../base/strings.js";
import {
	Diagnostic,
	warningDiagnostic,
} from "../../platform/diagnostics/diagnostic.js";
import { DEFAULT_SOURCE_PATH, RogenConfig } from "../config/config.js";
import {
	MountedPath,
	RemovedMount,
	rojoPathTarget,
} from "../rojo/rojo-project.js";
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
			readonly kind: "inferred";
			readonly layout: "rojoTemplate" | "services";
			readonly project: StarterProject;
	  };

type LiftedTree = Extract<ProjectTree, { kind: "lift" | "inferred" }>;

interface TreeInputs {
	readonly tree: ProjectTree;
	readonly mounts: readonly Mount[];
	readonly dirs: readonly string[];
	readonly derived: DerivedRoutes | undefined;
	readonly landings: readonly string[];
	readonly bare: readonly string[];
	readonly configFile: string;
}

export const namedAfterServices = (folders: readonly string[]): string =>
	folders.length === 1
		? `${folders[0]} is named after the service it goes in`
		: `${joinedWithAnd(folders)} are named after the services they go in`;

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
		bare,
		configFile,
	}: TreeInputs): TreePlan {
		switch (tree.kind) {
			case "lift":
			case "inferred":
				return TreePlan.lifted(
					tree,
					mounts,
					dirs,
					derived,
					landings,
					bare,
					configFile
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
		bare: readonly string[],
		configFile: string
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
		const mounted = settled
			.withoutEmptyNodesToward(landings)
			.withMounts(mounts);
		const restoredPlaces = new Set(
			restored.map(({ mount }) => placeOf(mount))
		);
		const unroutable = unrouted.filter(
			({ mount }) => !restoredPlaces.has(placeOf(mount))
		);
		const { added } = mounted;
		const resource = tree.kind === "lift" ? tree.from : configFile;
		return new TreePlan(
			mounted.project.toConfig(),
			[
				...(tree.kind === "lift"
					? []
					: [TreePlan.layoutNote(tree, configFile)]),
				...(unroutable.length > 0
					? [
							`Couldn't route ${joinedWithOr(
								unroutable.map(({ node }) => node)
							)}, and a mount of a whole source path can't stay in the tree: ${unroutable[0].reason}. Give its folder a marker file such as ${path.posix.basename(unroutable[0].target)}/@server, or move it up into a source path.`,
						]
					: []),
				...(added.length > 0
					? [`Added ${joinedWithAnd(added)} to ${configFile}.`]
					: []),
			],
			stripped
				? []
				: [
						`Remove the nodes in the tree of ${configFile} that point into ${joinedWithOr(dirs)}; Rogen generates those now.`,
					],
			[
				...dropped.map(({ node, mount }) =>
					warningDiagnostic(
						"init.settingsDropped",
						{ resource },
						`${node} set ${joinedWithAnd(Object.keys(mount.settings))}, which ${configFile} drops, since no route lands on it. Add them to its tree by hand.`
					)
				),
				...TreePlan.narrowedWarnings(resource, derived, landings),
			]
		);
	}

	private static layoutNote(
		{ layout, project }: Extract<ProjectTree, { kind: "inferred" }>,
		configFile: string
	): string {
		if (layout === "rojoTemplate")
			return `${DEFAULT_SOURCE_PATH} is laid out as Rojo's place template, so ${configFile} places its folders where the project file of 'rojo init' does.`;
		const folders = project.mountedFolders();
		return `${namedAfterServices(folders)}, so ${configFile} places ${folders.length === 1 ? "it" : "each"} there.`;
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
