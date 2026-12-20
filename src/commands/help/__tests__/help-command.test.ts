import { jest } from "@jest/globals";
import fs from "fs";
import path from "path";
import { MockEnvironmentService } from "../../../platform/environment/__tests__/mock-environment-service.js";
import { LogLevel } from "../../../platform/log/log-service.js";
import { MockProductService } from "../../../platform/product/__tests__/mock-product-service.js";
import {
	CommandHarness,
	commandHarness,
	parseCommandLine,
} from "../../__tests__/command-harness.js";
import "../../build/build-command.js";
import "../../check/check-command.js";
import "../../fmt-project/fmt-project-command.js";
import "../doc-command.js";
import "../help-command.js";
import "../../init/init-command.js";
import "../../plugin/plugin-command.js";
import "../../serve/serve-command.js";
import "../../sourcemap/sourcemap-command.js";
import "../../syncback/syncback-command.js";
import "../../upload/upload-command.js";
import "../../where/where-command.js";
import "../../write/write-command.js";
import { DisposableStore } from "../../../base/disposable.js";
import { UsageError } from "../../../base/errors.js";
import { Result, ResultError, ok } from "../../../base/result.js";
import {
	AbstractCommand,
	CommandRegistry,
	Extensions,
	registerCommand,
} from "../../../platform/commands/commands.js";
import {
	GlobalOptions,
	OptionDescriptor,
	flagName,
} from "../../../platform/environment/args.js";
import { exitCodeOf } from "../../../platform/commands/exit-code.js";
import { NullLogService } from "../../../platform/log/null-log-service.js";
import { Registry } from "../../../platform/registry/registry.js";
import { firstSentence } from "../help-pages.js";
import { helpTexts } from "../help-texts.js";

const flagText = (option: OptionDescriptor) =>
	option.negation === "also" ? `[no-]${option.name}` : flagName(option);

