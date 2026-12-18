import { withServeInBackground } from "./with-serve-in-background.js";
import { CancelledError, UsageError } from "../../base/errors.js";
import { DiagnosticsError } from "../../platform/diagnostics/diagnostics-error.js";
import { Result, err, ok } from "../../base/result.js";
import { WriteRun } from "../../domain/write/write.js";
import { WriteService } from "../../domain/write/write-service.js";
import { ConfigService } from "../../domain/config/config-service.js";
import {
	InitChoices,
	InitPlan,
	InitService,
} from "../../domain/init/init-service.js";
import {
	AbstractCommand,
	registerCommand,
} from "../../platform/commands/commands.js";
import { CommandLine, JsonOption } from "../../platform/environment/args.js";
import { EnvironmentService } from "../../platform/environment/environment-service.js";
import { InstantiationService } from "../../platform/instantiation/instantiation-service.js";
import { PromptService } from "../../platform/prompt/prompt-service.js";
import { LifecycleService } from "../../platform/lifecycle/lifecycle-service.js";
import { DisposableStore } from "../../base/disposable.js";
import { ServicesAccessor } from "../../platform/instantiation/instantiation.js";
import {
	InitJsonLog,
	InitLog,
	InitReporter,
	initDocumentShape,
} from "./init-log.js";

const InitOptions = [
	{
		name: "non-interactive",
		short: "y",
		aliases: ["yes"],
		type: "boolean",
		description:
			"Write the defaults without asking. A run without a terminal, or under a coding agent or CI, does so anyway. --json implies it. Any flag still answers its own question.",
	},
	JsonOption,
	{
		name: "dry-run",
		short: "n",
		type: "boolean",
		description:
			"Plan without writing: print the files and choices, then stop.",
	},
	{
		name: "kind",
		type: "string",
		values: ["place", "model", "plugin"],
		anyCase: true,
		description:
			"What a new project is, as Rojo's init names it: a place, a model or a plugin. A place when not given, or a model where the code is one folder with an init.luau at its top. A model or a plugin starts with Rojo's template of that kind and no routes.",
	},
	{
		name: "skip-git",
		type: "boolean",
		description:
			"Leave git out of a new project: touch no .gitignore and run no git init. Otherwise init writes a .gitignore where none is or adds *.project.json to one that lacks it, and runs git init where no work tree holds the folder.",
	},
	{
		name: "language",
		type: "string",
		values: ["luau", "roblox-ts"],
		anyCase: true,
		description:
			"The language: luau or roblox-ts. Detected from the folder when not given. For roblox-ts in a folder with no code, package.json or tsconfig.json, init first runs 'npm create roblox-ts', which needs npm and the network.",
	},
	{
		name: "sample",
		type: "boolean",
		negation: "also",
		description:
			"Whether to add the Greeter sample, which a new place in a folder with no code gets by default. --no-sample leaves it out: empty source folders, and no Baseplate in the tree. The sample is a Greeter feature folder of three hello-world scripts, a README at the project root, and Rojo's Baseplate and lighting in the tree.",
	},
	{
		name: "places",
		type: "boolean",
		negation: "also",
		description:
			"Whether a new project is a multi-place game. The code they share goes in src/common, a first place in src/lobby and a lobby.rogen.json at the root for it. Luau adds editor settings for luau-lsp, and roblox-ts a tsconfig.lobby.json that compiles the place into out/lobby. To add a place, copy its config, its source folder and, for roblox-ts, its tsconfig under another name. A single place when not given.",
	},
	{
		name: "agent-rules",
		type: "boolean",
		negation: "also",
		description:
			"Whether to add Rogen's rules for coding agents to AGENTS.md. Added when not given, and imported into CLAUDE.md and GEMINI.md. Also works where a config exists.",
	},
	{
		name: "agent-hook",
		type: "boolean",
		description:
			"Add the hook that reports Rogen warnings to the coding agents found. Added only when given, or chosen under Customize. Also works where a config exists.",
	},
] as const;

function choicesOf(
	options: CommandLine<typeof InitOptions>["options"]
): InitChoices {
	return {
		kind: options.kind?.toLowerCase() as InitChoices["kind"],
		skipGit: options["skip-git"],
		agentRules: options["agent-rules"],
		agentHook: options["agent-hook"],
		language: options.language?.toLowerCase(),
		sample: options.sample,
		places: options.places,
	};
}

