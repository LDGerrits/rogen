import fs from "fs";
import path from "path";
import { Result, ok } from "../../../base/result.js";
import { toPosix } from "../../../base/path.js";
import { MockEnvironmentService } from "../../../platform/environment/__tests__/mock-environment-service.js";
import { EnvironmentService } from "../../../platform/environment/environment-service.js";
import { CoreIndexService } from "../../../platform/file-system/core-index-service.js";
import { FileSystemService } from "../../../platform/file-system/file-system-service.js";
import { IndexService } from "../../../platform/file-system/index-service.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { CoreInstantiationService } from "../../../platform/instantiation/core-instantiation-service.js";
import { ServiceCollection } from "../../../platform/instantiation/service-collection.js";
import { SyncDescriptor } from "../../../platform/instantiation/sync-descriptor.js";
import { LifecycleService } from "../../../platform/lifecycle/lifecycle-service.js";
import { MockLifecycleService } from "../../../platform/lifecycle/__tests__/mock-lifecycle-service.js";
import { MockProcessService } from "../../../platform/process/__tests__/mock-process-service.js";
import {
	ProcessOutput,
	ProcessService,
} from "../../../platform/process/process-service.js";
import {
	ConfirmPromptOptions,
	KeyHold,
	NullKeyHold,
	PromptService,
	SelectPromptOptions,
} from "../../../platform/prompt/prompt-service.js";
import {
	Diagnostic,
	SEVERITY_LABELS,
} from "../../../platform/diagnostics/diagnostic.js";
import { DiagnosticsError } from "../../../platform/diagnostics/diagnostics-error.js";
import { ConfigChecks } from "../../config/config-checks.js";
import { ConfigService } from "../../config/config-service.js";
import { CoreConfigService } from "../../config/core-config-service.js";
import { LegacyConfig } from "../../legacy/legacy-config.js";
import { LegacyMigration } from "../../legacy/legacy-migration.js";
import { CoreToolLocator } from "../../toolchain/core-tool-locator.js";
import { CoreToolchainService } from "../../toolchain/core-toolchain-service.js";
import { ToolLocator } from "../../toolchain/tool-locator.js";
import { ToolchainService } from "../../toolchain/toolchain-service.js";
import { CoreWriteService } from "../../write/core-write-service.js";
import { WriteService } from "../../write/write-service.js";
import { CoreRojoRunner } from "../../runner/core-rojo-runner.js";
import { RojoRunner } from "../../runner/rojo-runner.js";
import { CoreInitService } from "../core-init-service.js";
import {
	InitChoices,
	InitPlan,
	InitService,
	InitWritten,
} from "../init-service.js";

export const SEAM_DIRECTORY = path.resolve("/mock/my-game");

export type ToolProfile = "rojo" | "rokit" | "none";

const ROJO = "/bin/rojo";

class SeamProcessService extends MockProcessService {
	readonly calls: string[] = [];

	constructor(profile: ToolProfile) {
		super();
		if (profile === "rojo") this.installed.set("rojo", ROJO);
		if (profile === "rokit") this.installed.set("rokit", "/bin/rokit");
		if (profile !== "none") this.installed.set("git", "/bin/git");
		this.outputs.set(ROJO, {
			code: 0,
			stdout: "Rojo 7.7.1\n",
			stderr: "",
		});
	}

	override async exec(
		file: string,
		args: readonly string[],
		options: { readonly cwd: string; readonly signal?: AbortSignal }
	): Promise<Result<ProcessOutput, Error>> {
		this.calls.push(`${path.basename(file)} ${args.join(" ")}`);
		if (file === ROJO && args[0] === "sourcemap")
			return ok({ code: 1, stdout: "", stderr: "not read here" });
		if (path.basename(file) === "git")
			return ok({
				code: args[0] === "init" ? 0 : 1,
				stdout: "",
				stderr: "",
			});
		return super.exec(file, args, options);
	}
}

export function loadProject(
	files: MemoryFileSystemService,
	from: string,
	to: string
): Promise<void> {
	const load = async (source: string, target: string): Promise<void> => {
		await files.createDirectory(target);
		for (const entry of fs
			.readdirSync(source, { withFileTypes: true })
			.sort((a, b) => (a.name < b.name ? -1 : 1))) {
			const at = path.join(source, entry.name);
			const into = path.join(target, entry.name);
			if (entry.isDirectory()) await load(at, into);
			else if (entry.isFile())
				await files.writeFileBytes(into, fs.readFileSync(at));
		}
	};
	return load(from, to);
}

export interface InitSeam {
	readonly service: InitService;
	readonly files: MemoryFileSystemService;
	readonly processes: MockProcessService & { readonly calls: string[] };
}

