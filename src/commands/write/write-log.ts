import { relativeTo } from "../../base/path.js";
import { plural } from "../../base/strings.js";
import {
	ConfigOutcome,
	WriteRun,
	didWrite,
	isUnchanged,
} from "../../domain/write/write.js";
import { InstantiationService } from "../../platform/instantiation/instantiation-service.js";
import { LogService } from "../../platform/log/log-service.js";
import { OutcomeLog } from "../write/outcome-log.js";
import { isPlain } from "./write-document.js";

export class WriteLog {
	private readonly outcomeLog: OutcomeLog;

	constructor(
		private readonly cwd: string,
		@LogService private readonly logService: LogService,
		@InstantiationService instantiationService: InstantiationService
	) {
		this.outcomeLog = instantiationService.createInstance(OutcomeLog, cwd);
	}

	report(
		run: WriteRun,
		home: string,
		plainProjects: readonly string[]
	): void {
		this.outcomeLog.begin("write", [], home);
		for (const { outcome, warnings, errors } of run.shares) {
			const diagnostics = [...warnings.fresh, ...errors.fresh];
			if (isPlain(outcome)) {
				this.plain(outcome.file);
				this.outcomeLog.diagnostics(diagnostics, outcome.file);
			} else
				this.outcomeLog.outcome(outcome, diagnostics, {
					notes: [
						this.outcomeLog.sameAs("errors", errors.sameAs),
						this.outcomeLog.sameAs("warnings", warnings.sameAs),
					],
				});
		}
		for (const file of plainProjects) this.plain(file);
		const configs = run.outcomes.filter((outcome) => !isPlain(outcome));
		const lastLineNamesIt =
			configs.length === run.outcomes.length &&
			plainProjects.length === 0;
		const count = WriteLog.count(configs, lastLineNamesIt);
		if (run.failed) this.logService.closeFrame(`${count}.`);
		else this.outcomeLog.end(count, run.warningCount);
	}

	private static count(
		configs: readonly ConfigOutcome[],
		lastLineNamesIt: boolean
	): string {
		if (configs.length === 0)
			return "Wrote 0 of 0 project files. 'rogen init' turns a plain project into a config";
		const wrote = configs.filter(didWrite).length;
		const unchanged = configs.filter(isUnchanged).length;
		if (lastLineNamesIt && configs.length === 1 && wrote + unchanged === 1)
			return wrote === 1 ? "Done" : "Up to date";
		if (unchanged > 0 && unchanged === configs.length)
			return `${plural(unchanged, "project file")} unchanged`;
		const count = `Wrote ${wrote} of ${plural(configs.length, "project file")}`;
		return unchanged === 0 ? count : `${count} (${unchanged} unchanged)`;
	}

	private plain(file: string): void {
		this.logService.info(
			`${relativeTo(this.cwd, file)} · plain project, not written`
		);
	}
}
