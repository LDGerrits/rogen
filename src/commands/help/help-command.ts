import { UsageError } from "../../base/errors.js";
import { Result, err, ok } from "../../base/result.js";
import {
	AbstractCommand,
	CommandRegistry,
	Extensions,
	registerCommand,
} from "../../platform/commands/commands.js";
import {
	CommandLine,
	HELP_COMMAND,
	JsonOption,
} from "../../platform/environment/args.js";
import { EnvironmentService } from "../../platform/environment/environment-service.js";
import { ServicesAccessor } from "../../platform/instantiation/instantiation.js";
import { LogLevel, LogService } from "../../platform/log/log-service.js";
import { ProductService } from "../../platform/product/product-service.js";
import { Registry } from "../../platform/registry/registry.js";
import { HelpDocument, helpDocumentShape } from "./help-document.js";
import { HelpPages } from "./help-pages.js";

const HelpOptions = [JsonOption] as const;

registerCommand(
	class HelpCommand extends AbstractCommand<typeof HelpOptions> {
		constructor() {
			super({
				id: HELP_COMMAND,
				metadata: {
					summary:
						"Prints usage, a command's details, or what a code means",
					description:
						"Prints usage, a command's details, or what a diagnostic code means.",
					args: [
						{
							name: "name",
							description:
								"A command, a topic such as routing, a diagnostic code, or 'codes' to list every code.",
							isOptional: true,
						},
						{
							name: "prefix",
							description:
								"With 'codes': only the codes that start with it, such as route or route.stray.",
							isOptional: true,
						},
					],
					options: HelpOptions,
					output: { document: helpDocumentShape },
					effects: [],
					exitCodes: { "0": "done" },
					ownLinesToStderr: (line) => line.asksForNothing === true,
					examples: [
						"rogen help where",
						"rogen help route.strayAt",
						"rogen help codes --json",
						"rogen help codes route --json",
						"rogen help --json",
						"rogen help build --json",
					],
				},
			});
		}

		async run(
			accessor: ServicesAccessor,
			line: CommandLine<typeof HelpOptions>
		): Promise<Result<void, Error>> {
			const logService = accessor.get(LogService);
			const productService = accessor.get(ProductService);

			if (line.options.version) {
				const version = await productService.readVersion();
				if (line.options.json)
					return this.printJson(logService, { version });
				logService.result(`rogen ${version}`);
				return ok(undefined);
			}

			const [target, prefix, extra] = line.positionals;
			if (extra !== undefined)
				return err(
					new UsageError(
						`help takes at most two arguments, and '${extra}' is a third.`
					)
				);
			if (prefix !== undefined && target?.toLowerCase() !== "codes")
				return err(
					new UsageError(
						"help takes a second argument only after codes.",
						"Run 'rogen help codes <prefix>' for the codes that start with it."
					)
				);
			const commands = Registry.as<CommandRegistry>(
				Extensions.Commands
			).getCommands();
			const pages = new HelpPages(commands);

			if (line.asksForNothing) {
				const missing = new UsageError(
					"No command given.",
					`Run 'rogen ${HELP_COMMAND}' to see the commands.`
				);
				if (
					line.options.json ||
					accessor.get(EnvironmentService).logLevel === LogLevel.Error
				)
					return err(missing);
				logService.info(pages.overview());
				return this.reported(missing);
			}
			if (target === undefined) {
				if (line.options.json)
					return this.printJson(
						logService,
						HelpDocument.overview(
							commands,
							await productService.readVersion()
						)
					);
				logService.result(pages.overview());
				return ok(undefined);
			}

			const found = pages.resolve(target, prefix);
			if (found === undefined) return err(pages.unknown(target));
			if (
				found.kind === "codes" &&
				HelpDocument.codes(found.prefix).codes.length === 0
			)
				return err(
					new UsageError(
						`No diagnostic code starts with "${prefix}".`,
						"Run 'rogen help codes' to see every code."
					)
				);
			if (line.options.json)
				return this.printJson(
					logService,
					found.kind === "command"
						? HelpDocument.command(found.command)
						: found.kind === "codes"
							? HelpDocument.codes(found.prefix)
							: found.kind === "topic"
								? HelpDocument.topic(
										found.name,
										pages.textOf(found)
									)
								: HelpDocument.code(found.code)
				);
			logService.result(
				pages.textOf(found, line.shortHelp ? "short" : "long")
			);
			return ok(undefined);
		}
	}
);