export function initSeamOf(
	prompt: PromptService,
	files: MemoryFileSystemService,
	profile: ToolProfile = "rojo",
	cwd = SEAM_DIRECTORY,
	lifecycle: MockLifecycleService = new MockLifecycleService()
): InitSeam {
	const processes = new SeamProcessService(profile);
	const checks = new ConfigChecks();
	const services = new ServiceCollection();
	services.set(
		EnvironmentService,
		new MockEnvironmentService(
			cwd,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			false
		)
	);
	services.set(PromptService, prompt);
	services.set(FileSystemService, files);
	services.set(
		ConfigService,
		new SyncDescriptor(CoreConfigService, [checks])
	);
	services.set(IndexService, new SyncDescriptor(CoreIndexService));
	services.set(ToolchainService, new SyncDescriptor(CoreToolchainService));
	services.set(WriteService, new SyncDescriptor(CoreWriteService));
	services.set(InitService, new SyncDescriptor(CoreInitService));
	services.set(LifecycleService, lifecycle);
	services.set(ProcessService, processes);
	services.set(ToolLocator, new SyncDescriptor(CoreToolLocator));
	services.set(RojoRunner, new SyncDescriptor(CoreRojoRunner));
	const instantiation = new CoreInstantiationService(services, true);
	const service = instantiation.invokeFunction((accessor) => {
		const config = accessor.get(ConfigService);
		config.registerFileCheck(LegacyConfig.check);
		config.registerFolderCheck(LegacyConfig.find);
		const init = accessor.get(InitService);
		init.registerMigration(new LegacyMigration());
		return init;
	});
	return { service, files, processes };
}

export async function seamOf(
	project: string,
	prompt: PromptService,
	profile: ToolProfile = "rojo"
): Promise<InitSeam> {
	const files = new MemoryFileSystemService();
	await loadProject(files, project, SEAM_DIRECTORY);
	return initSeamOf(prompt, files, profile);
}

