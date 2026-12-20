import { isProjectFileConfig } from "../../domain/config/config.js";
import { unescapedGlob } from "../../base/glob.js";
import { defanged, joinedBriefly } from "../../base/strings.js";
import { configPath } from "../../platform/config/config-path.js";
import path from "path";
import { relativeTo, toPosix } from "../../base/path.js";
import {
	FileLocation,
	InstanceFix,
	PlacedLocation,
	requireExpressionOf,
	requireNoteOf,
} from "../../domain/write/write-service.js";
import {
	Diagnostic,
	diagnosticSummary,
	renderDiagnostic,
	uniqueDiagnostics,
} from "../../platform/diagnostics/diagnostic.js";
import { LogService } from "../../platform/log/log-service.js";
import { instanceKey } from "../../domain/roblox/roblox.js";
import { Answer, WhereAnswers, hasError } from "./where-answers.js";

const NAMES_LISTED = 3;

function patternRelativeTo(cwd: string, escaped: string): string {
	const pattern = unescapedGlob(escaped);
	if (!/^([A-Za-z]:)?\//.test(pattern)) return pattern;
	const rooted = (posixPath: string) =>
		posixPath.startsWith("/") ? posixPath : `/${posixPath}`;
	return path.posix.relative(rooted(toPosix(cwd)), rooted(pattern)) || ".";
}

function aboutRelatedFile(diagnostic: Diagnostic, source: string): boolean {
	return (
		toPosix(diagnostic.resource) !== source &&
		(diagnostic.related ?? []).some(
			({ resource }) => toPosix(resource) === source
		)
	);
}

function absentNote(location: FileLocation): string {
	return location.exists ? "" : " · the file does not exist yet";
}

function describeLocation(
	location: FileLocation,
	cwd: string,
	root: string,
	config: string,
	line?: number
): string {
	const relative = (file: string) => relativeTo(cwd, file);
	const synced = location.status === "placed" ? location.synced : undefined;
	const at =
		line === undefined ||
		synced !== undefined ||
		!/\.luau?$/.test(location.source)
			? ""
			: `:${line}`;
	const inCompiled =
		line !== undefined && synced !== undefined
			? ` · line ${line} is in ${relative(synced)}`
			: "";
	const plain = isProjectFileConfig(config);
	return `${relative(location.source)}${at} -> ${outcomeOf(location, cwd, root, plain)}${inCompiled}`;
}

function outcomeOf(
	location: FileLocation,
	cwd: string,
	root: string,
	plain: boolean
): string {
	const keyOf = (instancePath: readonly string[]) =>
		instancePath.length === 0 ? root : instanceKey(instancePath);
	const relative = (file: string) => relativeTo(cwd, file);
	switch (location.status) {
		case "placed": {
			const hoisted = location.hoisted ? " · hoisted by ^" : "";
			return `${instanceKey(location.instancePath)} · route ${location.route} ${location.routeMatch === "fallback" ? "as" : "by"} ${location.routeMatch}${hoisted}${absentNote(location)}`;
		}
		case "compiled":
			return `${instanceKey(location.instancePath)} · compiled from ${relative(location.from)}${absentNote(location)}`;
		case "replaced":
			return `replaced by ${relative(location.by)}`;
		case "displaced":
			return `displaced · the tree defines ${instanceKey(location.node)}`;
		case "unrouted":
			return "unrouted · no route matches it";
		case "mounted":
			if (!location.instancePath)
				return `mounted · the tree mounts it at ${keyOf(location.node)}${absentNote(location)}`;
			return instanceKey(location.instancePath) === keyOf(location.node)
				? `${keyOf(location.node)} · mounted, which Rojo reads${absentNote(location)}`
				: `${instanceKey(location.instancePath)} · inside the mount at ${keyOf(location.node)}, which Rojo reads${absentNote(location)}`;
		case "inProject":
			return `in a nested project · ${relative(location.project)} decides what Rojo reads of its folder`;
		case "ignored":
			return `ignored · matches ${patternRelativeTo(cwd, location.pattern)}`;
		case "skipped":
			return "skipped · the link loops or points at nothing";
		case "extensionCase":
			return "not an instance · its extension is not in lowercase";
		case "blocked":
			return location.own
				? location.by.resource === location.source
					? `not placed · it has an error (${location.by.code})`
					: `not placed · ${relative(location.by.resource)} has an error (${location.by.code})`
				: `not placed · the write stops on ${relative(location.by.resource)} (${location.by.code}); run 'rogen check'`;
		case "outside":
			return plain
				? "not mounted by the tree"
				: "outside the source paths";
		case "notInstance":
			return "not an instance";
		case "missing":
			return location.folder
				? "does not exist · name a file in it to see where it would land"
				: "does not exist";
		case "empty":
			return "empty · no file in it places";
	}
}

type DiagnosticText = (diagnostic: Diagnostic, withResource: boolean) => string;

export class WhereLog {
	constructor(
		private readonly cwd: string,
		private readonly answers: WhereAnswers
	) {}

	private readonly plainText: DiagnosticText = (diagnostic, withResource) =>
		defanged(
			withResource
				? renderDiagnostic(diagnostic, this.cwd)
				: diagnosticSummary(diagnostic, this.cwd)
		);

	lines(): string[] {
		return this.blocks().flatMap(({ lines }) => lines);
	}

	blocks(text: DiagnosticText = this.plainText): {
		lines: string[];
		requireLines: string[];
		requires: string[];
	}[] {
		return this.answers.bySource().map((all) => {
			const answers = WhereAnswers.withoutOutside(all);
			const lines = answers.map((answer) =>
				defanged(this.describe(answer))
			);
			const agreed =
				new Set(answers.map(({ config }) => config)).size ===
					this.answers.configCount &&
				lines.every((line) => line === lines[0]);
			const requires = [
				...new Set(
					answers.flatMap((answer) =>
						answer.kind === "file" && !hasError(answer)
							? (requireExpressionOf(answer.location) ?? [])
							: []
					)
				),
			];
			const requirements = answers.map((answer) =>
				answer.kind === "file" && !hasError(answer)
					? requireNoteOf(answer.location)
					: undefined
			);
			if (agreed || this.answers.configCount === 1)
				return {
					lines: [lines[0], ...this.sharedNotes(answers, text)],
					requireLines: [
						...new Set(
							requirements.filter((line) => line !== undefined)
						),
					].map((line) => `  ${line}`),
					requires,
				};
			return {
				lines: answers.flatMap((answer, index) => [
					`${this.nameOf(answer)}: ${lines[index]}`,
					...this.noted(answer, text),
				]),
				requireLines: answers.flatMap((answer, index) =>
					requirements[index] === undefined
						? []
						: [`  ${this.nameOf(answer)}: ${requirements[index]}`]
				),
				requires,
			};
		});
	}

	print(logService: LogService): void {
		const blocks = this.blocks((diagnostic, withResource) =>
			logService.diagnosticText(diagnostic, withResource)
		);
		logService.annotate(
			uniqueDiagnostics(
				this.answers
					.bySource()
					.flatMap(WhereAnswers.withoutOutside)
					.flatMap((answer) =>
						answer.kind === "file" ? answer.diagnostics : []
					)
			)
		);
		if (blocks.length === 0) {
			if (this.answers.stops.length > 0) return;
			const { whyEmpty } = this.answers;
			if (whyEmpty.length === 0) {
				const empty = this.emptyLine();
				if (empty) logService.result(defanged(empty));
			}
			logService.diagnostics(whyEmpty, { asResult: true });
			return;
		}
		for (const block of blocks) {
			logService.result(block.lines.join("\n"));
			if (block.requireLines.length > 0)
				logService.note(block.requireLines.join("\n"));
			else
				for (const expression of block.requires)
					logService.debug(`require: ${expression}`);
		}
		for (const note of this.answers.notes(this.cwd))
			logService.notice(note);
	}

	emptyLine(): string | undefined {
		const sourcePaths = [
			...new Set(
				this.answers.sourcePaths.map((sourcePath) =>
					relativeTo(this.cwd, sourcePath)
				)
			),
		];
		if (sourcePaths.length > 0)
			return `No files in the source paths (${sourcePaths.join(", ")}).`;
		const notes = this.answers.notes(this.cwd);
		return notes.length > 0 ? notes.join("\n") : undefined;
	}

	private nameOf(answer: Answer): string {
		return defanged(configPath(this.cwd, answer.config));
	}

	private noted(answer: Answer, text: DiagnosticText): string[] {
		if (answer.kind !== "file") return [];
		const { source } = answer.location;
		return answer.diagnostics.map(
			(diagnostic) =>
				`  ${text(diagnostic, aboutRelatedFile(diagnostic, source))}`
		);
	}

	private sharedNotes(
		answers: readonly Answer[],
		text: DiagnosticText
	): string[] {
		const notes = answers.map((answer) => this.noted(answer, text));
		const shared = notes[0].filter((note) =>
			notes.every((own) => own.includes(note))
		);
		return [
			...new Set(shared),
			...answers.flatMap((answer, index) =>
				notes[index]
					.filter((note) => !shared.includes(note))
					.map(
						(note) =>
							`  ${this.nameOf(answer)}: ${note.trimStart()}`
					)
			),
		];
	}

	private whereToAdd(
		folders: readonly string[],
		fixes: readonly InstanceFix[],
		sameName: readonly PlacedLocation[]
	): string {
		const renames = fixes.map(
			({ code, rename }) =>
				` · ${relativeTo(this.cwd, rename.from)} would, renamed to ${
					path.posix.dirname(toPosix(rename.from)) ===
					path.posix.dirname(toPosix(rename.to))
						? path.posix.basename(toPosix(rename.to))
						: relativeTo(this.cwd, rename.to)
				} (${code})`
		);
		const added =
			folders.length > 0
				? ` · a new file goes in ${folders.map((folder) => `${relativeTo(this.cwd, folder)}${path.sep}`).join(" or ")}`
				: "";
		const named =
			sameName.length > 0
				? ` · ${sameName.length === 1 ? "a file has" : "files have"} that name: ${joinedBriefly(
						sameName.map(
							({ source, instancePath }) =>
								`${relativeTo(this.cwd, source)} places ${instanceKey(instancePath)}`
						),
						NAMES_LISTED
					)}`
				: "";
		return renames.join("") + named + added;
	}

	private describe(answer: Answer): string {
		return answer.kind === "file"
			? describeLocation(
					answer.location,
					this.cwd,
					answer.root,
					answer.config,
					answer.line
				)
			: `${answer.instance} -> no file places it${this.whereToAdd(answer.folders, answer.fixes, answer.sameName)}`;
	}
}
