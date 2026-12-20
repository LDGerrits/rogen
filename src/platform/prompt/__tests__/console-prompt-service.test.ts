import { ConsolePromptService } from "../console-prompt-service.js";
import { KEY, ScriptedTerminal } from "./scripted-terminal.js";

describe("ConsolePromptService", () => {
	let terminal: ScriptedTerminal;
	let service: ConsolePromptService;

	beforeEach(() => {
		terminal = new ScriptedTerminal();
		service = new ConsolePromptService({
			...terminal,
			interactive: true,
			color: true,
		});
	});

	afterEach(() => {
		terminal[Symbol.dispose]();
	});

	describe("isInteractive", () => {
		it("should be true when the environment says a person can answer", () => {
			expect(service.isInteractive).toBe(true);
		});

		it("should be false when the environment says no one can answer", () => {
			const declined = new ConsolePromptService({
				...terminal,
				interactive: false,
				color: true,
			});
			expect(declined.isInteractive).toBe(false);
		});
	});

	describe("warm", () => {
		it("should load the prompt library once, so that a question shows at once", async () => {
			service.warm();
			service.warm();

			const asked = service.confirm({ message: "Go?" });
			await terminal.press(KEY.enter);

			expect(await asked).toBe(true);
		});
	});

	describe("holdKeys", () => {
		it("should take the keys raw while held, and let them go after", async () => {
			const modes: boolean[] = [];
			terminal.input.setRawMode = (mode: boolean) =>
				void modes.push(mode);

			const keys = service.holdKeys();
			await terminal.press("x", KEY.enter);
			keys[Symbol.dispose]();

			expect(modes).toEqual([true, false]);
			expect(keys.cancelled.aborted).toBe(false);
			expect(terminal.input.listenerCount("data")).toBe(0);
			expect(terminal.input.isPaused()).toBe(true);
		});

		it("should abort its signal on Ctrl+C", async () => {
			using keys = service.holdKeys();
			await terminal.press(KEY.ctrlC);

			expect(keys.cancelled.aborted).toBe(true);
			expect(keys.pressed.aborted).toBe(false);
		});

		it("should tell any other key from Ctrl+C", async () => {
			using keys = service.holdKeys();
			await terminal.press(KEY.enter);

			expect(keys.pressed.aborted).toBe(true);
			expect(keys.cancelled.aborted).toBe(false);
		});

		it.each([
			["no one can answer", { interactive: false }],
			["the input is not a terminal", { isTTY: false }],
			["the input is raw already", { isRaw: true }],
		])("should hold nothing where %s", (_case, setup) => {
			const modes: boolean[] = [];
			Object.assign(terminal.input, {
				setRawMode: (mode: boolean) => void modes.push(mode),
				...("isTTY" in setup && { isTTY: setup.isTTY }),
				...("isRaw" in setup && { isRaw: setup.isRaw }),
			});
			const held = new ConsolePromptService({
				...terminal,
				interactive: !("interactive" in setup),
				color: true,
			}).holdKeys();
			held[Symbol.dispose]();

			expect(modes).toEqual([]);
		});
	});

	describe("colours", () => {
		const hintCode = "\u001b[2m";

		const drawn = async (color: boolean) => {
			const service = new ConsolePromptService({
				...terminal,
				interactive: true,
				color,
			});
			const asked = service.confirm({ message: "Go?", hint: "a hint" });
			await terminal.press(KEY.enter);
			await asked;
			return terminal.raw;
		};

		it("should dim the hint when colours are on", async () => {
			expect(await drawn(true)).toContain(hintCode);
		});

		it("should draw none of its own escape codes when colours are off", async () => {
			const raw = await drawn(false);

			expect(raw).toContain("Go?");
			expect(raw).not.toContain(hintCode);
		});
	});

	describe("frame", () => {
		const details = {
			description: "Folders to scan.",
			hint: "Found code in: src",
		};
		const prompts = {
			confirm: () =>
				service.confirm({ message: "Source paths", ...details }),
			select: () =>
				service.select({
					message: "Source paths",
					choices: [{ value: "a", label: "A" }],
					...details,
				}),
		};

		for (const [kind, ask] of Object.entries(prompts)) {
			it(`should show the details while a ${kind} is open and drop them once answered`, async () => {
				const answer = ask();
				await terminal.press();
				const open = terminal.screen;
				await terminal.press(KEY.enter);
				await answer;
				const answered = terminal.screen.slice(open.length);

				expect(open).toContain("Folders to scan.");
				expect(open).toContain("Found code in: src");
				expect(answered).toContain("Source paths");
				expect(answered).not.toContain("Folders to scan.");
				expect(answered).not.toContain("Found code in: src");
			});

			it(`should draw one gutter per line for a ${kind}`, async () => {
				const answer = ask();
				await terminal.press(KEY.enter);
				await answer;
				expect(terminal.screen).not.toMatch(/│\s+│/);
			});
		}

		it("should wrap a long description under the gutter", async () => {
			const words = Array(30).fill("scan").join(" ");
			const answer = service.confirm({
				message: "Source paths",
				description: words,
			});
			await terminal.press(KEY.ctrlC);
			await answer;
			const lines = terminal.screen
				.split("\n")
				.filter((line) => line.includes("scan"));
			expect(lines.length).toBeGreaterThan(1);
			for (const line of lines) expect(line).toMatch(/^│/);
		});

		it("should wrap a description to the terminal and keep each line's indent", async () => {
			expect(service.detailWidth).toBeUndefined();
			Object.assign(terminal.output, { columns: 30 });
			const answer = service.confirm({
				message: "Source paths",
				description: `  ${Array(8).fill("scan").join(" ")}`,
			});
			await terminal.press(KEY.ctrlC);
			await answer;

			expect(
				terminal.screen
					.split("\n")
					.filter((line) => line.includes("scan"))
			).toEqual(["│    scan scan scan scan scan", "│    scan scan scan"]);
			expect(service.detailWidth).toBe(27);
		});

		it("should show every choice's hint, not only the focused one", async () => {
			const answer = service.select({
				message: "Routes",
				choices: [
					{ value: "a", label: "A", hint: "→ first" },
					{ value: "b", label: "B", hint: "→ second" },
				],
			});
			await terminal.press();
			expect(terminal.screen).toContain("→ first");
			expect(terminal.screen).toContain("→ second");
			await terminal.press(KEY.ctrlC);
			await answer;
		});
	});

	describe("end of input", () => {
		const choices = [{ value: "a", label: "A" }];

		it("should cancel a select at Ctrl+D", async () => {
			const answer = service.select({ message: "Language", choices });
			await terminal.press(KEY.ctrlD);

			expect(await answer).toBeUndefined();
		});

		it("should cancel a confirm at Ctrl+D", async () => {
			const answer = service.confirm({ message: "Sample" });
			await terminal.press(KEY.ctrlD);

			expect(await answer).toBeUndefined();
		});

		it("should cancel a prompt when the input ends", async () => {
			const answer = service.select({ message: "Language", choices });
			await terminal.press();
			terminal.input.end();

			expect(await answer).toBeUndefined();
		});

		it("should ask the next prompt as usual after one that was answered", async () => {
			const first = service.confirm({ message: "One" });
			await terminal.press(KEY.enter);
			await first;
			const second = service.confirm({ message: "Two" });
			await terminal.press(KEY.ctrlD);

			expect(await second).toBeUndefined();
		});
	});

	describe("details", () => {
		it("should show the description and hint under the message", async () => {
			const answer = service.confirm({
				message: "Source paths",
				description: "Folders to scan.",
				hint: "Found code in: src",
			});
			await terminal.press(KEY.ctrlC);
			await answer;
			const lines = terminal.screen.split("\n");
			const message = lines.findIndex((line) =>
				line.includes("Source paths")
			);
			const description = lines.findIndex((line) =>
				line.includes("Folders to scan.")
			);
			const hint = lines.findIndex((line) =>
				line.includes("Found code in: src")
			);
			expect(message).toBeGreaterThanOrEqual(0);
			expect(description).toBeGreaterThan(message);
			expect(hint).toBeGreaterThan(description);
		});
	});

	describe("confirm", () => {
		it("should resolve to the initial value on Enter", async () => {
			const answer = service.confirm({
				message: "Add a place?",
				initialValue: false,
			});
			await terminal.press(KEY.enter);
			expect(await answer).toBe(false);
		});

		it("should resolve to true when y is pressed", async () => {
			const answer = service.confirm({
				message: "Add a place?",
				initialValue: false,
			});
			await terminal.press("y", KEY.enter);
			expect(await answer).toBe(true);
		});

		it("should resolve to undefined on Ctrl+C", async () => {
			const answer = service.confirm({ message: "Add a place?" });
			await terminal.press(KEY.ctrlC);
			expect(await answer).toBeUndefined();
		});
	});

	describe("select", () => {
		const choices = [
			{ value: "a", label: "A" },
			{ value: "b", label: "B" },
		] as const;

		it("should resolve to the initial value on Enter", async () => {
			const answer = service.select({
				message: "Pick",
				choices,
				initialValue: "b",
			});
			await terminal.press(KEY.enter);
			expect(await answer).toBe("b");
		});

		it("should resolve to the choice moved to", async () => {
			const answer = service.select({ message: "Pick", choices });
			await terminal.press(KEY.down, KEY.enter);
			expect(await answer).toBe("b");
		});

		it("should resolve to undefined on Ctrl+C", async () => {
			const answer = service.select({ message: "Pick", choices });
			await terminal.press(KEY.ctrlC);
			expect(await answer).toBeUndefined();
			expect(terminal.raw).toContain("\u001b[9m\u001b[2mA");
		});

		it("should strike out no answer when a select without choices is cancelled", async () => {
			const answer = service.select({ message: "Pick", choices: [] });
			await terminal.press(KEY.ctrlC);

			expect(await answer).toBeUndefined();
			expect(terminal.raw).not.toContain("\u001b[9m");
		});
	});
});
