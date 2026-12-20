import path from "path";
import { formatJsonDocument } from "../../base/json.js";
import { Result, err, ok } from "../../base/result.js";
import { toNative, toPosix, toShellWord } from "../../base/path.js";
import { joinedWithAnd, plural } from "../../base/strings.js";
import { projectFileOf } from "../../domain/config/config.js";
import {
	WriteRun,
	ConfigOutcome,
	didWrite,
	isFailed,
} from "../../domain/write/write.js";
import {
	InitDecision,
	InitPlan,
	InitWritten,
	NextSteps,
} from "../../domain/init/init-service.js";
import { InitSummary } from "../../domain/init/init-summary.js";
import { isNewFile } from "../../domain/toolchain/toolchain.js";
import { Diagnostic } from "../../platform/diagnostics/diagnostic.js";
import { ReportedError } from "../../base/errors.js";
import { OutputShape } from "../../platform/output/output-shape.js";
import {
	DiagnosticJson,
	ErrorJson,
	diagnosticShape,
	diagnosticToJson,
	errorShape,
	errorToJson,
} from "../../platform/diagnostics/diagnostic-json.js";
import { DiagnosticsError } from "../../platform/diagnostics/diagnostics-error.js";
import { InstantiationService } from "../../platform/instantiation/instantiation-service.js";
import { LogService } from "../../platform/log/log-service.js";
import { configPath } from "../../platform/config/config-path.js";
import { OutcomeLog } from "../write/outcome-log.js";
import {
	WriteEntry,
	configsDocument,
	writeEntryShape,
} from "../write/write-document.js";

const S = OutputShape;

const LOGO = [
	"▄████████████▄",
	"██ ▀██████████   ██████▄  ██████   ███████  ██████  ████████▄",
	"██▄  ▀███▀▀▀██   ██      ██    ██ ██    ██ ██▄▄▄▄██ ██     ██",
	"███▀  ▄██   ██   ██      ██    ██ ██    ██ ██▀▀▀▀▀▀ ██     ██",
	"██  ▄█████████   ██       ██████   ███████  ███████ ██     ██",
	"██▄███████████                          ██",
	" ▀▀▀▀▀▀▀▀▀▀▀▀                      ██████",
].join("\n");

export const initDocumentShape = S.object({
	changed: S.boolean,
	dryRun: S.optional(S.boolean),
	moves: S.optional(
		S.array(
			S.object({
				from: S.string,
				to: S.string,
				outcome: S.enum("moved", "wouldMove"),
			})
		)
	),
	files: S.array(
		S.object({
			file: S.string,
			outcome: S.enum("wrote", "wouldWrite"),
			appended: S.optional(S.boolean),
		})
	),
	directories: S.array(S.string),
	git: S.optional(S.enum("initialised", "wouldInitialise", "failed")),
	commands: S.optional(
		S.array(
			S.object({
				command: S.string,
				outcome: S.enum("ran", "wouldRun", "failed", "skipped"),
				error: S.optional(S.string),
			})
		)
	),
	liftedFrom: S.optional(S.array(S.string)),
	routes: S.optional(
		S.array(
			S.object({
				config: S.string,
				sourcePaths: S.array(S.string),
				routes: S.record(S.string),
			})
		)
	),
	decided: S.optional(
		S.array(
			S.object({
				question: S.string,
				value: S.union(S.string, S.boolean),
				flag: S.string,
			})
		)
	),
	error: S.optional(errorShape),
	projects: S.optional(S.array(writeEntryShape)),
	notes: S.optional(S.array(S.string)),
	warnings: S.optional(S.array(diagnosticShape)),
	nextSteps: S.optional(
		S.object({
			directory: S.optional(S.string),
			setup: S.array(S.string),
			run: S.array(S.string),
			edits: S.array(S.string),
		})
	),
});

const VALUE_NAMES: Record<
	InitDecision["question"],
	(value: InitDecision["value"]) => string
> = {
	kind: (kind) => `a ${kind}`,
	language: (language) => String(language),
	places: (several) => (several ? "multi-place" : "a single place"),
	sample: (sample) => (sample ? "the Greeter sample" : "no sample"),
	skipGit: (skip) => (skip ? "no git" : "git"),
	agentRules: (rules) => (rules ? "agent rules" : "no agent rules"),
	agentHook: (hook) => (hook ? "the agent hook" : "no agent hook"),
};

const describedChoice = ({ question, value }: InitDecision) =>
	VALUE_NAMES[question](value);

