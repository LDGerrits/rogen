import { DisposableStore } from "../../base/disposable.js";
import { CancelledError, ReportedError } from "../../base/errors.js";
import { formatJsonDocument } from "../../base/json.js";
import { Result, err, ok } from "../../base/result.js";
import {
	RojoCommandService,
	RojoRunOutcome,
	RojoRunRequest,
} from "../../domain/runner/rojo-command-service.js";
import { ServerMessage } from "../../domain/runner/rojo-server.js";
import { LifecycleService } from "../../platform/lifecycle/lifecycle-service.js";
import { InstantiationService } from "../../platform/instantiation/instantiation-service.js";
import { LogService } from "../../platform/log/log-service.js";
import { OutcomeLog } from "./outcome-log.js";
import {
	OptionalKey,
	OutputShape,
} from "../../platform/output/output-shape.js";
import { RojoTarget, rojoEntry } from "./rojo-entry.js";
import { configsDocument, writeEntryShape } from "./write-document.js";

export const rojoRunDocumentShape = (rojo: OutputShape | OptionalKey) =>
	OutputShape.object({
		changed: OutputShape.boolean,
		configs: OutputShape.array(writeEntryShape),
		rojo,
	});

export function rojoRunDocument(
	{ written, ran, changed }: RojoRunOutcome,
	target: RojoTarget
) {
	return {
		changed,
		configs: configsDocument(written.outcomes, target.cwd).configs,
		rojo: rojoEntry(target, ran),
	};
}

const isSayable = ({ severity, stdout }: ServerMessage) =>
	stdout !== undefined || severity === "warning" || severity === "error";

export class RojoRunReport {
	constructor(
		private readonly target: RojoTarget,
		@LogService private readonly logService: LogService,
		@RojoCommandService
		private readonly rojoCommandService: RojoCommandService,
		@InstantiationService
		private readonly instantiationService: InstantiationService,
		@LifecycleService private readonly lifecycleService: LifecycleService
	) {}

	async run(
		request: RojoRunRequest,
		json: boolean
	): Promise<Result<void, Error>> {
		const { logService, target } = this;
		const stop = new AbortController();
		const store = new DisposableStore();
		if (json)
			store.add(this.lifecycleService.onWillShutdown(() => stop.abort()));
		const finished = await this.rojoCommandService
			.run({ ...request, signal: stop.signal })
			.finally(() => store[Symbol.dispose]());
		const cancelled = stop.signal.aborted
			? new CancelledError(
					`${target.command} was stopped before it finished.`
				)
			: undefined;
		if (cancelled && finished.isErr()) return err(cancelled);
		const done = cancelled
			? finished.map((outcome) => ({
					...outcome,
					ran: err(cancelled),
					failure: { at: "rojo" as const, error: cancelled },
				}))
			: finished;
		if (done.isErr()) return done;
		const outcome = done.value;
		for (const note of outcome.notes) logService.warn(note);
		const { failure, ran } = outcome;
		if (json) {
			logService.result(
				formatJsonDocument(rojoRunDocument(outcome, target))
			);
			return failure
				? err(new ReportedError(failure.error))
				: ok(undefined);
		}
		const prints = request.prints === true;
		const printed = ran?.isOk() ? ran.value.printed : undefined;
		if (prints && !failure && printed !== undefined)
			logService.result(printed);
		this.instantiationService
			.createInstance(OutcomeLog, target.cwd)
			.rojoRun(outcome, target, {
				prints,
				shown:
					target.command === "sourcemap"
						? (messages) => messages.filter(isSayable)
						: undefined,
			});
		if (!failure) return ok(undefined);
		return failure.at === "rojo"
			? err(failure.error)
			: err(new ReportedError(failure.error));
	}
}
