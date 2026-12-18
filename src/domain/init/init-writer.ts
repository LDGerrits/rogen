import path from "path";
import { containsPosix, relativeTo } from "../../base/path.js";
import { EnvironmentService } from "../../platform/environment/environment-service.js";
import { NullDisposable } from "../../base/disposable.js";
import { firstLine } from "../../base/strings.js";
import {
	CancelledError,
	ErrorUtils,
	IoError,
	ToolError,
	failureReason,
} from "../../base/errors.js";
import { Result, err, ok, tryWithAsync } from "../../base/result.js";
import { DiagnosticsError } from "../../platform/diagnostics/diagnostics-error.js";
import { errorDiagnostic } from "../../platform/diagnostics/diagnostic.js";
import { UndoLog } from "./undo-log.js";
import { DraftFileReader } from "../../platform/file-system/draft-file-reader.js";
import {
	FileReader,
	FileSystemService,
} from "../../platform/file-system/file-system-service.js";
import { GitRepository } from "./git-repository.js";
import { ProcessService } from "../../platform/process/process-service.js";
import { LifecycleService } from "../../platform/lifecycle/lifecycle-service.js";
import { ToolLocator } from "../toolchain/tool-locator.js";
import {
	InitPlan,
	InitWritten,
	PlannedCommand,
	PlannedScaffold,
} from "./init-service.js";
import { InstantiationService } from "../../platform/instantiation/instantiation-service.js";

async function attempt<T>(
	what: string,
	run: () => Promise<T>
): Promise<Result<T, IoError>> {
	const done = await tryWithAsync(run);
	return done.isErr()
		? err(ErrorUtils.wrap(what, done.error))
		: ok(done.value);
}

type WriteFailure = IoError | ToolError | CancelledError;

const stopped = () => new CancelledError("init stopped before it finished.");

function withReason(failure: WriteFailure, reason: string): WriteFailure {
	const Kind = failure.constructor as new (
		reason: string,
		hint?: string,
		options?: ErrorOptions
	) => WriteFailure;
	return new Kind(reason, failure.hint, { cause: failure });
}

function undone(failure: WriteFailure, left: readonly string[]): WriteFailure {
	if (left.length > 0)
		return withReason(
			failure,
			`${failure.reason.replace(/\.?$/, ".")} Could not put back ${left.join(", ")}.`
		);
	return failure instanceof CancelledError
		? withReason(
				failure,
				"init stopped before it finished, and put the folder back as it was."
			)
		: failure;
}

export class InitWriter {
	constructor(
		private readonly git: GitRepository,
		@FileSystemService
		private readonly fileSystemService: FileSystemService,
		@ProcessService private readonly processService: ProcessService,
		@ToolLocator private readonly locator: ToolLocator,
		@LifecycleService private readonly lifecycleService: LifecycleService,
		@InstantiationService
		private readonly instantiationService: InstantiationService,
		@EnvironmentService
		private readonly environmentService: EnvironmentService
	) {}

	async write(
		plan: InitPlan,
		onWritten: (written: InitWritten) => void,
		dryRun: boolean
	): Promise<Result<void, Error>> {
		const held = plan.scaffold
			? await this.held(plan.scaffold.refusesOver, plan.directory)
			: [];
		if (held.length > 0)
			return err(
				new DiagnosticsError(
					held.map((name) =>
						errorDiagnostic(
							"init.fileExists",
							{ resource: path.join(plan.directory, name) },
							"create-roblox-ts refuses to start while this is in the folder. Move it away, then run 'rogen init' again."
						)
					)
				)
			);
		const log = this.instantiationService.createInstance(
			UndoLog,
			plan.directory
		);
		const written: InitWritten[] = [];
		const stopping = new AbortController();
		const shutdown = dryRun
			? NullDisposable
			: this.lifecycleService.onWillShutdown(() => stopping.abort());
		try {
			const changed = await this.change(
				plan,
				log,
				written,
				dryRun,
				stopping.signal
			);
			const failure = stopping.signal.aborted
				? stopped()
				: changed.isErr()
					? changed.error
					: undefined;
			if (failure) return err(undone(failure, await log.undo()));
		} finally {
			shutdown[Symbol.dispose]();
		}
		for (const item of written) onWritten(item);
		if (!dryRun)
			for (const { from, to } of plan.moves)
				if (from.toLowerCase() === to.toLowerCase())
					await this.git.moveTracked(plan.directory, from, to);
		if (plan.gitInit) {
			const made = dryRun
				? ok(undefined)
				: await this.git.init(plan.directory);
			onWritten(
				made.isErr()
					? { kind: "git", failed: failureReason(made.error) }
					: { kind: "git" }
			);
		}
		await this.runCommands(plan, onWritten, dryRun);
		return ok(undefined);
	}