describe("help command", () => {
	const registry = Registry.as<CommandRegistry>(Extensions.Commands);
	let store: DisposableStore;
	let logService: NullLogService;
	let info: ReturnType<typeof jest.spyOn>;
	let harness: CommandHarness<NullLogService>;

	const help = (...positionals: string[]) =>
		harness.run("help", { positionals });

	const printed = () => String(info.mock.calls[0][0]);

	beforeEach(() => {
		store = new DisposableStore();
		logService = new NullLogService();
		info = jest.spyOn(logService, "result");
		harness = commandHarness({
			log: logService,
			product: new MockProductService("2.3.4"),
		});
	});

	afterEach(() => {
		store[Symbol.dispose]();
	});

	it("should have imported every command module, so the tests below cover them all", () => {
		const commandFiles = fs
			.readdirSync("src/commands", { recursive: true, encoding: "utf8" })
			.map((file) => path.basename(file))
			.filter((file) => file.endsWith("-command.ts"))
			.map((file) => file.slice(0, -"-command.ts".length));

		expect([...registry.getCommands().keys()].sort()).toEqual(
			commandFiles.sort()
		);
	});

	describe("rogen help", () => {
		it("should list every global option", async () => {
			await help();

			for (const option of GlobalOptions) {
				expect(printed()).toContain(`--${option.name}`);
			}
		});

		it("should end with where to read more, and leave the exit codes to each command's help", async () => {
			await help();

			expect(
				printed().trimEnd().split("\n\n").at(-1)?.replace(/\n/g, " ")
			).toBe(
				"Run 'rogen help <command>' for details on a command, 'rogen doc <topic>' to read a topic (routing, config, layout, output), and 'rogen help <code>' to explain a diagnostic code."
			);
			expect(printed()).not.toContain("Exit codes");
		});

		it("should print the help on stderr and fail as a usage error for a line with no command, as Rojo does", async () => {
			const { run, log } = commandHarness();

			const result = await run("help", {
				positionals: [],
				asksForNothing: true,
				options: {},
			});

			expect(log.on("stderr")).toEqual(
				log.lines.filter((line) => !line.startsWith("result: "))
			);
			expect(log.texts("result")).toEqual([]);
			expect(log.texts("info")[0]).toContain("USAGE:");
			expect(exitCodeOf((result as ResultError<Error>).error)).toBe(2);
		});

		it("should fail with the usage error itself for a line with no command under --quiet", async () => {
			const { run, log } = commandHarness({
				environment: new MockEnvironmentService(
					"/repo",
					LogLevel.Error
				),
			});

			const result = await run("help", {
				positionals: [],
				asksForNothing: true,
				options: {},
			});

			expect(log.entries).toEqual([]);
			expect((result as ResultError<Error>).error).toEqual(
				new UsageError(
					"No command given.",
					"Run 'rogen help' to see the commands."
				)
			);
		});

		it("should print a usage failure document for a line with no command under --json", async () => {
			const { run, log } = commandHarness();

			const result = await run("help", {
				positionals: [],
				asksForNothing: true,
				options: { json: true },
			});

			expect(log.entries).toEqual([]);
			expect((result as ResultError<Error>).error).toEqual(
				new UsageError(
					"No command given.",
					"Run 'rogen help' to see the commands."
				)
			);
		});

		it("should print the version as a JSON document for --version --json", async () => {
			await harness.run("help", {
				positionals: [],
				options: { version: true, json: true },
			});

			expect(JSON.parse(printed())).toEqual({ version: "2.3.4" });
		});

		it("should print the version for --version, whatever the command", async () => {
			await harness.run("help", {
				positionals: ["build"],
				options: { version: true, help: true },
			});

			expect(printed()).toBe("rogen 2.3.4");
		});
	});

	describe("the layout", () => {
		const section = (text: string, title: string) => {
			const lines = text.split("\n");
			const start = lines.indexOf(`${title}:`);
			const rest = lines.slice(start + 1);
			const end = rest.indexOf("");
			return rest.slice(0, end === -1 ? undefined : end);
		};

		it("should head the root help with its description, USAGE, OPTIONS, SUBCOMMANDS and EXAMPLES in order", async () => {
			await help();

			const titles = printed()
				.split("\n")
				.filter((line) => /^[A-Z]+:$/.test(line));
			expect(titles).toEqual([
				"USAGE:",
				"OPTIONS:",
				"SUBCOMMANDS:",
				"EXAMPLES:",
			]);
			expect(printed().split("\n").slice(0, 2)).toEqual([
				"A Rojo superset where each feature's code lives in one folder, from server to client.",
				"",
			]);
			expect(section(printed(), "USAGE")).toEqual([
				"    rogen [OPTIONS] <SUBCOMMAND>",
			]);
		});

		it("should list the subcommands in the order a project uses them", async () => {
			await help();

			const names = section(printed(), "SUBCOMMANDS").map(
				(line) => line.trim().split(/\s+/)[0]
			);
			expect(names).toEqual([
				"init",
				"serve",
				"build",
				"write",
				"check",
				"where",
				"sourcemap",
				"syncback",
				"upload",
				"plugin",
				"fmt-project",
				"doc",
				"help",
			]);
		});

		it("should list each subcommand with its summary on one line", async () => {
			await help();

			const byName = (a: string[], b: string[]) => (a[0] < b[0] ? -1 : 1);
			expect(
				section(printed(), "SUBCOMMANDS")
					.map((line) => line.trim().split(/ {2,}/))
					.sort(byName)
			).toEqual(
				[...registry.getCommands().values()]
					.map((command) => [command.id, command.metadata.summary])
					.sort(byName)
			);
		});

		it("should give every command a summary short enough for one line", () => {
			for (const command of registry.getCommands().values())
				expect(command.metadata.summary).toMatch(
					/^[A-Z][^\n]{0,58}[^.\n]$/
				);
		});

		it.each(["", "build", "serve", "init"])(
			"should keep every line of %j within 100 columns, carrying a long text on under its column",
			async (target) => {
				await help(...(target ? [target] : []));

				const examples = section(printed(), "EXAMPLES");
				const tooLong = printed()
					.split("\n")
					.filter(
						(line) => line.length > 100 && !examples.includes(line)
					);
				expect(tooLong).toEqual([]);
				const options = section(printed(), "OPTIONS");
				const column = /^ +\S.*? {4,}(?=\S)/.exec(options[0])![0]
					.length;
				for (const line of options.filter(
					(line) => !/^ {4}(-| {4}-)/.test(line)
				))
					expect(line.search(/\S/)).toBe(column);
			}
		);

		it("should wrap a code's prose at 100 columns and keep its quoted lines whole", async () => {
			await help("route.strayAt");

			const lines = printed().split("\n");
			expect(
				lines.filter(
					(line) => line.length > 100 && !line.startsWith(" ")
				)
			).toEqual([]);
			expect(lines).toContain(
				'  error: 2 names have an "@" that misses its route, so Rogen stops until they are fixed: (route.strayAt)'
			);
		});

		it("should list every code with its severity and meaning, wrapped under the code", async () => {
			await help("codes");

			const lines = printed().split("\n");
			const starts = lines.filter((line) => !line.startsWith(" "));
			expect(starts.map((line) => line.split(/\s/)[0])).toEqual(
				Object.keys(helpTexts.diagnostics)
			);
			expect(lines.every((line) => line.length <= 100)).toBe(true);
			expect(
				starts.find((line) => line.startsWith("config.unknownField"))
			).toMatch(
				/^config\.unknownField +error\/warning +The config has a key that is neither one of/
			);
			expect(
				starts.find((line) =>
					line.startsWith("roblox.unsupportedService")
				)
			).toMatch(/^roblox\.unsupportedService +error /);
		});

		it("should refuse a third argument", async () => {
			const result = await help("codes", "route.stray", "extra");

			expect((result as ResultError<Error>).error.message).toBe(
				"help takes at most two arguments, and 'extra' is a third."
			);
			expect(info).not.toHaveBeenCalled();
		});

		it("should merge the global options into a command's, sorted by name", async () => {
			await help("build");

			const names = section(printed(), "OPTIONS").flatMap((line) => {
				const name = /^ {4}(?:-\w, | {4})--([a-z-]+)/.exec(line)?.[1];
				return name === undefined ? [] : [name];
			});
			expect(names).toEqual([...names].sort());
			expect(names).toEqual(
				expect.arrayContaining(["color", "help", "output", "version"])
			);
		});

		it("should show a value's capitalised name, its default and its possible values", async () => {
			await help("build");

			expect(printed().replace(/\n +/g, " ")).toMatch(
				/--color <COLOR> +Whether to color the output\. \[default: auto\] \[possible values: auto, always, never\]/
			);
			expect(printed()).toMatch(/-o, --output <OUTPUT> /);
		});

		it("should line up a long-only option under the short ones", async () => {
			await help("build");

			expect(section(printed(), "OPTIONS")).toEqual(
				expect.arrayContaining([
					expect.stringMatching(/^ {4}-h, --help /),
					expect.stringMatching(/^ {8}--color /),
				])
			);
		});

		it("should list a command's subcommands in place of an argument", async () => {
			await help("plugin");

			expect(section(printed(), "USAGE")).toEqual([
				"    rogen plugin [OPTIONS] <SUBCOMMAND>",
			]);
			expect(printed()).not.toContain("ARGS:");
			expect(
				section(printed(), "SUBCOMMANDS").map(
					(line) => line.trim().split(/\s+/)[0]
				)
			).toEqual(["install", "uninstall"]);
		});

		it("should leave out a section that has nothing to list", async () => {
			await help("where");

			expect(printed()).not.toContain("SUBCOMMANDS:");
		});

		it("should print the same for 'help build' and 'build --help'", async () => {
			const texts: string[] = [];
			for (const argv of [
				["help", "build"],
				["build", "--help"],
			]) {
				info.mockClear();
				const { command, line } = parseCommandLine(...argv).unwrap();
				await harness.run(command, line);
				texts.push(printed());
			}

			expect(texts[1]).toBe(texts[0]);
		});
	});

	describe("-h and --help", () => {
		const helpFor = async (...argv: string[]) => {
			info.mockClear();
			const { command, line } = parseCommandLine(...argv).unwrap();
			await harness.run(command, line);
			return printed();
		};

		it("should print the first sentence of each description for -h and all of it for --help", async () => {
			const short = await helpFor("init", "-h");
			const long = await helpFor("init", "--help");

			expect(short.split("\n").length).toBeLessThan(
				long.split("\n").length
			);
			expect(short).toContain("places");
			expect(short).toContain(
				firstSentence(
					registry
						.getCommand("init")
						?.metadata.options?.find(
							({ name }) => name === "places"
						)?.description ?? ""
				)
			);
			expect(long).toBe(await helpFor("help", "init"));
		});

		it.each(["check", "where"])(
			"should write the PATH argument of %s as bullets under one sentence, each on lines of its own",
			async (name) => {
				const text = await helpFor(name, "--help");
				const lines = text.split("\n");
				const start = lines.findIndex((line) =>
					line.includes("<PATH>...")
				);
				const end = lines.findIndex(
					(line, index) => index > start && line === ""
				);
				const argument = lines.slice(start, end);

				expect(
					argument.filter((line) => /^ +- /.test(line)).length
				).toBeGreaterThanOrEqual(3);
				expect(argument.join(" ").split(/\s+/).length).toBeLessThan(
					200
				);
			}
		);

		it("should end the short help with a pointer to --help, and the long help without", async () => {
			expect(await helpFor("where", "-h")).toMatch(
				/\n\nRun with --help for details\.$/
			);
			expect(await helpFor("where", "--help")).not.toContain(
				"Run with --help"
			);
		});

		it("should print EXIT CODES and EXAMPLES in both", async () => {
			for (const flag of ["-h", "--help"]) {
				const text = await helpFor("where", flag);
				expect(text).toContain("EXIT CODES:");
				expect(text).toContain("EXAMPLES:");
			}
		});

		it("should list the general exit codes in every command's help, with what the command says differently", async () => {
			const fmt = await helpFor("fmt-project", "--help");
			const check = await helpFor("check", "--help");

			for (const code of ["0", "1", "2"])
				expect(fmt).toMatch(new RegExp(`\\n {4}${code} {4}`));
			expect(check).toContain("no diagnostics");
			expect(check).not.toContain("done (warnings included)");
		});

		it("should fit 'where -h' in one screen", async () => {
			expect(
				(await helpFor("where", "-h")).split("\n").length
			).toBeLessThanOrEqual(31);
		});

		it("should print the long help when --help is given as well as -h", async () => {
			expect(await helpFor("init", "-h", "--help")).toBe(
				await helpFor("init", "--help")
			);
		});

		it("should open every option's description with a sentence that stands alone", () => {
			const described = [
				...GlobalOptions,
				...[...registry.getCommands().values()].flatMap((command) => [
					...(command.metadata.options ?? []),
					...(command.metadata.args ?? []).flatMap((arg) => [
						arg,
						...(arg.subcommands ?? []),
					]),
				]),
			];

			const unfit = described
				.map(({ name, description }) => ({
					name,
					first: firstSentence(description),
				}))
				.filter(
					({ first }) => !first.endsWith(".") || first.length >= 100
				);

			expect(unfit).toEqual([]);
		});
	});

	describe("rogen help <command>", () => {
		it("should print the command's usage and arguments", async () => {
			await help("build");

			const [description, usage] = printed().split("\n\n");
			expect(description.split("\n").join(" ")).toBe(
				registry.getCommand("build")?.metadata.description
			);
			expect(usage).toBe("USAGE:\n    rogen build [OPTIONS] [PROJECT]");
			expect(printed()).toContain("<PROJECT>");
			expect(printed()).toContain("A folder, a .rogen.json file");
		});

		it("should give every command examples, after its options", async () => {
			for (const command of registry.getCommands().values()) {
				info.mockClear();
				await help(command.id);

				const text = printed();
				expect(
					command.metadata.examples?.length
				).toBeGreaterThanOrEqual(2);
				expect(text).toContain(
					`EXAMPLES:\n    ${command.metadata.examples?.[0]}`
				);
				expect(text.indexOf("EXAMPLES:")).toBeGreaterThan(
					text.indexOf("OPTIONS:")
				);
			}
		});

		it("should resolve the command from --help as well", async () => {
			await harness.run("help", {
				positionals: ["build"],
				options: { help: true },
			});

			expect(printed()).toContain("rogen build");
		});

		it("should return an error naming an unknown command", async () => {
			const result = await help("prod");

			expect((result as ResultError<Error>).error).toBeInstanceOf(
				UsageError
			);
			expect((result as ResultError<Error>).error.message).toContain(
				'Unknown command, topic or code "prod"'
			);
		});

		it("should point to the codes that start with a name that is a code prefix", async () => {
			const result = await help("route");

			expect((result as ResultError<Error>).error.message).toBe(
				"Unknown command, topic or code \"route\". Run 'rogen help codes route' for the codes that start with it."
			);
		});

		it("should suggest the command a misspelled one is closest to", async () => {
			const result = await help("bulid");

			expect((result as ResultError<Error>).error.message).toBe(
				"Unknown command, topic or code \"bulid\". Did you mean 'rogen help build'?"
			);
		});
	});

	describe("a diagnostic code named without its module", () => {
		it("should print the one code it is the end of, in any case", async () => {
			for (const name of ["strayAt", "strayat", "STRAYAT"]) {
				info.mockClear();
				const result = await help(name);

				expect(result.isOk()).toBe(true);
				expect(printed().split("\n")[0]).toBe("route.strayAt");
			}
		});

		it("should suggest the code a misspelled end is closest to", async () => {
			const result = await help("strayAd");

			expect((result as ResultError<Error>).error.message).toContain(
				"Did you mean 'rogen help route.strayAt'?"
			);
		});

		it("should suggest rather than print when several codes end in the name", async () => {
			const result = await help("invalidSyntax");

			expect((result as ResultError<Error>).error.message).toContain(
				"Did you mean"
			);
			expect(info).not.toHaveBeenCalled();
		});
	});

	describe("rogen help <topic>", () => {
		it.each(["routing", "Config"])(
			"should print the %s topic as rogen doc does",
			async (topic) => {
				const result = await help(topic);

				expect(result.isOk()).toBe(true);
				expect(printed()).toBe(helpTexts.topics[topic.toLowerCase()]);
			}
		);

		it("should print a topic as JSON as rogen doc does", async () => {
			await harness.run("help", {
				positionals: ["layout"],
				options: { json: true },
			});

			expect(JSON.parse(printed())).toEqual({
				topic: "layout",
				text: helpTexts.topics.layout,
			});
		});

		it("should list no topic in the overview", async () => {
			await help();

			expect(printed()).not.toContain("Topics:");
			expect(printed()).toContain("'rogen doc <topic>'");
		});

		it("should name no topic after a command", () => {
			const commands = [...registry.getCommands().keys()];

			expect(
				Object.keys(helpTexts.topics).filter((topic) =>
					commands.includes(topic)
				)
			).toEqual([]);
		});
	});

	describe("rogen help <code>", () => {
		it("should print the code's section, headed by the code", async () => {
			await help("route.strayAt");

			expect(printed().split("\n")[0]).toBe("route.strayAt");
			expect(printed()).toContain("Error.");
		});

		it("should print the code written in another case", async () => {
			await help("route.strayat");

			expect(printed().split("\n")[0]).toBe("route.strayAt");
		});

		it("should suggest the code a misspelled one is closest to", async () => {
			const result = await help("route.strayAd");

			expect((result as ResultError<Error>).error.message).toBe(
				"Unknown diagnostic code \"route.strayAd\". Did you mean 'rogen help route.strayAt'?"
			);
		});

		it("should point at the list of codes for a code close to none", async () => {
			const result = await help("route.nosuch");

			expect((result as ResultError<Error>).error.message).toBe(
				"Unknown diagnostic code \"route.nosuch\". Run 'rogen help codes' to see every code."
			);
		});
	});

	describe("option table", () => {
		it("should write an option's placeholder after it", async () => {
			const options = [
				{
					name: "thing",
					short: "t",
					type: "string",
					placeholder: "path",
					description: "Takes a thing.",
				},
			] as const satisfies readonly OptionDescriptor[];
			store.add(
				registerCommand(
					class extends AbstractCommand<typeof options> {
						constructor() {
							super({
								id: "placeholder",
								metadata: {
									summary: "Does a thing",
									description: "A test command.",
									options,
								},
							});
						}

						async run(): Promise<Result<void, Error>> {
							return ok(undefined);
						}
					}
				)
			);

			await help("placeholder");

			expect(printed()).toContain("-t, --thing <PATH>");
		});

		it("should write the capitalised name for a string option without a placeholder", async () => {
			const options = [
				{
					name: "thing",
					type: "string",
					description: "Takes a thing.",
				},
			] as const satisfies readonly OptionDescriptor[];
			store.add(
				registerCommand(
					class extends AbstractCommand<typeof options> {
						constructor() {
							super({
								id: "placeholder-fallback",
								metadata: {
									summary: "Does a thing",
									description: "A test command.",
									options,
								},
							});
						}

						async run(): Promise<Result<void, Error>> {
							return ok(undefined);
						}
					}
				)
			);

			await help("placeholder-fallback");

			expect(printed()).toContain("--thing <THING>");
		});

		it("should mark an option that may repeat", async () => {
			const options = [
				{
					name: "thing",
					type: "string",
					multiple: true,
					description: "Takes things.",
				},
			] as const satisfies readonly OptionDescriptor[];
			store.add(
				registerCommand(
					class extends AbstractCommand<typeof options> {
						constructor() {
							super({
								id: "repeatable",
								metadata: {
									summary: "Does a thing",
									description: "A test command.",
									options,
								},
							});
						}

						async run(): Promise<Result<void, Error>> {
							return ok(undefined);
						}
					}
				)
			);

			await help("repeatable");

			expect(printed()).toContain("Takes things. (repeatable)");
		});

		it("should accept every option that help prints for a command", async () => {
			for (const command of registry.getCommands().values()) {
				info.mockClear();
				await help(command.id);

				const options: readonly OptionDescriptor[] = [
					...GlobalOptions,
					...(command.metadata.options ?? []),
				];
				for (const option of options) {
					expect(printed()).toContain(`--${flagText(option)}`);

					const argv = [
						command.id,
						`--${flagName(option)}`,
						...(option.type === "string"
							? [option.values?.[0] ?? "x"]
							: []),
					];
					expect(parseCommandLine(...argv).isOk()).toBe(true);
				}
			}
		});

		it("should print every option the parser accepts", async () => {
			const printedByAll = new Set<string>();
			for (const command of registry.getCommands().values()) {
				info.mockClear();
				await help(command.id);
				printedByAll.add(printed());
			}
			const everything = [...printedByAll].join("\n");

			for (const option of registry.getOptions()) {
				expect(everything).toContain(`--${flagText(option)}`);
			}
		});

		it("should bind each short flag to exactly one option", () => {
			const shorts = registry
				.getOptions()
				.flatMap((option) => (option.short ? [option.short] : []));

			expect(new Set(shorts).size).toBe(shorts.length);
		});
	});
});
