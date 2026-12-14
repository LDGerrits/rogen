import { ConsolePromptService } from "../console-prompt-service.js";
import { KEY, ScriptedTerminal } from "./scripted-terminal.js";

const SUMMARY = [
	"Luau, one place, from default.project.json",
	"",
	"src",
	"  server       → ServerScriptService",
	"  other files  → ReplicatedStorage/Shared",
	"",
	"Writes   default.rogen.json, AGENTS.md, a very long file name that goes past the width of the terminal.txt",
].join("\n");

describe("ConsolePromptService frames", () => {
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

	const drawn = () => terminal.raw.replaceAll("\x1b", "<esc>");

	const summary = () =>
		service.select({
			message: "Create this project?",
			description: SUMMARY,
			choices: [
				{ value: "yes", label: "Yes" },
				{ value: "customize", label: "Customize" },
				{ value: "cancel", label: "Cancel" },
			],
			initialValue: "yes",
		});

	it("should draw the summary prompt and accept the first choice", async () => {
		const answer = summary();
		await terminal.press(KEY.enter);

		expect(await answer).toBe("yes");
		expect(drawn()).toMatchSnapshot();
	});

	it("should draw the summary prompt after a move down and pick Customize", async () => {
		const answer = summary();
		await terminal.press(KEY.down, KEY.enter);

		expect(await answer).toBe("customize");
		expect(drawn()).toMatchSnapshot();
	});

	it("should draw the summary prompt cancelled with Ctrl+C", async () => {
		const answer = summary();
		await terminal.press(KEY.ctrlC);

		expect(await answer).toBeUndefined();
		expect(drawn()).toMatchSnapshot();
	});

	it("should draw a language question with a hint on the detected choice", async () => {
		const answer = service.select({
			id: "language",
			message: "Which language?",
			choices: [
				{ value: "luau", label: "Luau" },
				{
					value: "roblox-ts",
					label: "roblox-ts",
					hint: "found tsconfig.json",
				},
			],
			initialValue: "roblox-ts",
		});
		await terminal.press(KEY.enter);

		expect(await answer).toBe("roblox-ts");
		expect(drawn()).toMatchSnapshot();
	});

	it("should draw a confirm that starts on no and is answered yes", async () => {
		const answer = service.confirm({
			id: "agentHook",
			message: "Add a hook that reports Rogen warnings to Claude Code?",
			description:
				"It checks the files an agent changed before the agent stops.",
			initialValue: false,
		});
		await terminal.press("y");

		expect(await answer).toBe(true);
		expect(drawn()).toMatchSnapshot();
	});

	it("should draw a confirm answered no", async () => {
		const answer = service.confirm({
			message: "Add the Greeter sample?",
			initialValue: true,
		});
		await terminal.press("n");

		expect(await answer).toBe(false);
		expect(drawn()).toMatchSnapshot();
	});

	it("should draw a confirm without colours as plain text", async () => {
		const plain = new ConsolePromptService({
			...terminal,
			interactive: true,
			color: false,
		});
		const answer = plain.confirm({
			message: "Add the Greeter sample?",
			hint: "three scripts",
		});
		await terminal.press(KEY.enter);

		expect(await answer).toBe(true);
		expect(drawn()).toMatchSnapshot();
	});
});
