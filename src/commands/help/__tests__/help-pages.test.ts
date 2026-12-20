import { Command } from "../../../platform/commands/commands.js";
import { HelpPages } from "../help-pages.js";

const commandOf = (metadata: Partial<Command["metadata"]>): Command => ({
	id: "demo",
	handler: { run: () => Promise.reject(new Error("not run")) } as never,
	metadata: {
		summary: "Demo a thing.",
		description: "Demo a thing.",
		...metadata,
	},
});

describe("HelpPages", () => {
	it("should write a required argument in angle brackets in the usage line", () => {
		const command = commandOf({
			args: [{ name: "place", description: "The place to demo." }],
		});

		expect(
			new HelpPages(new Map()).textOf({ kind: "command", command })
		).toContain("rogen demo [OPTIONS] <PLACE>");
	});

	it("should write the usage of a command that declares no arguments", () => {
		const command = commandOf({});

		expect(
			new HelpPages(new Map())
				.textOf({ kind: "command", command })
				.split("\n")
		).toContain("    rogen demo [OPTIONS]");
	});

	it("should list a command it has no place for after the others, by name", () => {
		const named = (id: string): [string, Command] => [
			id,
			{ ...commandOf({ summary: `The ${id} command.` }), id },
		];
		const pages = new HelpPages(
			new Map([
				named("zeta"),
				named("serve"),
				named("alpha"),
				named("init"),
			])
		);

		const listed = pages
			.overview()
			.split("\n")
			.filter((line) => / command\.$/.test(line))
			.map((line) => line.trim().split(/\s+/)[0]);

		expect(listed).toEqual(["init", "serve", "alpha", "zeta"]);
	});

	it("should give no text for a topic it doesn't have", () => {
		expect(
			new HelpPages(new Map()).textOf({ kind: "topic", name: "nothing" })
		).toBe("");
	});
});
