import { ConsolePromptService } from "../console-prompt-service.js";
import { KEY, ScriptedTerminal } from "./scripted-terminal.js";

const SUMMARY = [
	"Project   one place, Luau, lifting default.project.json",
	"Code      src → server, client, shared; other files to ReplicatedStorage/Shared",
	"Agents    rules in AGENTS.md",
	"Rojo      ready",
	"Files     AGENTS.md, default.rogen.json, a very long file name that goes past the width of the terminal.txt",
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
				{
					value: "customise",
					label: "Customise",
					hint: "change the defaults",
				},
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

	it("should draw the summary prompt after a move down and pick Customise", async () => {
		const answer = summary();
		await terminal.press(KEY.down, KEY.enter);

		expect(await answer).toBe("customise");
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
			message: "Language",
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
				"Writes .agents/hooks/rogen-check.mjs and registers it with the agent. It runs when the agent is about to stop, on the files it changed.",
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