const asCommand = (
	written: InitWritten
): Exclude<InitWritten, { kind: "scaffold" }> =>
	written.kind === "scaffold"
		? { kind: "command", command: written.scaffold.command }
		: written;

const indent = (line: string) => `  ${line}`;

const NAMED_FILES_AT_MOST = 3;

const STUDIO_STEP = "In Studio, press Connect in the Rojo plugin.";

const stepLines = ({ directory, setup, run, edits }: NextSteps): string[] => [
	...(directory !== undefined
		? [
				run.length > 1
					? "In each terminal, start in the project folder:"
					: "Start in the project folder:",
				indent(`cd ${toShellWord(directory)}`),
			]
		: []),
	...setup,
	...(run.length > 0
		? [
				run.length === 1 ? "Run:" : "Run each in its own terminal:",
				...run.flatMap((step) => step.split("\n").map(indent)),
			]
		: []),
	...(run.some((line) => line.startsWith("rogen serve"))
		? [STUDIO_STEP]
		: []),
	...edits,
];

const foundBy = (outcome: ConfigOutcome): Diagnostic[] => [
	...outcome.warnings,
	...outcome.errors,
];

const warningsIn = (plan: InitPlan): Diagnostic[] =>
	plan.warnings.map((warning) => ({
		...warning,
		resource: path.resolve(plan.directory, warning.resource),
	}));

const warningsOf = (plan: InitPlan, cwd: string) =>
	plan.warnings.length > 0
		? {
				warnings: warningsIn(plan).map((diagnostic) =>
					diagnosticToJson(diagnostic, cwd)
				),
			}
		: {};

export interface InitReporter {
	begin(plan: InitPlan): void;
	written(item: InitWritten): void;
	failed(error: Error): Result<void, Error>;
	done(plan: InitPlan, run: WriteRun, inCode: boolean): Result<void, Error>;
	planned(plan: InitPlan): Result<void, Error>;
}

export class InitLog implements InitReporter {
	private readonly outcomeLog: OutcomeLog;
	private within = "";

	constructor(
		private readonly cwd: string,
		private readonly dryRun: boolean,
		@LogService private readonly logService: LogService,
		@InstantiationService instantiationService: InstantiationService
	) {
		this.outcomeLog = instantiationService.createInstance(OutcomeLog, cwd);
	}

	private shown(name: string): string {
		return toNative(
			this.within ? path.posix.join(this.within, name) : name
		);
	}

	async welcome(signal: AbortSignal): Promise<void> {
		await this.logService.splash(LOGO, signal);
		if (!signal.aborted) this.intro();
	}

	intro(): void {
		this.logService.intro("rogen init");
	}

	begin(plan: InitPlan): void {
		this.within = toPosix(path.relative(this.cwd, plan.directory));
		if (plan.asked) this.logService.info("");
		for (const note of plan.notes) this.logService.info(note);
		if (!plan.reviewed) this.logService.diagnostics(warningsIn(plan));
		if (plan.decided.length > 0)
			this.logService.info(
				`Defaults: ${plan.decided
					.filter(
						({ question, value }) =>
							question !== "kind" || value !== "place"
					)
					.map(describedChoice)
					.join(", ")}. See 'rogen init --help' to change them.`
			);
		if (this.dryRun && !plan.reviewed)
			for (const line of InitSummary.lines(plan))
				this.logService.info(line);
	}

	written(written: InitWritten): void {
		const item = asCommand(written);
		const would = this.dryRun ? "Would create" : "Created";
		if (item.kind === "git" && item.failed !== undefined) {
			this.logService.warn(
				`git init failed (${item.failed}), so the project has no repository. Run it yourself, or pass --skip-git.`
			);
			return;
		}
		if (item.kind === "git") {
			this.logService.success(
				`${this.dryRun ? "Would initialize" : "Initialized"} a git repository.`
			);
			return;
		}
		if (item.kind === "directory") {
			this.logService.success(`${would} ${this.shown(item.directory)}/.`);
			return;
		}
		if (item.kind === "command") {
			if (item.failed === undefined) {
				this.logService.success(
					`${this.dryRun ? "Would run" : "Ran"} ${item.command.command}.`
				);
				return;
			}
			const left = [item.command, ...(item.skipped ?? [])].map(
				({ command }) => command
			);
			this.logService.warn(
				`${item.command.command} failed (${item.failed}). Run ${left.length === 1 ? "it" : "these"} yourself: ${left.join(", then ")}.`
			);
			return;
		}
		if (item.kind === "move") {
			this.logService.success(
				`${this.dryRun ? "Would rename" : "Renamed"} ${this.shown(item.move.from)} to ${this.shown(item.move.to)}${item.move.reason ? `, ${item.move.reason}` : ""}.`
			);
			return;
		}
		const { fileName, addition } = item.file;
		if (addition !== undefined)
			this.logService.success(
				`${this.dryRun ? "Would add" : "Added"} ${addition} to ${this.shown(fileName)}.`
			);
		else if (this.dryRun)
			this.logService.success(`${would} ${this.shown(fileName)}.`);
	}