	private async change(
		plan: InitPlan,
		log: UndoLog,
		written: InitWritten[],
		dryRun: boolean,
		signal: AbortSignal
	): Promise<Result<void, WriteFailure>> {
		if (plan.scaffold) {
			const scaffolded = await this.scaffold(
				plan.scaffold,
				plan.directory,
				log,
				dryRun,
				signal
			);
			if (scaffolded.isErr()) return scaffolded;
			written.push({ kind: "scaffold", scaffold: plan.scaffold });
		}
		const at = (relative: string) => path.join(plan.directory, relative);
		const shown = (relative: string) =>
			relativeTo(this.environmentService.cwd, at(relative));
		for (const move of plan.moves) {
			if (signal.aborted) return err(stopped());
			const moved = dryRun
				? ok(undefined)
				: await attempt(
						`Failed to rename ${shown(move.from)} to ${shown(move.to)}`,
						() => log.rename(at(move.from), at(move.to))
					);
			if (moved.isErr()) return moved;
			written.push({ kind: "move", move });
		}
		for (const file of plan.files) {
			if (signal.aborted) return err(stopped());
			const wrote = dryRun
				? ok(undefined)
				: await attempt(`Failed to write ${shown(file.fileName)}`, () =>
						log.writeFile(at(file.fileName), file.content)
					);
			if (wrote.isErr()) return wrote;
			written.push({ kind: "file", file });
		}
		const folder: FileReader = dryRun
			? this.instantiationService.createInstance(DraftFileReader, {
					files: new Map(
						plan.files.map(({ fileName }) => [at(fileName), ""])
					),
					directories: [],
					moves: plan.moves.map(({ from, to }) => ({
						from: at(from),
						to: at(to),
					})),
				})
			: this.fileSystemService;
		for (const directory of plan.directories) {
			if (signal.aborted) return err(stopped());
			const created = await attempt(
				`Failed to create ${shown(directory)}`,
				async () =>
					dryRun
						? !(await folder.exists(at(directory)))
						: log.createDirectory(at(directory))
			);
			if (created.isErr()) return created;
			if (created.value) written.push({ kind: "directory", directory });
		}
		return ok(undefined);
	}

	private async scaffold(
		{ command, replaces }: PlannedScaffold,
		directory: string,
		log: UndoLog,
		dryRun: boolean,
		signal: AbortSignal
	): Promise<Result<void, WriteFailure>> {
		if (dryRun) return ok(undefined);
		const created = await attempt(`Failed to create ${directory}`, () =>
			log.createDirectory(directory)
		);
		if (created.isErr()) return created;
		const failed = await log.recordAdded(directory, () =>
			this.failureOf(command, directory, signal)
		);
		if (failed !== undefined)
			return err(
				new ToolError(
					`'${command.command}' failed: ${failed}.`,
					created.value
						? `Make ${directory}, run it there yourself, then run 'rogen init' again.`
						: `Run it in ${directory} yourself, then run 'rogen init' again.`
				)
			);
		return attempt("Failed to clear the starter", async () => {
			for (const file of replaces) {
				const target = path.join(directory, file);
				if (await this.fileSystemService.exists(target))
					await log.delete(target);
			}
		});
	}

	private async held(
		names: readonly string[],
		directory: string
	): Promise<string[]> {
		const found = await Promise.all(
			names.map(async (name) => {
				const target = path.join(directory, name);
				return (
					(await this.fileSystemService.isFile(target)) ||
					((await this.fileSystemService.isDirectory(target)) &&
						(await this.fileSystemService.readDirectory(target))
							.length > 0)
				);
			})
		);
		const held = names.filter((_, at) => found[at]);
		return held.filter(
			(name) =>
				!held.some(
					(other) => other !== name && containsPosix(other, name)
				)
		);
	}

	private async runCommands(
		plan: InitPlan,
		onWritten: (written: InitWritten) => void,
		dryRun: boolean
	): Promise<void> {
		for (const [at, command] of plan.commands.entries()) {
			const failed = dryRun
				? undefined
				: await this.failureOf(command, plan.directory);
			if (failed === undefined) {
				onWritten({ kind: "command", command });
				continue;
			}
			onWritten({
				kind: "command",
				command,
				failed,
				skipped: plan.commands.slice(at + 1),
			});
			return;
		}
	}

	private async failureOf(
		command: PlannedCommand,
		cwd: string,
		signal?: AbortSignal
	): Promise<string | undefined> {
		const file = await this.locator.find(command.file);
		if (!file) return `${command.file} isn't installed`;
		const ran = await this.processService.exec(file, command.args, {
			cwd,
			timeout: command.timeout,
			signal,
		});
		if (ran.isErr()) return failureReason(ran.error);
		if (ran.value.code === 0) return undefined;
		return (
			firstLine(ran.value.stderr) ??
			firstLine(ran.value.stdout) ??
			`exit code ${ran.value.code}`
		);
	}
}
