import path from "path";

export interface Generated {
	readonly inputs: readonly string[];
	readonly output: string;
}

export interface Layout {
	readonly modules: readonly string[];
	readonly cases: readonly string[];
	readonly e2eTests: readonly string[];
	readonly generated: readonly Generated[];
}

export interface AffectedChecks {
	readonly everything: boolean;
	readonly lint: readonly string[];
	readonly unit: readonly string[];
	readonly covered: readonly string[];
	readonly e2eTests: readonly string[];
	readonly e2eCases: readonly string[];
}

const SHARED_SETUP =
	/^(package(-lock)?\.json|tsconfig\.json|jest[\w.]*\.js|eslint\.config\.js|rokit\.toml)$/;
const LINTED = /^(?!docs\/).*\.(ts|js|mjs|cjs)$/;
const UNIT_INPUT = /^(src|scripts|bin)\/.*\.ts$/;
const SNAPSHOT = /^(.*\/)__snapshots__\/(.+\.test\.ts)\.snap$/;
const MODULE = /^src\/(?:commands|domain)\/([^/]+)\//;
const E2E_TEST = /^e2e\/[^/]+\.test\.ts$/;
const CASES = "e2e/cases/";
const MAIN_E2E = "e2e/e2e.test.ts";
const CORE_MODULE = "write";

const unique = <T>(items: readonly T[]): T[] => [...new Set(items)];

const within = (file: string, input: string): boolean =>
	file === input || file.startsWith(`${input}/`);

const isNamedFor = (name: string, module: string): boolean =>
	name === module || name.startsWith(`${module}-`);

/**
 * The checks a change needs: the files to lint, the source files whose unit
 * tests run and whose coverage must stay full, and the end-to-end tests and
 * cases of the modules it touches. A case belongs to a module when its area or
 * its name starts with the module's name, and the areas named after no module
 * belong to `write`, which every command runs.
 */
export function affectedChecks(
	changed: readonly string[],
	layout: Layout
): AffectedChecks {
	const regenerated = layout.generated
		.filter(({ inputs }) =>
			changed.some((file) => inputs.some((input) => within(file, input)))
		)
		.map(({ output }) => output);
	const unit = unique([
		...changed.filter((file) => UNIT_INPUT.test(file)),
		...changed.flatMap((file) => {
			const snapshot = SNAPSHOT.exec(file);
			return snapshot ? [`${snapshot[1]}${snapshot[2]}`] : [];
		}),
		...regenerated,
	]);
	const modules = unique(
		unit.flatMap((file) => MODULE.exec(file)?.[1] ?? [])
	);
	const harness = changed.some(
		(file) =>
			file.startsWith("e2e/") &&
			!file.startsWith(CASES) &&
			!E2E_TEST.test(file)
	);
	const allCases = harness || changed.includes(MAIN_E2E);
	const named = (area: string) =>
		layout.modules.some((module) => isNamedFor(area, module));
	const belongs = (name: string, module: string) => {
		const [area, leaf = ""] = name.split("/");
		return (
			isNamedFor(area, module) ||
			leaf.startsWith(`${module}-`) ||
			(module === CORE_MODULE && !named(area))
		);
	};
	const e2eCases = allCases
		? [...layout.cases]
		: layout.cases.filter(
				(name) =>
					changed.some((file) => within(file, `${CASES}${name}`)) ||
					modules.some((module) => belongs(name, module))
			);
	const e2eTests = harness
		? [...layout.e2eTests]
		: unique([
				...changed.filter((file) => E2E_TEST.test(file)),
				...layout.e2eTests.filter(
					(test) =>
						test !== MAIN_E2E &&
						modules.some((module) =>
							path.posix
								.basename(test, ".test.ts")
								.split("-")
								.includes(module)
						)
				),
				...(e2eCases.length > 0 ? [MAIN_E2E] : []),
			]);
	return {
		everything: changed.some((file) => SHARED_SETUP.test(file)),
		lint: changed.filter((file) => LINTED.test(file)),
		unit,
		covered: unit.filter(
			(file) => file.startsWith("src/") && !file.includes("/__tests__/")
		),
		e2eTests,
		e2eCases,
	};
}
