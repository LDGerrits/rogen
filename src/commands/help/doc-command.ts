import { UsageError } from "../../base/errors.js";
import { Result, err, ok } from "../../base/result.js";
import {
	AbstractCommand,
	registerCommand,
} from "../../platform/commands/commands.js";
import { OutputShape } from "../../platform/output/output-shape.js";
import { BrowserService } from "../../platform/browser/browser-service.js";
import { CommandLine, JsonOption } from "../../platform/environment/args.js";
import { EnvironmentService } from "../../platform/environment/environment-service.js";
import { ServicesAccessor } from "../../platform/instantiation/instantiation.js";
import { LogService } from "../../platform/log/log-service.js";
import { DOCS_URL } from "../../platform/product/product-service.js";
import { DocTopics } from "./doc-topics.js";

const DocOptions = [JsonOption] as const;

const DocOutput = OutputShape.union(
	OutputShape.object({
		url: OutputShape.string,
		topics: OutputShape.array(OutputShape.string),
	}),
	OutputShape.object({
		topic: OutputShape.string,
		text: OutputShape.string,
	})
);

registerCommand(
	class DocCommand extends AbstractCommand<typeof DocOptions> {
		constructor() {
			super({
				id: "doc",
				metadata: {
					summary:
						"Opens the documentation, or prints one topic offline",
					description:
						"Opens the documentation in a browser, or prints one topic of it offline.",
					options: DocOptions,
					output: { document: DocOutput },
					effects: ["opensBrowser"],
					exitCodes: { "0": "done" },
					args: [
						{
							name: "topic",
							description: `One of ${DocTopics.NAMES.join(", ")}. Without one, the documentation's address is printed, and the documentation opened in a browser when there is a terminal.`,
							isOptional: true,
						},
					],
					examples: [
						"rogen doc",
						"rogen doc routing",
						"rogen doc --json",
					],
				},
			});
		}

		private static topicsLine(): string {
			return `Print one offline with 'rogen doc <topic>': ${DocTopics.NAMES.join(", ")}.`;
		}

		async run(
			accessor: ServicesAccessor,
			line: CommandLine<typeof DocOptions>
		): Promise<Result<void, Error>> {
			const logService = accessor.get(LogService);
			const [topic, extra] = line.positionals;
			if (extra !== undefined)
				return err(
					new UsageError(
						`doc takes one topic, and '${extra}' is a second.`
					)
				);

			if (topic !== undefined) {
				const text = DocTopics.textOf(topic);
				if (text === undefined) return err(DocTopics.unknown(topic));
				if (line.options.json)
					return this.printJson(logService, {
						topic: topic.toLowerCase(),
						text,
					});
				logService.markdown(text);
				return ok(undefined);
			}

			if (line.options.json)
				return this.printJson(logService, {
					url: DOCS_URL,
					topics: DocTopics.NAMES,
				});

			const environment = accessor.get(EnvironmentService);
			logService.result(DOCS_URL);
			if (!environment.isInteractive) {
				logService.info(DocCommand.topicsLine());
				return ok(undefined);
			}
			if (
				!(await accessor
					.get(BrowserService)
					.open(DOCS_URL, environment.cwd))
			) {
				logService.info("No browser opened; open the address above.");
				logService.info(DocCommand.topicsLine());
			}
			return ok(undefined);
		}
	}
);
