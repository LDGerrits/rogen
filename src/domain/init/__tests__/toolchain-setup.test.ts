import path from "path";
import { err, ok } from "../../../base/result.js";
import { ServerFinder } from "../../runner/server-finder.js";
import { ToolLocator } from "../../toolchain/tool-locator.js";
import { ToolManifest } from "../../toolchain/tool-manifest.js";
import { ToolchainSetup, ToolState } from "../toolchain-setup.js";
import { directoryOf, planOf } from "./init-fixtures.js";

const target = path.resolve("/mock/my-game");

function stateOf({
	rojo,
	managers = [],
	manifests = [],
}: {
	rojo: boolean;
	managers?: readonly string[];
	manifests?: readonly ToolManifest[];
}): Promise<ToolState> {
	const finder = {
		find: async () => (rojo ? ok({}) : err([])),
	} as unknown as ServerFinder;
	const locator = {
		find: async (command: string) =>
			managers.includes(command) ? `/bin/${command}` : undefined,
	} as unknown as ToolLocator;
	return ToolchainSetup.stateOf(target, manifests, target, {
		finder,
		locator,
	});
}

describe("ToolchainSetup", () => {
	describe("stateOf", () => {
		it("should not count a Rojo that resolves when a tool manager is installed", async () => {
			const state = await stateOf({ rojo: true, managers: ["rokit"] });

			expect(state.rojoReady).toBe(false);
			expect(state.manager).toMatchObject({
				id: "rokit",
				installed: true,
			});
		});

		it("should count a Rojo that resolves when no tool manager is installed", async () => {
			const state = await stateOf({ rojo: true });

			expect(state.rojoReady).toBe(true);
		});

		it("should not count a missing Rojo", async () => {
			const state = await stateOf({ rojo: false });

			expect(state.rojoReady).toBe(false);
			expect(state.manager.installed).toBe(false);
		});

		it("should count a Rojo a manifest pins", async () => {
			const manifest = ToolManifest.parse(
				"rokit.toml",
				'[tools]\nrojo = "rojo-rbx/rojo@7.5.1"\n'
			)!;

			const state = await stateOf({
				rojo: true,
				managers: ["rokit"],
				manifests: [manifest],
			});

			expect(state.rojoReady).toBe(true);
		});
	});

	describe("plan", () => {
		it("should pin Rojo and run the manager's install when Rojo resolves beside an installed manager", async () => {
			const state = await stateOf({ rojo: true, managers: ["aftman"] });
			const setup = new ToolchainSetup(async () => state);

			const planned = planOf(setup, state, directoryOf()).unwrap();

			expect(planned.nextSteps.setup).toContainEqual(
				"Run 'aftman install' to install Rojo."
			);
		});

		it("should leave Rojo alone when it resolves and no manager is installed", async () => {
			const state = await stateOf({ rojo: true });
			const setup = new ToolchainSetup(async () => state);

			const planned = planOf(setup, state, directoryOf()).unwrap();

			expect(planned.nextSteps.setup).toEqual([]);
		});
	});
});
