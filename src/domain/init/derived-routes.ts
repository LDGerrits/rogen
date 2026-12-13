import path from "path";
import { normalizeDir } from "../../base/path.js";
import { DeclaredKeys } from "../config/declared-keys.js";
import { isSupportedService } from "../roblox/supported-services.js";
import { RemovedMount, rojoPathTarget } from "../rojo/rojo-project.js";
import { StarterProject } from "./starter-project.js";
import { instanceKey } from "../roblox/roblox.js";

const ONLY_DIRECT = "only a folder directly in a source path becomes a route";

export interface UnroutedMount {
	readonly target: string;
	readonly node: string;
	readonly mount: RemovedMount;
	readonly atRoot: boolean;
	readonly reason: string;
}

export interface NarrowedMount {
	readonly node: string;
	readonly target: string;
	readonly folders: readonly { folder: string; landing: string }[];
}

export class DerivedRoutes {
	readonly routes = new Map<string, string>();
	readonly fallback: string | undefined;
	readonly unrouted: UnroutedMount[] = [];
	readonly narrowed: NarrowedMount | undefined;

	constructor(
		removed: readonly RemovedMount[],
		sourcePaths: readonly string[]
	) {
		const roots = sourcePaths.map(normalizeDir);
		let rootTarget: string | undefined;
		let rootMount: string | undefined;
		const routed: { folder: string; landing: string }[] = [];
		const mountsOf = new Map<string, number>();
		for (const { path: rojoPath } of removed) {
			const target = normalizeDir(rojoPathTarget(rojoPath));
			mountsOf.set(target, (mountsOf.get(target) ?? 0) + 1);
		}
		for (const mount of removed) {
			const { path: rojoPath, instancePath } = mount;
			const target = normalizeDir(rojoPathTarget(rojoPath));
			const node = instanceKey(instancePath);
			const landing = instancePath.join("/");
			const reachable =
				isSupportedService(instancePath[0]) &&
				instancePath.every((name) => !name.includes("/"));
			if (roots.includes(target)) {
				if (reachable && rootTarget === undefined) {
					rootTarget = landing;
					rootMount = target;
				} else if (!reachable)
					this.unrouted.push({
						target,
						node,
						mount,
						atRoot: true,
						reason: "no service holds the node it lands on",
					});
				continue;
			}
			const key = path.posix.basename(target);
			const direct = roots.includes(path.posix.dirname(target));
			const feature = DerivedRoutes.featureLanding(
				roots,
				target,
				instancePath
			);
			const routeLanding = direct ? landing : feature;
			const identity = DeclaredKeys.identityOf(key);
			const taken = [...this.routes].some(
				([other, otherLanding]) =>
					DeclaredKeys.identityOf(other) === identity &&
					(direct || otherLanding !== feature)
			);
			const reason =
				routeLanding === undefined
					? ONLY_DIRECT
					: !DeclaredKeys.isName(key)
						? `${key} is not a valid route name`
						: !reachable
							? "no service holds the node it lands on"
							: mountsOf.get(target)! > 1
								? "its folder is mounted more than once"
								: taken
									? `another folder already took the route name ${key}`
									: !direct &&
										  Object.keys(mount.settings).length > 0
										? "a route can't carry the settings of a feature's node"
										: undefined;
			if (reason === undefined) {
				this.routes.set(key, routeLanding!);
				if (direct) routed.push({ folder: target, landing });
			} else
				this.unrouted.push({
					target,
					node,
					mount,
					atRoot: false,
					reason,
				});
		}
		const folders = routed.filter(
			({ folder }) => path.posix.dirname(folder) === rootMount
		);
		this.narrowed =
			rootTarget !== undefined &&
			rootMount !== undefined &&
			folders.length > 0
				? { node: rootTarget, target: rootMount, folders }
				: undefined;
		this.fallback =
			rootTarget ??
			[...this.routes].find(
				([key]) => DeclaredKeys.identityOf(key) === "shared"
			)?.[1];
	}

	static featureLanding(
		roots: readonly string[],
		target: string,
		instancePath: readonly string[]
	): string | undefined {
		const feature = path.posix.dirname(target);
		return roots.includes(path.posix.dirname(feature)) &&
			instancePath.length > 1 &&
			instancePath.at(-1) === path.posix.basename(feature)
			? instancePath.slice(0, -1).join("/")
			: undefined;
	}

	static of(
		project: StarterProject,
		sourcePaths: readonly string[]
	): DerivedRoutes | undefined {
		const removed = project.withoutNodesIn(sourcePaths)?.removed;
		if (!removed) return undefined;
		const derived = new DerivedRoutes(removed, sourcePaths);
		return derived.routes.size > 0 ||
			derived.fallback !== undefined ||
			derived.unrouted.length > 0
			? derived
			: undefined;
	}
}
