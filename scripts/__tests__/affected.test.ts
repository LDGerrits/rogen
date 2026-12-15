import { affectedChecks, Layout } from "../affected.js";

const LAYOUT: Layout = {
	modules: ["init", "syncback", "write", "serve", "build"],
	cases: [
		"commands/build-json",
		"commands/check-clean",
		"init/lift-top-folders",
		"init-output/lifted-project",
		"routing/nested-folders",
		"syncback/rename",
	],
	e2eTests: [
		"e2e/e2e.test.ts",
		"e2e/harness.test.ts",
		"e2e/rojo-parity-syncback.test.ts",
		"e2e/serve-rojo.test.ts",
		"e2e/syncback-round-trip.test.ts",
	],
	generated: [
		{
			inputs: ["help", "docs/content/docs/v2/diagnostics.mdx"],
			output: "src/commands/help/help-texts.ts",
		},
	],
};

const checksOf = (...changed: string[]) => affectedChecks(changed, LAYOUT);

describe("affectedChecks", () => {
	it("should run the unit tests of changed source and test files, and keep the changed source fully covered", () => {
		const checks = checksOf(
			"src/base/path.ts",
			"src/base/__tests__/path.test.ts",
			"scripts/changelog.ts"
		);

		expect(checks.unit).toEqual([
			"src/base/path.ts",
			"src/base/__tests__/path.test.ts",
			"scripts/changelog.ts",
		]);
		expect(checks.covered).toEqual(["src/base/path.ts"]);
		expect(checks.lint).toEqual(checks.unit);
	});

	it("should run the test of a changed snapshot", () => {
		expect(
			checksOf(
				"src/domain/init/__tests__/__snapshots__/plans.test.ts.snap"
			).unit
		).toEqual(["src/domain/init/__tests__/plans.test.ts"]);
	});

	it("should count a generated module as changed when what it is generated from changes", () => {
		const checks = checksOf("docs/content/docs/v2/diagnostics.mdx");

		expect(checks.unit).toEqual(["src/commands/help/help-texts.ts"]);
		expect(checks.lint).toEqual([]);
	});

	it("should leave the docs site's code to its own lint", () => {
		expect(
			checksOf("docs/components/home/copy.ts", "scripts/check.ts").lint
		).toEqual(["scripts/check.ts"]);
	});

	it("should run the cases and end-to-end tests named after a changed module", () => {
		const checks = checksOf("src/domain/syncback/mirror-planner.ts");

		expect(checks.e2eCases).toEqual(["syncback/rename"]);
		expect(checks.e2eTests).toEqual([
			"e2e/rojo-parity-syncback.test.ts",
			"e2e/syncback-round-trip.test.ts",
			"e2e/e2e.test.ts",
		]);
	});

	it("should run every case of the areas that start with a module's name, and the cases named after a command", () => {
		expect(checksOf("src/domain/init/tree-plan.ts").e2eCases).toEqual([
			"init/lift-top-folders",
			"init-output/lifted-project",
		]);
		expect(
			checksOf("src/commands/build/build-command.ts").e2eCases
		).toEqual(["commands/build-json"]);
	});

	it("should give write the areas that no module names", () => {
		expect(checksOf("src/domain/write/router.ts").e2eCases).toEqual([
			"commands/build-json",
			"commands/check-clean",
			"routing/nested-folders",
		]);
	});

	it("should run a changed case, and a changed end-to-end test", () => {
		const checks = checksOf(
			"e2e/cases/routing/nested-folders/expected.txt",
			"e2e/serve-rojo.test.ts"
		);

		expect(checks.e2eCases).toEqual(["routing/nested-folders"]);
		expect(checks.e2eTests).toEqual([
			"e2e/serve-rojo.test.ts",
			"e2e/e2e.test.ts",
		]);
	});

	it("should run every case when the case runner changes, and everything end to end when the harness does", () => {
		expect(checksOf("e2e/e2e.test.ts")).toMatchObject({
			e2eCases: LAYOUT.cases,
			e2eTests: ["e2e/e2e.test.ts"],
		});
		expect(checksOf("e2e/harness.ts")).toMatchObject({
			e2eCases: LAYOUT.cases,
			e2eTests: LAYOUT.e2eTests,
		});
	});

	it("should run nothing end to end for code no module owns, or for docs", () => {
		for (const file of ["src/platform/log/log-service.ts", "README.md"])
			expect(checksOf(file)).toMatchObject({
				e2eCases: [],
				e2eTests: [],
			});
	});

	it("should run every check when the shared setup changes", () => {
		expect(checksOf("README.md").everything).toBe(false);
		for (const file of [
			"package.json",
			"package-lock.json",
			"tsconfig.json",
			"jest.unit.config.js",
			"eslint.config.js",
			"rokit.toml",
		])
			expect(checksOf(file).everything).toBe(true);
	});
});
