import { DisposableStore } from "../../base/disposable.js";
import { CancelledError, UsageError } from "../../base/errors.js";
import { Result, err, ok } from "../../base/result.js";
import { closestMatch, joinedWithOr } from "../../base/strings.js";
import { RojoCommandService } from "../../domain/runner/rojo-command-service.js";
import {
	AbstractCommand,
	CommandService,
	registerCommand,
} from "../../platform/commands/commands.js";
import {
	CommandLine,
	HELP_COMMAND,
	JsonOption,
} from "../../platform/environment/args.js";
import { EnvironmentService } from "../../platform/environment/environment-service.js";
import { ServicesAccessor } from "../../platform/instantiation/instantiation.js";
import {
	diagnosticShape,
	errorShape,
	failureToJson,
} from "../../platform/diagnostics/diagnostic-json.js";
import { LifecycleService } from "../../platform/lifecycle/lifecycle-service.js";
import { LogService } from "../../platform/log/log-service.js";
import { OutputShape as S } from "../../platform/output/output-shape.js";
import { reportRojo, reportRojoBesideFailure } from "../write/report-rojo.js";
import { rojoMessagesShape, serverMessagesJson } from "../write/rojo-entry.js";

const PluginOptions = [JsonOption] as const;

const pluginDocumentShape = S.object({
	action: S.enum("install", "uninstall"),
	outcome: S.enum("done", "failed"),
	messages: rojoMessagesShape,
	diagnostics: S.optional(S.array(diagnosticShape)),
	error: S.optional(errorShape),
});

const SUBCOMMANDS = [
	{ name: "install", description: "Installs Rojo's Studio plugin." },
	{ name: "uninstall", description: "Removes Rojo's Studio plugin." },
];

const isSubcommand = (word: string) =>
	SUBCOMMANDS.some(({ name }) => name === word);

const ACTIONS = [...SUBCOMMANDS.map(({ name }) => name), HELP_COMMAND];

registerCommand(
	class PluginCommand extends AbstractCommand<typeof PluginOptions> {
		constructor() {
			super({
				id: "plugin",
				metadata: {
					summary: "Installs or removes Rojo's Studio plugin",
					description:
						"Installs or removes Rojo's Studio plugin, with the Rojo your project pins, so the plugin matches the server 'rogen serve' starts.",
					args: [
						{
							name: "action",
							description:
								"install, or uninstall to remove the plugin.",
							subcommands: SUBCOMMANDS,
						},
					],
					options: PluginOptions,
					output: { document: pluginDocumentShape },
					effects: ["writesFiles", "runsProcesses"],
					exitCodes: { "1": "Rojo failed" },
					examples: [
						"rogen plugin install",
						"rogen plugin uninstall",
					],
				},
			});
		}

		async run(
			accessor: ServicesAccessor,
			line: CommandLine<typeof PluginOptions>
		): Promise<Result<void, Error>> {
			const [action, ...rest] = line.positionals;
			if (action === HELP_COMMAND && rest.every(isSubcommand))
				return accessor
					.get(CommandService)
					.executeCommand(HELP_COMMAND, {
						positionals: ["plugin"],
						options: {},
					});
			if (isSubcommand(action) && rest.length > 0)
				return err(
					new UsageError(
						`'rogen plugin ${action}' takes no argument, and '${rest[0]}' is one.`
					)
				);
			if (!isSubcommand(action)) {
				const suggestion =
					action === undefined || isSubcommand(action)
						? undefined
						: closestMatch(action, ACTIONS);
				return err(
					new UsageError(
						`'rogen plugin' takes ${joinedWithOr(ACTIONS)}.`,
						suggestion &&
							`Did you mean 'rogen plugin ${suggestion}'?`
					)
				);
			}
			const logService = accessor.get(LogService);
			const cwd = accessor.get(EnvironmentService).cwd;

			const store = new DisposableStore();
			const stop = new AbortController();
			if (line.options.json)
				store.add(
					accessor
						.get(LifecycleService)
						.onWillShutdown(() => stop.abort())
				);
			const ran = await accessor
				.get(RojoCommandService)
				.runBare({
					args: ["plugin", action],
					cwd,
					signal: stop.signal,
				})
				.finally(() => store[Symbol.dispose]());
			if (line.options.json) {
				const failed = stop.signal.aborted
					? new CancelledError(
							`plugin ${action} was stopped before it finished.`
						)
					: ran.isErr()
						? ran.error
						: ran.value.failure;
				return this.printJson(
					logService,
					{
						action,
						outcome: failed ? "failed" : "done",
						messages: ran.isErr()
							? []
							: serverMessagesJson(ran.value.messages),
						...(failed && failureToJson(failed)),
					},
					failed
				);
			}
			if (ran.isErr()) return ran;
			const { messages, failure } = ran.value;
			(failure ? reportRojoBesideFailure : reportRojo)(
				logService,
				messages,
				cwd
			);
			if (failure) return err(failure);
			logService.success(
				action === "install"
					? "Installed Rojo's plugin."
					: "Removed Rojo's plugin."
			);
			return ok(undefined);
		}
	}
);