	failed(error: Error): Result<void, Error> {
		return err(error);
	}

	planned(plan: InitPlan): Result<void, Error> {
		for (const config of plan.configs)
			this.logService.success(
				`Would write ${projectFileOf(config)} from ${config}.`
			);
		const renames =
			plan.moves.length > 0
				? ` and make ${plural(plan.moves.length, "rename")}`
				: "";
		this.logService.outro(
			`Would write ${plural(plan.files.length + plan.configs.length, "file")}${renames}. Nothing was written.`
		);
		return ok(undefined);
	}

	done(plan: InitPlan, run: WriteRun, inCode: boolean): Result<void, Error> {
		for (const outcome of run.outcomes)
			this.outcomeLog.outcome(outcome, foundBy(outcome));
		const files = this.newFiles(plan, run);
		if (run.errors.length > 0) {
			const unwritable = run.errors.some(
				({ code }) => code === "output.writeFailed"
			);
			this.logService.outro(
				`Wrote ${files ?? plural(plan.files.length, "file")}, but ${inCode ? "errors in the code stop the project file" : "writing the project file failed"}.${
					plan.liftedFrom
						? ` ${joinedWithAnd(plan.liftedFrom)} ${plan.liftedFrom.length === 1 ? "is as it was, so Rojo still reads it" : "are as they were, so Rojo still reads them"}.`
						: ""
				} ${inCode || unwritable ? "Fix the errors above" : `Fix ${joinedWithAnd(run.outcomes.filter(isFailed).map(({ file }) => path.basename(file)))}`} and run 'rogen write'.`
			);
			return err(new ReportedError(new DiagnosticsError(run.errors)));
		}
		const steps = stepLines(plan.nextSteps);
		if (steps.length > 0) this.logService.step("Next steps");
		for (const line of steps) this.logService.info(line);
		this.logService.outro(
			files !== undefined
				? `Wrote ${files}.`
				: plan.files.length > 0 || run.outcomes.some(didWrite)
					? "Done."
					: "Nothing to write."
		);
		return ok(undefined);
	}

	private newFiles(plan: InitPlan, run: WriteRun): string | undefined {
		const unlisted = plan.files.filter(isNewFile);
		if (unlisted.length === 0) return undefined;
		if (unlisted.length <= NAMED_FILES_AT_MOST)
			return joinedWithAnd(
				unlisted.map(({ fileName }) => this.shown(fileName))
			);
		const projects = run.outcomes.filter(didWrite).length;
		return plural(plan.files.length + projects, "file");
	}
}

interface InitFile {
	readonly file: string;
	readonly outcome: "wrote" | "wouldWrite";
	readonly appended?: true;
}

interface InitMove {
	readonly from: string;
	readonly to: string;
	readonly outcome: "moved" | "wouldMove";
}

interface InitDocument {
	readonly changed: boolean;
	readonly dryRun?: true;
	readonly moves?: readonly InitMove[];
	readonly files: readonly InitFile[];
	readonly directories: readonly string[];
	readonly git?: "initialised" | "wouldInitialise" | "failed";
	readonly commands?: readonly {
		readonly command: string;
		readonly outcome: "ran" | "wouldRun" | "failed" | "skipped";
		readonly error?: string;
	}[];
	readonly liftedFrom?: readonly string[];
	readonly routes?: readonly {
		readonly config: string;
		readonly sourcePaths: readonly string[];
		readonly routes: Readonly<Record<string, string>>;
	}[];
	readonly decided?: readonly InitDecision[];
	readonly error?: ErrorJson;
	readonly projects?: readonly WriteEntry[];
	readonly notes?: readonly string[];
	readonly warnings?: readonly DiagnosticJson[];
	readonly nextSteps?: NextSteps;
}

