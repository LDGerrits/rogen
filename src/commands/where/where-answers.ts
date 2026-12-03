import { InstanceReference } from "../../domain/roblox/roblox.js";
import { groupBy } from "../../base/collections.js";
import { containsPath } from "../../base/path.js";
import { joinedBriefly } from "../../base/strings.js";
import { configPath } from "../../platform/config/config-path.js";
import { rojoPathTarget } from "../../domain/rojo/rojo-project.js";
import {
	Asked,
	ConfigLocations,
	FileLocation,
	InstanceFix,
	LocatedDiagnosis,
	LocatedVerdict,
	Locations,
} from "../../domain/write/write-service.js";
import {
	Diagnostic,
	isError,
	uniqueDiagnostics,
} from "../../platform/diagnostics/diagnostic.js";

interface FileAnswer {
	readonly kind: "file";
	readonly config: string;
	readonly location: FileLocation;
	readonly root: string;
	readonly instance?: string;
	readonly line?: number;
	readonly diagnostics: readonly Diagnostic[];
}

interface InstanceAnswer {
	readonly kind: "instance";
	readonly config: string;
	readonly instance: string;
	readonly folders: readonly string[];
	readonly fixes: readonly InstanceFix[];
}

export type Answer = FileAnswer | InstanceAnswer;

interface Routeless {
	readonly file: string;
	readonly mounts: readonly string[];
}

const MOUNTS_LISTED = 3;

export const hasError = (answer: Answer): boolean =>
	answer.kind === "file" && answer.diagnostics.some(isError);

const sourceOf = (answer: Answer): string =>
	answer.kind === "file"
		? `${answer.location.source}${answer.line === undefined ? "" : `:${answer.line}`}`
		: answer.instance;

export class WhereAnswers {
	readonly errors: readonly Diagnostic[];
	readonly stops: readonly Diagnostic[];
	readonly failing: readonly Diagnostic[];
	readonly elsewhere: readonly Diagnostic[];
	readonly whyEmpty: readonly Diagnostic[];
	readonly configCount: number;
	readonly sourcePaths: readonly string[];
	private readonly routeless: readonly Routeless[];
	private readonly lineNotes: readonly string[];
	private readonly answers: Answer[];
	private readonly sorted: boolean;
	private readonly asked: readonly Asked[];

	constructor(locations: Locations) {
		const { everyFile, asked, configs } = locations;
		this.asked = asked;
		this.sourcePaths = configs.flatMap(({ config }) => config.sourcePaths);
		this.sorted = everyFile;
		const verdict = new LocatedVerdict(locations);
		const { diagnoses } = verdict;
		const answers = configs.flatMap((located, at) =>
			answersOf(located, diagnoses[at])
		);
		this.answers = locations.named ? answers : placingFirst(answers);
		this.configCount =
			new Set(this.answers.map(({ config }) => config)).size ||
			configs.length;
		const answered = new Set(answers.map(({ config }) => config));
		this.routeless = configs
			.filter(
				({ config }) =>
					config.routes.size === 0 && !answered.has(config.file)
			)
			.map(({ config }) => ({
				file: config.file,
				mounts: config.project
					.mountedPaths()
					.map(({ path }) => rojoPathTarget(path)),
			}));
		this.lineNotes = [
			...new Set(
				configs.flatMap(({ instances }) =>
					instances.flatMap(({ reference, askedLine }) =>
						askedLine === undefined
							? []
							: [
									`${reference.text} is not a script, so it has no line ${askedLine}. Name a script inside it to place a line.`,
								]
					)
				)
			),
		];
		this.stops = verdict.stops;
		this.errors = verdict.errors;
		this.failing = verdict.failing;
		this.elsewhere = verdict.elsewhere;
		this.whyEmpty =
			this.answers.length > 0 || this.stops.length > 0
				? []
				: uniqueDiagnostics(
						diagnoses.flatMap(
							({ placingNothing }) => placingNothing
						)
					);
	}

