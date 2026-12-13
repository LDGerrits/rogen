import path from "path";
import { wrappedWords } from "../../base/strings.js";
import { DeclaredKeys } from "../config/declared-keys.js";
import { InitPlan, PlannedCommand, SummaryRoutes } from "./init-service.js";

export const SUMMARY_WIDTH = 76;
const LABEL_WIDTH = 9;
const OTHER_FILES = "other files";

function wrapped(label: string, text: string, width: number): string[] {
	return wrappedWords(text, width - LABEL_WIDTH).map(
		(one, at) => `${(at === 0 ? label : "").padEnd(LABEL_WIDTH)}${one}`
	);
}

function headline(plan: InitPlan): string | undefined {
	const parts = plan.summary.flatMap((row) =>
		row.area === "Project"
			? [row.text]
			: row.area === "Sample"
				? [`with the ${row.text} sample`]
				: []
	);
	return parts.length > 0 ? parts.join(", ") : undefined;
}

type RouteRow = readonly [string, string];

interface RouteBlock {
	readonly heading: string | undefined;
	readonly rows: readonly RouteRow[];
}

const EVERY_PLACE = "Every place";
const FEATURE_FOLDERS = "Feature folders";

function rowsOf(routes: SummaryRoutes["routes"]): RouteRow[] {
	const { [DeclaredKeys.FALLBACK_ROUTE]: rest, ...keyed } = routes;
	return [
		...Object.entries(keyed),
		...(rest ? [[OTHER_FILES, rest] as const] : []),
	];
}

const headingOf = (label: string | undefined, where: string) =>
	(label && where ? `${label}: ${where}` : (label ?? where)) || undefined;

/**
 * One block for each config, and with several, the routes every config has
 * alike in a block of their own above them.
 */
function routeBlocks(summaries: readonly SummaryRoutes[]): RouteBlock[] {
	const configs = summaries.map(({ config, sourcePaths, routes, kept }) => ({
		config,
		where: sourcePaths.join(", "),
		rows: rowsOf(routes),
		kept: kept ?? [],
	}));
	if (configs.length < 2)
		return configs.flatMap(({ config, where, rows, kept }) => {
			const own = rows.filter(([key]) => kept.includes(key));
			const features = rows.filter(([key]) => !kept.includes(key));
			return own.length > 0 && features.length > 0
				? [
						{ heading: headingOf(config, where), rows: own },
						{ heading: FEATURE_FOLDERS, rows: features },
					]
				: [{ heading: headingOf(config, where), rows }];
		});
	const [first] = configs;
	const shared = first.rows.filter(([key, target]) =>
		configs.every(({ rows }) =>
			rows.some(([other, at]) => other === key && at === target)
		)
	);
	const sameWhere = configs.every(({ where }) => where === first.where);
	return [
		...(shared.length > 0 || sameWhere
			? [
					{
						heading: headingOf(
							EVERY_PLACE,
							sameWhere ? first.where : ""
						),
						rows: shared,
					},
				]
			: []),
		...configs.map(({ config, where, rows }) => ({
			heading: headingOf(config, sameWhere ? "" : where),
			rows: rows.filter(
				([key]) => !shared.some(([other]) => other === key)
			),
		})),
	];
}

function routeLines(summaries: readonly SummaryRoutes[]): string[] {
	const blocks = routeBlocks(summaries);
	const keyWidth = Math.max(
		...blocks.flatMap(({ rows }) => rows.map(([key]) => key.length))
	);
	return blocks.flatMap(({ heading, rows }) => [
		...(heading ? [heading] : []),
		...rows.map(
			([key, target]) => `  ${key.padEnd(keyWidth)}  → ${target}`
		),
	]);
}

/** The folder a file lands in, or the file itself at the root. */
function topLevel(fileName: string): string {
	const [first, ...rest] = fileName.split("/");
	return rest.length > 0 ? `${first}/` : fileName;
}

// A command's arguments after `--` only tune the tool it starts.
const shortCommand = ({ command }: PlannedCommand) => command.split(" -- ")[0];

export class InitSummary {
	static lines(plan: InitPlan, width = SUMMARY_WIDTH): string[] {
		const sections: string[][] = [];
		const title = headline(plan);
		if (title) sections.push([title]);
		const routes = routeLines(
			plan.summary.flatMap((row) =>
				row.area === "Code" ? [row.routes] : []
			)
		);
		if (routes.length > 0) sections.push(routes);

		const written = new Set(
			plan.files
				.filter(({ addition }) => addition === undefined)
				.map(({ fileName }) => topLevel(fileName))
		);
		const configs = plan.configs.map((config) =>
			path.posix.basename(config)
		);
		const writes = [
			...configs.filter((config) => written.has(config)),
			...[...written].filter(
				(one) => !configs.includes(one) && !one.endsWith("/")
			),
			...[...written].filter((one) => one.endsWith("/")),
		];
		const edits = plan.files
			.filter(({ addition }) => addition !== undefined)
			.map(({ fileName }) => fileName);
		const runs = [
			...(plan.gitInit ? ["git init"] : []),
			...(plan.scaffold ? [shortCommand(plan.scaffold.command)] : []),
			...plan.commands.map(shortCommand),
		];
		const renames = plan.moves.map(({ from, to }) =>
			path.posix.dirname(from) === path.posix.dirname(to)
				? `${from} → ${path.posix.basename(to)}`
				: `${from} → ${to}`
		);
		const rows: [string, string][] = [
			...(writes.length > 0 || edits.length === 0
				? [
						["Writes", writes.join(", ") || "nothing"] as [
							string,
							string,
						],
					]
				: []),
			...(edits.length > 0
				? [["Edits", edits.join(", ")] as [string, string]]
				: []),
			...(renames.length > 0
				? [["Renames", renames.join(", ")] as [string, string]]
				: []),
			...(runs.length > 0
				? [["Runs", runs.join(", ")] as [string, string]]
				: []),
			...plan.warnings.map(({ message }): [string, string] => [
				"Warning",
				message,
			]),
		];
		sections.push(
			rows.flatMap(([area, text]) => wrapped(area, text, width))
		);
		return sections.flatMap((section, at) =>
			at === 0 ? section : ["", ...section]
		);
	}
}
