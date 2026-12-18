import { DisposableStore } from "../../base/disposable.js";
import { aborted } from "../../base/async.js";
import { Result, err, ok } from "../../base/result.js";
import { WriteRun } from "../../domain/write/write.js";
import { WriteService } from "../../domain/write/write-service.js";
import { ConfigService } from "../../domain/config/config-service.js";
import {
	AbstractCommand,
	registerCommand,
} from "../../platform/commands/commands.js";
import {
	CommandLine,
	JsonOption,
	OptionDescriptor,
} from "../../platform/environment/args.js";
import { EnvironmentService } from "../../platform/environment/environment-service.js";
import { InstantiationService } from "../../platform/instantiation/instantiation-service.js";
import { ServicesAccessor } from "../../platform/instantiation/instantiation.js";
import { LifecycleService } from "../../platform/lifecycle/lifecycle-service.js";
import { DiagnosticsError } from "../../platform/diagnostics/diagnostics-error.js";
import { LogService } from "../../platform/log/log-service.js";
import { WatchService } from "../../domain/watch/watch-service.js";
import { WatchJsonLog, WatchLog, WatchReporter } from "./watch-log.js";
import {
	writeLineShape,
	writeDocument,
	writeDocumentShape,
} from "./write-document.js";
import { WriteLog } from "./write-log.js";
import { RefreshAgentRules } from "./refresh-agent-rules.js";

const WatchOption = {
	name: "watch",
	type: "boolean",
	description:
		"Keep going: write the project files again whenever names or configs change. Press Ctrl+C to stop; --json prints one JSON object per line.",
} as const satisfies OptionDescriptor;

const WriteOptions = [JsonOption, WatchOption] as const;

const WriteArguments = [
	{
		name: "project",
		description:
			"A folder, a .rogen.json file, or a name such as dist for dist.rogen.json. Without one: every .rogen.json here.",
		isOptional: true,
		isVariadic: true,
	},
] as const;

const FOLDER_DEFAULT: readonly string[] = [];

interface Targets {
	readonly configs: readonly string[];
	readonly plain: readonly string[];
}

interface Services {
	readonly configService: ConfigService;
	readonly writeService: WriteService;
	readonly logService: LogService;
	readonly cwd: string;
	readonly lifecycleService: LifecycleService;
	readonly instantiationService: InstantiationService;
}

interface Written {
	readonly home: string;
	readonly run: WriteRun;
}

