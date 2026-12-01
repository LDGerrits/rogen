import { groupBy } from "../../base/collections.js";
import { containsPath } from "../../base/path.js";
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
	uniqueDiagnostics,
} from "../../platform/diagnostics/diagnostic.js";

interface FileAnswer {
	readonly kind: "file";
	readonly config: string;
	readonly location: FileLocation;
	readonly root: string;
	readonly instance?: string;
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

const sourceOf = (answer: Answer): string =>
	answer.kind === "file" ? answer.location.source : answer.instance;

export class WhereAnswers {
	readonly errors: readonly Diagnostic[];
	readonly stops: readonly Diagnostic[];
	readonly failing: readonly Diagnostic[];
	readonly elsewhere: readonly Diagnostic[];
	readonly whyEmpty: readonly Diagnostic[];
	readonly configCount: number;
	readonly sourcePaths: readonly string[];
	readonly routeless: readonly string[];
	private readonly answers: Answer[];
	private readonly sorted: boolean;
	private readonly asked: readonly Asked[];

	constructor(locations: Locations) {
		const { everyFile, asked, configs } = locations;
		this.asked = asked;
		this.sourcePaths = configs.flatMap(({ config }) => config.sourcePaths);
		this.routeless = configs
			.filter(({ config }) => config.routes.size === 0)
			.map(({ config }) => config.file);
		this.configCount = configs.length;
		this.sorted = everyFile;
		const verdict = new LocatedVerdict(locations);
		const { diagnoses } = verdict;
		this.answers = configs.flatMap((located, at) =>
			answersOf(located, diagnoses[at])
		);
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

	bySource(): Answer[][] {
		const bySource = groupBy(this.answers, sourceOf);
		const sources = [...bySource.keys()];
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

function answersOf(
	located: ConfigLocations,
	diagnosis: LocatedDiagnosis
): Answer[] {
	const { config, files: locations, instances } = located;
	const { file } = config;
	const answer = (location: FileLocation, instance?: string): FileAnswer => ({
		kind: "file",
		config: file,
		location,
		root: config.projectName,
		...(instance !== undefined && { instance }),
		diagnostics: diagnosis.of(location),
	});
	return [
		...locations.map((location) => answer(location)),
		...instances.flatMap(
			({ reference, files, folders, fixes }): Answer[] =>
				files.length > 0
					? files.map((file) => answer(file, reference.text))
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
