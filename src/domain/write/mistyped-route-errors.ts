import path from "path";
import { compareByCodePoint } from "../../base/collections.js";
import { joinPosix } from "../../base/path.js";
import { joinedWithAnd } from "../../base/strings.js";
import {
	Diagnostic,
	DiagnosticFix,
	errorDiagnostic,
} from "../../platform/diagnostics/diagnostic.js";
import { NameReadings } from "./name-readings.js";
import { RouteGovernance } from "./route-governance.js";
import { RoutedFile } from "./router.js";
import { routeMarkOf } from "./write.js";

const byResource = (a: Diagnostic, b: Diagnostic) =>
	compareByCodePoint(a.resource, b.resource);

function spelledAs(resource: string, key: string): string {
	const name = path.posix.basename(resource);
	const at = name.toLowerCase().indexOf(key.toLowerCase());
	return path.posix.join(
		path.posix.dirname(resource),
		`${name.slice(0, at)}${key}${name.slice(at + key.length)}`
	);
}

export interface MistypedRouteInputs {
	readonly governance: RouteGovernance;
	readonly displaced: ReadonlySet<string>;
	readonly exists: (target: string) => boolean;
	readonly fallback?: FallbackRoute;
}

export type FallbackRoute =
	| { readonly key: string }
	| { readonly target: string; readonly freeKey?: string };

export function mistypedRouteErrors(
	readings: NameReadings,
	{ governance, displaced, exists, fallback }: MistypedRouteInputs
): Diagnostic[] {
	const isMarker = (resource: string) => readings.markers.has(resource);
	const isDisplaced = (resource: string) => displaced.has(resource);
	const isGovernedFolder = (resource: string) =>
		governance.within(resource) !== undefined;
	const governingRoute = (resource: string) => governance.above(resource);
	const isIgnoredAt = (
		governing: string | undefined,
		key: string
	): governing is string => governing !== undefined && governing !== key;
	const isCaseMismatch = (resource: string) =>
		!isMarker(resource) && !isGovernedFolder(resource);

	const renamed = (from: string, to: string | undefined): DiagnosticFix[] =>
		to !== undefined && !exists(to) ? [{ rename: { from, to } }] : [];
	const atError = (
		resource: string,
		written: string,
		key: string,
		message: string,
		to: string | undefined
	): Diagnostic => {
		const governing = governingRoute(resource);
		if (!isIgnoredAt(governing, key))
			return errorDiagnostic(
				"route.strayAt",
				{ resource },
				message,
				renamed(resource, to)
			);
		const kind = readings.entries.has(resource) ? "file" : "folder";
		return errorDiagnostic(
			"route.ignoredAt",
			{ resource },
			`"${written}" does nothing here: the "${governing}" route already governs this ${kind}. Move the ${kind} out of that route, or drop the @ to leave it in "${governing}".`
		);
	};
	const strays = [...readings.misspelt("strayAt")]
		.filter(([resource]) => !isDisplaced(resource))
		.map(([resource, { text, suggestion, notLast, renamedTo }]) =>
			atError(
				resource,
				`@${text}`,
				suggestion.slice(1),
				notLast
					? `"@${text}" must end the name to route it`
					: `"@${text}" names no route; did you mean "${suggestion}"?`,
				renamedTo
			)
		);
	const markers = [...readings.nearMisses]
		.filter(([resource]) => isMarker(resource))
		.map(([resource, key]) => {
			const written = path.posix.basename(resource);
			return atError(
				resource,
				written,
				key,
				`"${written}" names no route; did you mean "${routeMarkOf(key)}"?`,
				spelledAs(resource, key)
			);
		});
	const scriptFolders = new Set(
		[...readings.entries]
			.filter(([, { isInit }]) => isInit)
			.map(([source]) => path.posix.dirname(source))
	);
	const folders = [...readings.nearMisses]
		.filter(([resource]) => isCaseMismatch(resource))
		.map(([resource, key]) => {
			const written = path.posix.basename(resource);
			const inScript = scriptFolders.has(path.posix.dirname(resource));
			const keep = inScript && fallback ? keepAsChild(fallback) : "";
			return errorDiagnostic(
				"route.caseMismatch",
				{ resource },
				`"${written}" differs from the route "${key}" only in letter case, so it routes nothing. Spell it "${key}"${keep}.`,
				inScript ? [] : renamed(resource, spelledAs(resource, key))
			);
		});
	const ignored = [...strays, ...markers].filter(
		({ code }) => code === "route.ignoredAt"
	);
	return [
		...[...strays, ...markers]
			.filter(({ code }) => code === "route.strayAt")
			.sort(byResource),
		...folders.sort(byResource),
		...ignored.sort(byResource),
	];
}