export const scrubbed = (text: string): string =>
	text
		.split(SEAM_DIRECTORY)
		.join("<dir>")
		.split(toPosix(SEAM_DIRECTORY))
		.join("<dir>")
		.replace(/<dir>[\\/]+/g, "<dir>/")
		.replace(/<dir>\/[^\s"']*/g, toPosix)
		.replace(
			/Invoke-RestMethod (\S+)\.ps1 \| Invoke-Expression/g,
			"curl -sSf $1.sh | bash"
		);

const list = (title: string, lines: readonly string[]): string[] =>
	lines.length === 0
		? []
		: [`${title}:`, ...lines.map((line) => `  ${line}`)];

const shown = (value: unknown): string => JSON.stringify(value);

export function diagnosticLines(diagnostics: readonly Diagnostic[]): string[] {
	return diagnostics.flatMap((diagnostic) => [
		`${SEVERITY_LABELS[diagnostic.severity]} ${diagnostic.code} at ${diagnostic.resource}${diagnostic.position ? `:${diagnostic.position.line}:${diagnostic.position.column}` : ""}`,
		`  ${diagnostic.message}`,
		...(diagnostic.details ?? []).map((detail) => `  detail: ${detail}`),
		...(diagnostic.related ?? []).map(
			(related) => `  related ${related.resource}: ${related.message}`
		),
		...(diagnostic.fixes ?? []).map((fix) => `  fix: ${shown(fix)}`),
	]);
}

export function errorLines(error: Error): string[] {
	const hint = (error as { hint?: string }).hint;
	return [
		`${error.constructor.name}: ${error instanceof DiagnosticsError ? "" : error.message}`.trimEnd(),
		...(hint ? [`  hint: ${hint}`] : []),
		...(error instanceof DiagnosticsError
			? diagnosticLines(error.diagnostics)
			: []),
	];
}

export function planLines(
	plan: InitPlan | undefined,
	contents: "all" | "configs" = "all"
): string[] {
	if (plan === undefined) return ["(no plan: cancelled)"];
	const { nextSteps } = plan;
	return [
		`action: ${plan.action}`,
		`directory: ${plan.directory}`,
		`asked: ${plan.asked}`,
		`gitInit: ${plan.gitInit}`,
		...(plan.liftedFrom ? [`liftedFrom: ${plan.liftedFrom}`] : []),
		...(plan.processed ? [`processed: ${shown(plan.processed)}`] : []),
		...(plan.scaffold ? [`scaffold: ${shown(plan.scaffold)}`] : []),
		...list(
			"decided",
			plan.decided.map(
				({ question, value, flag }) =>
					`${question} = ${shown(value)} (${flag})`
			)
		),
		...list(
			"summary",
			plan.summary.map((row) =>
				row.area === "Code"
					? `Code: ${JSON.stringify(row.routes)}`
					: `${row.area}: ${row.text}`
			)
		),
		...list("configs", plan.configs),
		...list(
			"moves",
			plan.moves.map(
				({ from, to, reason }) =>
					`${from} -> ${to}${reason ? ` (${reason})` : ""}`
			)
		),
		...list("directories", plan.directories),
		...list(
			"commands",
			plan.commands.map(
				({ command, file, args, timeout }) =>
					`${command} [${file} ${shown(args)} ${timeout}ms]`
			)
		),
		...list("notes", plan.notes.map(toPosix)),
		...list("warnings", diagnosticLines(plan.warnings)),
		...list("next steps", [
			`directory: ${nextSteps.directory ?? "(here)"}`,
			...nextSteps.setup.map((line) => `setup: ${line}`),
			...nextSteps.run.map((line) => `run: ${line}`),
			...nextSteps.edits.map((line) => `edit: ${line}`),
		]),
		...plan.files.flatMap((file) => [
			`file ${file.fileName}${file.addition === undefined ? "" : " (added to the file there)"}`,
			...(contents === "all" || file.fileName.endsWith(".rogen.json")
				? (file.addition === undefined ? file.content : file.addition)
						.split("\n")
						.map((line) => `  | ${line}`)
				: []),
		]),
	];
}

export function writtenLines(written: readonly InitWritten[]): string[] {
	return written.map((item) => {
		switch (item.kind) {
			case "scaffold":
				return `scaffold ${shown(item.scaffold)}`;
			case "move":
				return `move ${item.move.from} -> ${item.move.to}`;
			case "file":
				return `file ${item.file.fileName}`;
			case "directory":
				return `directory ${item.directory}`;
			case "git":
				return `git${item.failed ? ` failed: ${item.failed}` : ""}`;
			case "command":
				return `command ${item.command.command}${item.failed ? ` failed: ${item.failed}` : ""}`;
		}
	});
}

export type InitSeamOutcome =
	{ readonly planned: Result<InitPlan | undefined, Error> } | undefined;

export async function runInit(
	seam: InitSeam,
	choices: InitChoices,
	ask = false
): Promise<string> {
	const planned = await seam.service.plan({ ask, choices });
	const lines = [
		...(planned.isErr()
			? errorLines(planned.error)
			: planLines(planned.value)),
	];
	if (planned.isOk() && planned.value) {
		const plan = planned.value;
		const checked = await seam.service.check(plan);
		lines.push(
			"== check",
			...(checked.isErr()
				? errorLines(checked.error)
				: checked.value.length === 0
					? ["clean"]
					: diagnosticLines(checked.value))
		);
		const written: InitWritten[] = [];
		const wrote = await seam.service.write(
			plan,
			(item) => written.push(item),
			true
		);
		lines.push(
			"== written (dry run)",
			...(wrote.isErr() ? errorLines(wrote.error) : writtenLines(written))
		);
	}
	lines.push("== ran", ...seam.processes.calls);
	return scrubbed(lines.join("\n"));
}

export class RecordingPromptService implements PromptService {
	declare readonly _serviceBrand: undefined;
	readonly isInteractive = true;
	readonly log: string[] = [];

	constructor(private readonly answer: PromptAnswer) {}

	holdKeys(): KeyHold {
		return NullKeyHold;
	}

	async confirm(options: ConfirmPromptOptions): Promise<boolean | undefined> {
		const asked: AskedPrompt = {
			kind: "confirm",
			id: options.id,
			message: options.message,
			choices: ["yes", "no"],
			initialValue: options.initialValue,
		};
		const answer = this.answer(asked);
		this.record(asked, options, answer);
		if (answer === DISMISS) return undefined;
		if (answer === DEFAULT) return options.initialValue ?? true;
		return answer === "yes";
	}

	async select<T extends string>(
		options: SelectPromptOptions<T>
	): Promise<T | undefined> {
		const asked: AskedPrompt = {
			kind: "select",
			id: options.id,
			message: options.message,
			choices: options.choices.map(({ value }) => value),
			initialValue: options.initialValue,
		};
		const answer = this.answer(asked);
		this.record(
			asked,
			options,
			answer,
			options.choices.map(
				({ value, label, hint }) =>
					`${value}: ${label}${hint ? ` (${hint})` : ""}`
			)
		);
		if (answer === DISMISS) return undefined;
		if (answer === DEFAULT)
			return options.initialValue ?? options.choices[0].value;
		return answer as T;
	}

	private record(
		asked: AskedPrompt,
		options: { description?: string; hint?: string },
		answer: string,
		choices: readonly string[] = []
	): void {
		this.log.push(
			[
				`${asked.kind} ${asked.id ?? "(no id)"}: ${asked.message}`,
				...(options.description
					? options.description
							.split("\n")
							.map((line) => `  description| ${line}`)
					: []),
				...(options.hint ? [`  hint: ${options.hint}`] : []),
				...choices.map((choice) => `  choice ${choice}`),
				`  initial: ${shown(asked.initialValue)}`,
				`  answered: ${answer === DISMISS ? "(dismissed)" : answer === DEFAULT ? "(default)" : answer}`,
			].join("\n")
		);
	}
}

export const DEFAULT = "\0default";
export const DISMISS = "\0dismiss";

export interface AskedPrompt {
	readonly kind: "confirm" | "select";
	readonly id?: string;
	readonly message: string;
	readonly choices: readonly string[];
	readonly initialValue?: string | boolean;
}

export type PromptAnswer = (asked: AskedPrompt) => string;

export const isSummary = (asked: AskedPrompt): boolean =>
	asked.kind === "select" &&
	asked.id === undefined &&
	asked.choices.includes("cancel") &&
	asked.choices.includes("yes");
