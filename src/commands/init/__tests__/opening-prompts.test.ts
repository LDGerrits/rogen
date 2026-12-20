import { OpeningPrompts } from "../opening-prompts.js";
import { MockPromptService } from "../../../platform/prompt/__tests__/mock-prompt-service.js";
import { MockLifecycleService } from "../../../platform/lifecycle/__tests__/mock-lifecycle-service.js";

describe("OpeningPrompts", () => {
	const choices = [
		{ value: "a", label: "A" },
		{ value: "b", label: "B" },
	] as const;

	it("should open once, holding the keys, before the first question", async () => {
		const real = new MockPromptService([true, "b"]);
		const held: boolean[] = [];
		const prompts = new OpeningPrompts(
			async () => {
				held.push(real.keysHeld);
			},
			real,
			new MockLifecycleService()
		);

		expect(prompts.opened).toBe(false);
		expect(await prompts.view.confirm({ message: "Go?" })).toBe(true);
		expect(await prompts.view.select({ message: "Which?", choices })).toBe(
			"b"
		);
		expect(held).toEqual([true]);
		expect(real.keysHeld).toBe(false);
		expect(prompts.opened).toBe(true);
	});

	it("should have the real prompts load while it opens", async () => {
		const order: string[] = [];
		const real = Object.assign(new MockPromptService([true]), {
			warm: () => void order.push("warm"),
		});
		const prompts = new OpeningPrompts(
			async () => void order.push("open"),
			real,
			new MockLifecycleService()
		);

		await prompts.view.confirm({ message: "Go?" });

		expect(order).toEqual(["warm", "open"]);
	});

	it.each([
		["Ctrl+C", (real: MockPromptService) => real.ctrlC.abort()],
		[
			"a shutdown",
			(_real: MockPromptService, lifecycle: MockLifecycleService) =>
				lifecycle.shutdown("SIGTERM"),
		],
	])(
		"should answer every question as cancelled after %s during the opening",
		async (_case, interrupt) => {
			const real = new MockPromptService([]);
			const lifecycle = new MockLifecycleService();
			const prompts = new OpeningPrompts(
				async () => interrupt(real, lifecycle),
				real,
				lifecycle
			);

			expect(
				await prompts.view.select({ message: "Which?", choices })
			).toBe(undefined);
			expect(await prompts.view.confirm({ message: "Go?" })).toBe(
				undefined
			);
			expect(real.asked).toEqual([]);
		}
	);

	it("should cut the opening short on any other key, and still ask", async () => {
		const real = new MockPromptService([true]);
		let signalled: boolean | undefined;
		const prompts = new OpeningPrompts(
			async (signal) => {
				real.keyPress.abort();
				signalled = signal.aborted;
			},
			real,
			new MockLifecycleService()
		);

		expect(await prompts.view.confirm({ message: "Go?" })).toBe(true);
		expect(signalled).toBe(true);
	});

	it("should hold the keys and report the terminal as the real prompts do", () => {
		const real = new MockPromptService([], false);
		const prompts = new OpeningPrompts(
			async () => {},
			real,
			new MockLifecycleService()
		);

		prompts.view.holdKeys();

		expect(real.keysHeld).toBe(true);
		expect(prompts.view.isInteractive).toBe(false);
		expect(prompts.view.detailWidth).toBe(undefined);
	});
});