export function ignoredAtErrors(
	nodes: readonly RoutedFile[],
	clashing: ReadonlySet<string>
): Diagnostic[] {
	const ignored = new Map<
		string,
		{ keys: Set<string>; route: string; kind: string; own: OwnRoute }
	>();
	for (const { entry, route, routeMatch, ignoredAts } of nodes)
		for (const { key, dir, marker } of ignoredAts) {
			const resource =
				dir === undefined
					? entry.source
					: joinPosix(entry.sourcePath, dir, marker ?? "");
			if (clashing.has(resource)) continue;
			const kind = dir === undefined ? "file" : "folder";
			const found = ignored.get(resource) ?? {
				keys: new Set<string>(),
				route,
				kind,
				own:
					marker === undefined
						? ownRouteOf(
								path.posix.basename(resource),
								route,
								dir === undefined && routeMatch === "suffix"
							)
						: undefined,
			};
			found.keys.add(key);
			ignored.set(resource, found);
		}
	return [...ignored]
		.sort(([a], [b]) => compareByCodePoint(a, b))
		.map(([resource, { keys, route, kind, own }]) => {
			const many = keys.size > 1;
			const quoted = joinedWithAnd(
				[...keys]
					.sort(compareByCodePoint)
					.map((key) => `"${routeMarkOf(key)}"`)
			);
			const head = `${quoted} ${many ? "do" : "does"} nothing here`;
			if (own === "at")
				return errorDiagnostic(
					"route.ignoredAt",
					{ resource },
					`${head}: a name takes one @, and "${routeMarkOf(route)}" routes this ${kind}. Remove ${quoted}, or remove "${routeMarkOf(route)}" to route it by ${quoted}.`
				);
			if (own === "dot") {
				const suffix = `.${route.toLowerCase()}`;
				return errorDiagnostic(
					"route.ignoredAt",
					{ resource },
					`${head}: the "${suffix}" in the file's own name already routes it by the "${route}" route. To send it elsewhere, move it into a folder named for that route or a folder with its @ marker file, or drop the "${suffix}".`
				);
			}
			return errorDiagnostic(
				"route.ignoredAt",
				{ resource },
				`${head}: the "${route}" route already governs this ${kind}. Move the ${kind} out of that route, or drop ${many ? "the @s" : "the @"} to leave it in "${route}".`
			);
		});
}

type OwnRoute = "at" | "dot" | undefined;

function ownRouteOf(name: string, route: string, byFile: boolean): OwnRoute {
	if (name.includes(routeMarkOf(route))) return "at";
	return byFile && name.includes(`.${route.toLowerCase()}`)
		? "dot"
		: undefined;
}

function keepAsChild(fallback: FallbackRoute): string {
	const add =
		"key" in fallback
			? `a marker file ${routeMarkOf(fallback.key)}`
			: fallback.freeKey !== undefined
				? `the route "${fallback.freeKey}": "${fallback.target}" and a marker file ${routeMarkOf(fallback.freeKey)}`
				: `a route key for "${fallback.target}" and a marker file of @ and that key`;
	return `, or, if the script beside it requires it as a child, add ${add} in it to keep it there`;
}
