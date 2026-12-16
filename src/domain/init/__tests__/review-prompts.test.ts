import {
	ACCEPT_DEFAULT,
	MockPromptService,
} from "../../../platform/prompt/__tests__/mock-prompt-service.js";
import { reviewOf } from "./init-of.js";

describe("ReviewPrompts", () => {
	it("should hold the real keyboard from either view", () => {
		const real = new MockPromptService([]);
		const review = reviewOf(real);

		for (const view of [review.quick, review.essential]) {
			const keys = view.holdKeys();
			expect(real.keysHeld).toBe(true);
			keys[Symbol.dispose]();
			expect(real.keysHeld).toBe(false);
		}
	});

	it("should take the default of a quick question without asking", async () => {
		const real = new MockPromptService([]);
		const review = reviewOf(real);

		expect(
			await review.quick.confirm({ message: "A", initialValue: false })
		).toBe(false);
		expect(
			await review.quick.select({
				message: "B",
				choices: [
					{ value: "x", label: "x" },
					{ value: "y", label: "y" },
				],
				initialValue: "y",
			})
		).toBe("y");
		expect(real.asked).toEqual([]);
		expect(review.asked).toBe(2);
	});

	it("should take yes for a quick confirm that names no default", async () => {
		const real = new MockPromptService([]);

		expect(await reviewOf(real).quick.confirm({ message: "A" })).toBe(true);
		expect(real.asked).toEqual([]);
	});

	it("should ask an essential question, and not ask it twice", async () => {
		const real = new MockPromptService(["luau"]);
		const review = reviewOf(real);
		const language = () =>
			review.essential.select({
				message: "Language",
				choices: [{ value: "luau", label: "Luau" }],
			});

		expect(await language()).toBe("luau");
		expect(await language()).toBe("luau");
		expect(real.asked).toEqual(["Language"]);
	});

	it("should ask only the quick questions when customizing, with the answer given before preselected", async () => {
		const real = new MockPromptService([
			"roblox-ts",
			false,
			ACCEPT_DEFAULT,
		]);
		const review = reviewOf(real);
		const language = () =>
			review.essential.select({
				message: "Language",
				choices: [
					{ value: "luau", label: "Luau" },
					{ value: "roblox-ts", label: "roblox-ts" },
				],
			});
		const hook = () =>
			review.quick.confirm({ message: "Hook", initialValue: true });
		await language();
		await hook();
		review.begin("customize");

		await language();
		await hook();
		review.begin("customize");
		await language();
		const again = await hook();

		expect(real.asked).toEqual(["Language", "Hook", "Hook"]);
		expect(again).toBe(false);
		expect(await language()).toBe("roblox-ts");
	});

	it("should remember an answer by the question's id when its message changes", async () => {
		const real = new MockPromptService([false]);
		const review = reviewOf(real);
		const hook = (agents: string) =>
			review.quick.confirm({
				id: "hook",
				message: `Add a hook to ${agents}?`,
				initialValue: true,
			});
		review.begin("customize");
		await hook("Claude Code");
		review.begin("quick");

		expect(await hook("Claude Code and Gemini CLI")).toBe(false);
	});

	it("should forget what a pass answered when it is undone", async () => {
		const real = new MockPromptService([false]);
		const review = reviewOf(real);
		const hook = () =>
			review.quick.confirm({ message: "Hook", initialValue: true });
		review.begin("customize");
		await hook();
		review.undo();
		review.begin("quick");

		expect(await hook()).toBe(true);
	});
});