registerCommand(
	class WriteCommand extends AbstractCommand<typeof WriteOptions> {
		constructor() {
			super({
				id: "write",
				metadata: {
					summary: "Writes the project file of every config here",
					description:
						"Writes the project file of every .rogen.json of the working directory, or of the configs you name, beside each (dist.rogen.json writes dist.project.json). A config that does not load does not stop the others; the run then exits 1. With --watch, the configs that load are written and watched, and one that does not is reported and written once it is fixed; when none loads, it exits 1. A project file with no .rogen.json is left alone. Running it beside rogen write --watch or rogen serve is safe: it writes only bytes that changed.",
					args: WriteArguments,
					options: WriteOptions,
					output: {
						document: writeDocumentShape,
						lines: writeLineShape,
					},
					effects: ["writesFiles"],
					unknownWordOffer:
						"If it names a config, to write its project file",
					longRunningWith: "watch",
					exitCodes: {
						"1": "a config has errors, or a file could not be written",
						"128+N":
							"--watch stopped by a signal: 130 for Ctrl+C, 143 for SIGTERM, 129 for SIGHUP",
					},
					examples: [
						"rogen write",
						"rogen write game lobby",
						"rogen write --watch",
						"rogen write --json",
					],
				},
			});
		}

		async run(
			accessor: ServicesAccessor,
			line: CommandLine<typeof WriteOptions>
		): Promise<Result<void, Error>> {
			const services: Services = {
				configService: accessor.get(ConfigService),
				writeService: accessor.get(WriteService),
				logService: accessor.get(LogService),
				cwd: accessor.get(EnvironmentService).cwd,
				lifecycleService: accessor.get(LifecycleService),
				instantiationService: accessor.get(InstantiationService),
			};
			const watchService = line.options.watch
				? accessor.get(WatchService)
				: undefined;
			const targets = await this.targets(
				services.configService,
				line.positionals,
				services.cwd
			);
			if (targets.isErr()) return targets;
			const json = Boolean(line.options.json);
			if (!watchService)
				return this.writeOnce(services, targets.value, json);
			await services.instantiationService
				.createInstance(RefreshAgentRules)
				.run(json ? "lines" : "text");
			return this.watch(
				services,
				watchService,
				line.positionals.length === 0 ? "here" : line.positionals,
				json
			);
		}

		private async watch(
			{
				configService,
				logService,
				cwd,
				lifecycleService,
				instantiationService,
			}: Services,
			watchService: WatchService,
			configs: readonly string[] | "here",
			json: boolean
		): Promise<Result<void, Error>> {
			const store = new DisposableStore();
			const shutdown = this.untilShutdown(lifecycleService, store);
			try {
				const selection =
					configs === "here"
						? ok(await configService.selectHere())
						: await configService.select(configs);
				if (selection.isErr()) return selection;
				for (const note of selection.value.notes) logService.warn(note);
				const log: WatchReporter = json
					? instantiationService.createInstance(WatchJsonLog, cwd)
					: instantiationService.createInstance(
							WatchLog,
							cwd,
							"write --watch"
						);
				const watched = watchService.watch(selection.value);
				if (watched.isErr()) return watched;
				const session = store.add(watched.value);
				if (shutdown.aborted) return ok(undefined);
				log.begin(session.configs, selection.value.home);
				store.add(session.onDidUpdate((update) => log.update(update)));
				store.add(session.onDidError((error) => log.error(error)));
				try {
					const started = await session.start();
					if (started.isErr()) return started;
					await aborted(shutdown);
				} finally {
					await session.stop();
				}
				log.end();
				return ok(undefined);
			} finally {
				store[Symbol.dispose]();
			}
		}

		private async writeOnce(
			services: Services,
			{ configs, plain }: Targets,
			json: boolean
		): Promise<Result<void, Error>> {
			const { logService, cwd, instantiationService } = services;
			const written = await this.writeConfigs(services, configs);
			if (written.isErr()) return written;
			const { home, run } = written.value;
			const agentRules = await instantiationService
				.createInstance(RefreshAgentRules)
				.run(json ? "document" : "text");

			const failure = run.failure();
			if (json)
				return this.printJson(
					logService,
					writeDocument(run, cwd, plain, agentRules),
					failure
				);
			instantiationService
				.createInstance(WriteLog, cwd)
				.report(run, home, plain);
			return failure ? this.reported(failure) : ok(undefined);
		}

		private async writeConfigs(
			{ configService, writeService, logService, cwd }: Services,
			configs: readonly string[]
		): Promise<Result<Written, Error>> {
			if (configs.length === 0)
				return ok({ home: cwd, run: new WriteRun([]) });
			const selection = await configService.select(configs);
			if (selection.isErr()) return selection;
			for (const note of selection.value.notes) logService.warn(note);
			const run = await writeService.write(selection.value, {
				independent: true,
			});
			return ok({ home: selection.value.home, run });
		}

		private async targets(
			configService: ConfigService,
			given: readonly string[],
			cwd: string
		): Promise<Result<Targets, Error>> {
			if (given.length > 0) return ok({ configs: given, plain: [] });
			const configs = await configService.configsHere();
			if (configs.length > 0)
				return ok({
					configs,
					plain: await configService.plainProjectsHere(),
				});
			const stale = await configService.staleConfigsIn(cwd);
			if (stale.length > 0) return err(new DiagnosticsError(stale));
			const plain = await configService.plainProjectsHere();
			if (plain.length > 0) return ok({ configs, plain });
			const nothing = await configService.select(FOLDER_DEFAULT);
			return nothing.isErr() ? nothing : ok({ configs, plain });
		}
	}
);
