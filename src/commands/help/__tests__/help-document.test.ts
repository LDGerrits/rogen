import { jest } from "@jest/globals";
import { DefaultCommandExitCodes, UsageError } from "../../../base/errors.js";
import { ResultError } from "../../../base/result.js";
import {
	Command,
	CommandRegistry,
	Extensions,
} from "../../../platform/commands/commands.js";
import { DOCS_URL } from "../../../platform/product/product-service.js";
import { MockProductService } from "../../../platform/product/__tests__/mock-product-service.js";
import { NullLogService } from "../../../platform/log/null-log-service.js";
import { Registry } from "../../../platform/registry/registry.js";
import { commandHarness } from "../../__tests__/command-harness.js";
import "../../build/build-command.js";
import "../../check/check-command.js";
import "../../fmt-project/fmt-project-command.js";
import "../doc-command.js";
import "../help-command.js";
import "../../init/init-command.js";
import "../../serve/serve-command.js";
import "../../where/where-command.js";
import "../../write/write-command.js";
import { HelpDocument } from "../help-document.js";
import { helpTexts } from "../help-texts.js";

describe("rogen help --json", () => {
	const registry = Registry.as<CommandRegistry>(Extensions.Commands);
	let logService: NullLogService;
	let print: ReturnType<typeof jest.spyOn>;

	const help = (...positionals: string[]) =>
		commandHarness({
			log: logService,
			product: new MockProductService("2.3.4"),
		}).run("help", { positionals, options: { json: true } });

	const document = () => JSON.parse(String(print.mock.calls[0][0]));

	beforeEach(() => {
		logService = new NullLogService();
		print = jest.spyOn(logService, "result");
	});

	describe("without a name", () => {
		it("should list the commands, the global options, the exit codes and the error kinds", async () => {
			const result = await help();

			expect(result.isOk()).toBe(true);
			const { version, commands, globalOptions, exitCodes, errorKinds } =
				document();
			expect(version).toBe("2.3.4");
			expect(commands.map(({ name }: { name: string }) => name)).toEqual([
				...registry.getCommands().keys(),
			]);
			expect(
				globalOptions.map(({ name }: { name: string }) => name)
			).toEqual(["color", "help", "version", "verbose", "quiet"]);
			expect(Object.keys(exitCodes)).toEqual(["0", "1", "2", "128+N"]);
			expect(Object.keys(errorKinds)).toEqual([
				"usage",
				"project",
				"tool",
				"io",
				"cancelled",
				"internal",
			]);
		});

		it("should print one line", async () => {
			await help();

			expect(String(print.mock.calls[0][0])).not.toContain("\n");
		});

		it("should leave the prose of arguments and options to the command's own page", async () => {
			await help();

			const { commands } = document();
			const build = commands.find(
				({ name }: { name: string }) => name === "build"
			);
			expect(build.args).toEqual([{ name: "project", optional: true }]);
			expect(build.options).toContainEqual({
				name: "output",
				short: "o",
				type: "string",
			});
		});

		it("should say what each command does beyond printing", async () => {
			await help();

			const effects = Object.fromEntries(
				document().commands.map(
					({
						name,
						effects,
					}: {
						name: string;
						effects: string[];
					}) => [name, effects]
				)
			);
			expect(effects).toMatchObject({
				build: ["writesFiles", "runsProcesses", "longRunning"],
				serve: ["writesFiles", "runsProcesses", "longRunning"],
				init: ["writesFiles", "runsProcesses"],
				"fmt-project": ["writesFiles"],
				doc: ["opensBrowser"],
				check: [],
				where: [],
				help: [],
			});
		});

		it("should be small enough to read before every task", async () => {
			await help();

			expect(String(print.mock.calls[0][0]).length).toBeLessThan(5000);
		});
	});

	it("should declare what every command can do, even when it is nothing", () => {
		for (const command of registry.getCommands().values())
			expect([command.id, command.metadata.effects]).toEqual([
				command.id,
				expect.any(Array),
			]);
	});

	describe("with a command", () => {
		it("should add the descriptions, examples and the shape of what it prints", async () => {
			await help("build");

			const build = document();
			expect(build.name).toBe("build");
			expect(build.args[0].description).toContain(
				"A folder, a .rogen.json file"
			);
			expect(build.options).toContainEqual(
				expect.objectContaining({
					name: "output",
					description: expect.stringContaining("place or model file"),
				})
			);
			expect(build.examples).toContain("rogen build -o game.rbxl --json");
			expect(build.failure).toBe(
				"{diagnostics:[Diagnostic]}|{error:Error}"
			);
			expect(build.shapes.Error).toContain("kind:");
			expect(build.output.document).toBe(
				"{changed:bool,configs:[WriteEntry],rojo?:RojoEntry}"
			);
			expect(Object.keys(build.shapes)).toEqual(
				expect.arrayContaining([
					"WriteEntry",
					"RojoEntry",
					"Diagnostic",
				])
			);
		});

		it("should write a shape that several commands share the same way", async () => {
			await help("check");
			const check = document().shapes.Diagnostic;
			print.mockClear();
			await help("where");

			expect(document().shapes.Diagnostic).toBe(check);
		});

		it("should describe the output of help itself", async () => {
			await help("help");

			expect(document().output.document).toContain("code:string");
		});

		it("should say what each exit code means for the command, where it differs", async () => {
			await help("check");
			const check = document().exitCodes;
			print.mockClear();
			await help("build");

			expect(check["1"]).toContain("a warning included");
			expect(check["0"]).toBe("no diagnostics");
			expect(document().exitCodes).toEqual(
				expect.objectContaining({ "2": expect.any(String) })
			);
			expect(document().exitCodes["0"]).toBe("done (warnings included)");
			expect(document().exitCodes["1"]).toContain("Rojo failed");
		});

		it("should give a command the general meaning of each code it doesn't say differently", async () => {
			await help("doc");

			expect(document().exitCodes).toEqual({
				...DefaultCommandExitCodes,
				"0": "done",
			});
		});

		it("should not say Rojo or a terminal in the exit codes of a command that needs neither", async () => {
			for (const name of [
				"check",
				"doc",
				"fmt-project",
				"help",
				"init",
				"where",
				"write",
			]) {
				print.mockClear();
				await help(name);

				expect(
					Object.values(
						document().exitCodes as Record<string, string>
					)
				).not.toContainEqual(expect.stringMatching(/Rojo|terminal/));
			}
		});

		it("should resolve the name in any case", async () => {
			await help("Where");

			expect(document().name).toBe("where");
		});
	});

	describe("with codes and a prefix", () => {
		it("should list only the codes that start with it, in any case", async () => {
			await help("codes", "Route.");

			const { codes } = document();
			expect(codes.length).toBeGreaterThan(0);
			expect(
				codes.every(({ code }: { code: string }) =>
					code.startsWith("route.")
				)
			).toBe(true);
		});

		it("should take a module name without the dot", async () => {
			await help("codes", "route");
			const bare = document().codes.length;
			print.mockClear();
			await help("codes");

			expect(document().codes.length).toBeGreaterThan(bare);
		});

		it("should fail when no code starts with it", async () => {
			const result = await help("codes", "nope");

			expect(
				((result as ResultError<Error>).error as UsageError).hint
			).toContain("rogen help codes");
		});

		it("should refuse a second word after anything but codes", async () => {
			const result = await help("build", "route");

			expect((result as ResultError<Error>).error).toBeInstanceOf(
				UsageError
			);
		});
	});

	describe("with a diagnostic code", () => {
		it("should print its text and where the docs explain it", async () => {
			await help("route.strayAt");

			expect(document()).toEqual({
				code: "route.strayAt",
				text: helpTexts.diagnostics["route.strayAt"],
				url: `${DOCS_URL}/diagnostics#route-strayat`,
			});
		});

		it("should resolve a code named without its module", async () => {
			await help("strayAt");

			expect(document().code).toBe("route.strayAt");
		});
	});

	describe("with codes", () => {
		it("should list every code with its severity, meaning and docs link", async () => {
			await help("codes");

			const { codes } = document();
			expect(codes.map(({ code }: { code: string }) => code)).toEqual(
				Object.keys(helpTexts.diagnostics)
			);
			expect(codes).toContainEqual({
				code: "config.unknownField",
				severity: "error",
				severities: ["error", "warning"],
				summary:
					"The config has a key that is neither one of Rojo's nor one of Rogen's.",
				url: `${DOCS_URL}/diagnostics#config-unknownfield`,
			});
			expect(codes).toContainEqual(
				expect.objectContaining({
					code: "roblox.unsupportedService",
					severity: "error",
				})
			);
			expect(codes).toContainEqual(
				expect.objectContaining({
					code: "tree.instanceClash",
					severity: "warning",
					severities: ["warning", "error"],
				})
			);
			for (const { summary } of codes) {
				expect(summary).toMatch(/^[A-Z`"].*[.!?]$/);
				expect(summary).not.toMatch(/\b(e\.g|i\.e)\.$/);
			}
			for (const text of Object.values(helpTexts.diagnostics))
				expect(text.split("\n\n")[1]).toMatch(
					/^(Error|Warning)(, or error)?[.,] /
				);
		});
	});

	describe("with a name that is neither", () => {
		it("should fail as a usage error that suggests the closest name", async () => {
			const result = await help("bulid");

			const { error } = result as ResultError<Error>;
			expect(error).toBeInstanceOf(UsageError);
			expect((error as UsageError).hint).toBe(
				"Did you mean 'rogen help build'?"
			);
			expect(print).not.toHaveBeenCalled();
		});
	});
});

describe("HelpDocument", () => {
	const commandOf = (metadata: Partial<Command["metadata"]>): Command => ({
		id: "demo",
		handler: {} as never,
		metadata: {
			summary: "Demo a thing.",
			description: "Demo a thing.",
			...metadata,
		},
	});

	it("should list empty arguments, options, effects and examples for a command that declares none", () => {
		const command = commandOf({});

		expect(HelpDocument.command(command)).toEqual({
			name: "demo",
			summary: "Demo a thing.",
			description: "Demo a thing.",
			args: [],
			options: [],
			effects: [],
			examples: [],
			exitCodes: DefaultCommandExitCodes,
		});
		expect(
			HelpDocument.overview(new Map([["demo", command]]), "1.0.0")
				.commands
		).toEqual([
			{
				name: "demo",
				summary: "Demo a thing.",
				args: [],
				options: [],
				effects: [],
			},
		]);
	});

	it("should list an argument's subcommands as its values", () => {
		const command = commandOf({
			args: [
				{
					name: "action",
					description: "What to do.",
					subcommands: [
						{ name: "install", description: "Install it." },
						{ name: "open", description: "Open it." },
					],
				},
			],
		});

		expect(
			HelpDocument.overview(new Map([["demo", command]]), "1.0.0")
				.commands[0].args
		).toEqual([{ name: "action", enum: ["install", "open"] }]);
	});
});