	notes(cwd: string): string[] {
		const bare = this.routeless.filter(({ mounts }) => mounts.length === 0);
		return [
			...this.lineNotes,
			...(bare.length > 0
				? [
						`${bare.map(({ file }) => configPath(cwd, file)).join(", ")} ${bare.length === 1 ? "has" : "have"} no routes, so ${bare.length === 1 ? "it places" : "they place"} no file. Name a file to see how Rojo reads it.`,
					]
				: []),
			...this.routeless
				.filter(({ mounts }) => mounts.length > 0)
				.map(
					({ file, mounts }) =>
						`${configPath(cwd, file)} has no routes; its tree mounts ${joinedBriefly(mounts, MOUNTS_LISTED)}. Name a file to see how Rojo reads it.`
				),
		];
	}

	bySource(): Answer[][] {
		const bySource = groupBy(this.answers, sourceOf);
		const sources = [...bySource.keys()].filter(
			(source) =>
				![...bySource.keys()].some((other) =>
					other.startsWith(`${source}:`)
				)
		);
		if (this.sorted) sources.sort();
		else if (this.asked.length > 1) {
			const rank = new Map(
				sources.map((source) => [
					source,
					Math.min(...bySource.get(source)!.map(this.askedAt)),
				])
			);
			sources.sort((a, b) => rank.get(a)! - rank.get(b)!);
		}
		return sources.map((source) =>
			bySource
				.get(source)!
				.filter(
					({ config }, at, all) =>
						all.findIndex((other) => other.config === config) === at
				)
		);
	}

	private readonly askedAt = (answer: Answer): number => {
		const at = this.asked.findIndex((entry) =>
			"instance" in entry
				? entry.instance === answer.instance
				: answer.kind === "file" &&
					containsPath(entry.path, answer.location.source)
		);
		return at === -1 ? this.asked.length : at;
	};

	byInstance(): Map<string, Map<string, FileAnswer[]>> {
		const placing = this.answers.filter(
			(answer): answer is FileAnswer & { readonly instance: string } =>
				answer.kind === "file" && answer.instance !== undefined
		);
		return new Map(
			[...groupBy(placing, ({ instance }) => instance)].map(
				([instance, all]) => [
					instance,
					groupBy(all, ({ location }) => location.source),
				]
			)
		);
	}

	static withoutOutside(answers: readonly Answer[]): readonly Answer[] {
		const inside = answers.filter(
			(answer) =>
				!(
					answer.kind === "file" &&
					answer.location.status === "outside"
				)
		);
		return inside.length > 0 ? inside : answers;
	}
}

/** For each instance, the answers that place it, or all when none does. */
function placingFirst(answers: readonly Answer[]): Answer[] {
	const placed = new Set(
		answers.flatMap((answer) =>
			answer.kind === "file" && answer.instance !== undefined
				? [answer.instance]
				: []
		)
	);
	return answers.filter(
		(answer) => answer.kind !== "instance" || !placed.has(answer.instance)
	);
}

function answersOf(
	located: ConfigLocations,
	diagnosis: LocatedDiagnosis
): Answer[] {
	const { config, files: locations, instances } = located;
	const { file } = config;
	const answer = (
		location: FileLocation,
		reference?: InstanceReference
	): FileAnswer => ({
		kind: "file",
		config: file,
		location,
		root: config.projectName,
		...(reference && { instance: reference.text }),
		...(reference?.line !== undefined && { line: reference.line }),
		diagnostics: diagnosis.of(location),
	});
	return [
		...locations.map((location) => answer(location)),
		...instances.flatMap(
			({ reference, files, folders, fixes }): Answer[] =>
				files.length > 0
					? files.map((file) => answer(file, reference))
					: [
							{
								kind: "instance",
								config: file,
								instance: reference.text,
								folders,
								fixes,
							},
						]
		),
	];
}