registerCommand(
	class InitCommand extends AbstractCommand<typeof InitOptions> {
		constructor() {
			super({
				id: "init",
				metadata: {
					summary: "Starts a project with a default.rogen.json",
					description: [
						"Starts a project with a default.rogen.json, as 'rojo init' does. It reads what the folder holds and, in a terminal, shows the plan and asks before it writes.",
						"- Beside code and no project file: writes the Server, Client and Shared routes, spelling each key as the code's folders do, and renames a folder spelled in another case to match. It mounts the package folders that are installed.",
						"- Beside a hand-written default.project.json: copies its tree into default.rogen.json and sets the source path to the closest folder that holds all the code the tree mounts. 'rogen write' then writes default.project.json from the config.",
						"- Beside place project files and no default.project.json, such as lobby.project.json and arena.project.json: copies each into its own config, lobby.rogen.json and arena.rogen.json.",
						"- Beside a Rogen 1 .rogen.json: migrates it to a config for each v1 mode, with routes that put every file where v1 did and the tree from v1's project. It renames the files v1 routed by their names to the @ form, and keeps the v1 config as .rogen.json.v1.",
						"- Beside a config: writes nothing, but --agent-rules and --agent-hook still add the agent files. To change a config, edit the .rogen.json and run 'rogen check'.",
					].join("\n"),
					args: [
						{
							name: "path",
							description:
								"The folder to start the project in, made when it is not there.",
							isOptional: true,
						},
					],
					options: InitOptions,
					output: { document: initDocumentShape },
					effects: ["writesFiles", "runsProcesses"],
					exitCodes: {
						"1": "the folder can't be set up as asked, you cancelled, or errors in your code stop it from writing the project file (it still writes its own files)",
						"128+N":
							"stopped by a signal: 130 for Ctrl+C, 143 for SIGTERM, 129 for SIGHUP",
					},
					examples: [
						"rogen init",
						"rogen init --non-interactive",
						"rogen init game",
						"rogen init --dry-run --json",
						"rogen init --agent-hook",
					],
				},
			});
		}

		async run(
			accessor: ServicesAccessor,
			line: CommandLine<typeof InitOptions>
		): Promise<Result<void, Error>> {
			if (line.positionals.length > 1)
				return err(
					new UsageError(
						`init takes one folder, and '${line.positionals[1]}' is a second.`
					)
				);
			const initService = accessor.get(InitService);
			const environment = accessor.get(EnvironmentService);
			const { cwd } = environment;
			const configService = accessor.get(ConfigService);
			const writeService = accessor.get(WriteService);
			const instantiationService = accessor.get(InstantiationService);
			const dryRun = Boolean(line.options["dry-run"]);
			const log = instantiationService.createInstance(
				InitLog,
				cwd,
				dryRun
			);
			const ask = !line.options["non-interactive"] && !line.options.json;

			const promptService = accessor.get(PromptService);
			const asking = ask && promptService.isInteractive;
			if (asking) {
				const store = new DisposableStore();
				const keys = store.add(promptService.holdKeys());
				const shutdown = this.untilShutdown(
					accessor.get(LifecycleService),
					store
				);
				try {
					await log.welcome(
						AbortSignal.any([keys.cancelled, shutdown])
					);
				} finally {
					store[Symbol.dispose]();
				}
				if (keys.cancelled.aborted || shutdown.aborted)
					return err(new CancelledError("init cancelled."));
			}
			const planned = await initService.plan({
				ask,
				place: line.positionals[0],
				choices: choicesOf(line.options),
			});
			if (!asking) {
				if (planned.isErr() && planned.error instanceof UsageError)
					return planned;
				log.intro();
			}
			if (planned.isErr()) return planned;
			if (!planned.value)
				return err(new CancelledError("init cancelled."));
			const plan = environment.isPlain
				? {
						...planned.value,
						nextSteps: withServeInBackground(
							planned.value.nextSteps
						),
					}
				: planned.value;
			const checked = await initService.check(plan);
			if (checked.isErr()) return checked;
			if (dryRun && checked.value.length > 0)
				return err(new DiagnosticsError(checked.value));

			const reporter: InitReporter = line.options.json
				? instantiationService.createInstance(
						InitJsonLog,
						cwd,
						plan.directory,
						dryRun
					)
				: log;
			reporter.begin(plan);
			const written = await initService.write(
				plan,
				(item) => reporter.written(item),
				dryRun
			);
			if (written.isErr()) return reporter.failed(written.error);
			if (dryRun) return reporter.planned(plan);
			const run = await this.writeConfigs(
				configService,
				writeService,
				plan
			);
			if (run.isErr()) return reporter.failed(run.error);
			return reporter.done(plan, run.value, checked.value.length > 0);
		}

		private async writeConfigs(
			configService: ConfigService,
			writeService: WriteService,
			plan: InitPlan
		): Promise<Result<WriteRun, Error>> {
			if (plan.configs.length === 0) return ok(new WriteRun([]));
			const selection = await configService.select(plan.configs);
			if (selection.isErr()) return selection;
			return ok(await writeService.write(selection.value));
		}
	}
);