export class InitJsonLog implements InitReporter {
	private readonly moves: InitMove[] = [];
	private readonly files: InitFile[] = [];
	private readonly directories: string[] = [];
	private decided: readonly InitDecision[] = [];
	private liftedFrom: readonly string[] = [];
	private routes: NonNullable<InitDocument["routes"]> = [];
	private git: "initialised" | "wouldInitialise" | "failed" | undefined;
	private readonly commands: NonNullable<InitDocument["commands"]>[number][] =
		[];

	constructor(
		private readonly cwd: string,
		private readonly directory: string,
		private readonly dryRun: boolean,
		@LogService private readonly logService: LogService
	) {}

	begin(plan: InitPlan): void {
		this.decided = plan.decided;
		this.liftedFrom = (plan.liftedFrom ?? []).map((file) =>
			path.join(plan.directory, file)
		);
		this.routes = plan.summary.flatMap((row) =>
			row.area === "Code"
				? [
						{
							config: configPath(
								this.cwd,
								path.join(
									plan.directory,
									row.routes.config ??
										path.basename(plan.configs[0])
								)
							),
							sourcePaths: row.routes.sourcePaths.map((source) =>
								path.join(plan.directory, source)
							),
							routes: row.routes.routes,
						},
					]
				: []
		);
	}

	written(written: InitWritten): void {
		const item = asCommand(written);
		if (item.kind === "git") {
			this.git =
				item.failed !== undefined
					? "failed"
					: this.dryRun
						? "wouldInitialise"
						: "initialised";
			return;
		}
		if (item.kind === "directory") {
			this.directories.push(path.join(this.directory, item.directory));
			return;
		}
		if (item.kind === "command") {
			this.commands.push({
				command: item.command.command,
				outcome:
					item.failed !== undefined
						? "failed"
						: this.dryRun
							? "wouldRun"
							: "ran",
				...(item.failed !== undefined && { error: item.failed }),
			});
			for (const skipped of item.skipped ?? [])
				this.commands.push({
					command: skipped.command,
					outcome: "skipped",
				});
			return;
		}
		if (item.kind === "move") {
			this.moves.push({
				from: path.join(this.directory, item.move.from),
				to: path.join(this.directory, item.move.to),
				outcome: this.dryRun ? "wouldMove" : "moved",
			});
			return;
		}
		this.files.push({
			file: path.join(this.directory, item.file.fileName),
			outcome: this.dryRun ? "wouldWrite" : "wrote",
			...(item.file.addition !== undefined && {
				appended: true as const,
			}),
		});
	}

	failed(error: Error): Result<void, Error> {
		return this.print(
			{
				...this.writtenSoFar(),
				error: errorToJson(error),
			},
			error
		);
	}

	planned(plan: InitPlan): Result<void, Error> {
		return this.print({
			...this.writtenSoFar(),
			...this.plannedFields(),
			notes: plan.notes,
			...warningsOf(plan, this.cwd),
			nextSteps: plan.nextSteps,
		});
	}

	done(plan: InitPlan, run: WriteRun): Result<void, Error> {
		const projects = configsDocument(run.outcomes, this.cwd, foundBy);
		const written = this.writtenSoFar();
		return this.print(
			{
				...written,
				changed: written.changed || projects.changed,
				projects: projects.configs,
				...this.plannedFields(),
				notes: plan.notes,
				...warningsOf(plan, this.cwd),
				...(run.errors.length === 0 && { nextSteps: plan.nextSteps }),
			},
			DiagnosticsError.of(run.errors)
		);
	}

	private plannedFields() {
		return {
			...(this.liftedFrom.length > 0 && { liftedFrom: this.liftedFrom }),
			...(this.routes.length > 0 && { routes: this.routes }),
		};
	}

	private print(
		document: InitDocument,
		failure?: Error
	): Result<void, Error> {
		this.logService.result(formatJsonDocument(document));
		return failure ? err(new ReportedError(failure)) : ok(undefined);
	}

	private writtenSoFar() {
		return {
			changed:
				!this.dryRun &&
				(this.moves.length +
					this.files.length +
					this.directories.length >
					0 ||
					this.git === "initialised" ||
					this.commands.some(({ outcome }) => outcome === "ran")),
			...(this.dryRun && { dryRun: true as const }),
			...(this.moves.length > 0 && { moves: this.moves }),
			files: this.files,
			directories: this.directories,
			...(this.git && { git: this.git }),
			...(this.commands.length > 0 && { commands: this.commands }),
			...(this.decided.length > 0 && { decided: this.decided }),
		};
	}
}
