import path from "path";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { toolchainOf } from "./toolchain-of.js";

describe("CoreToolchainService.compilerScope", () => {
	const cwd = path.resolve("/mock/workspace");
	const abs = (file: string) => path.join(cwd, file);
	let fs: MemoryFileSystemService;

	const write = async (file: string, content: unknown) => {
		await fs.writeFile(abs(file), JSON.stringify(content));
	};
	const scopeOf = (folder: string | undefined) =>
		toolchainOf(fs).compilerScope({
			folder: folder === undefined ? undefined : abs(folder),
			projectDir: cwd,
		});

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		await fs.createDirectory(cwd);
		await write("tsconfig.json", {
			compilerOptions: { rootDir: "projects", outDir: "out" },
		});
	});

	describe("a place's tsconfig", () => {
		beforeEach(async () => {
			await write("tsconfig.lobby.json", {
				extends: "./tsconfig.json",
				compilerOptions: { rootDir: "projects", outDir: "out/lobby" },
				include: ["projects/common/src", "projects/lobby/src"],
				exclude: [
					"projects/common/src/**/*.spec.ts",
					"projects/common/src/**/*.spec.tsx",
				],
			});
		});

		it("should leave out the files its exclude names", async () => {
			const scope = await scopeOf("out/lobby");

			expect(
				scope.compiles(abs("projects/common/src/server/a.spec.ts"))
			).toBe(false);
			expect(
				scope.compiles(abs("projects/common/src/ui/deep/b.spec.tsx"))
			).toBe(false);
			expect(scope.compiles(abs("projects/common/src/server/a.ts"))).toBe(
				true
			);
		});

		it("should leave out the files no include names", async () => {
			const scope = await scopeOf("out/lobby");

			expect(scope.compiles(abs("projects/match/src/c.ts"))).toBe(false);
			expect(scope.compiles(abs("projects/lobby/src/deep/c.tsx"))).toBe(
				true
			);
		});

		it("should say which tsconfig files it read", async () => {
			const scope = await scopeOf("out/lobby");

			expect(scope.files).toEqual(
				expect.arrayContaining([
					abs("tsconfig.lobby.json"),
					abs("tsconfig.json"),
				])
			);
		});

		it("should find the tsconfig in a folder above the place's config", async () => {
			const scope = await toolchainOf(fs).compilerScope({
				folder: abs("out/lobby"),
				projectDir: abs("projects/lobby"),
			});

			expect(
				scope.compiles(abs("projects/common/src/server/a.spec.ts"))
			).toBe(false);
		});

		it("should let a place without its own tsconfig compile everything", async () => {
			const scope = await scopeOf("out/match");

			expect(scope.compiles(abs("projects/match/src/c.spec.ts"))).toBe(
				true
			);
		});
	});

	it("should read include and exclude from the base, relative to it", async () => {
		await fs.writeFile(
			abs("config/base.json"),
			JSON.stringify({ exclude: ["../src/**/*.spec.ts"] })
		);
		await write("tsconfig.game.json", {
			extends: "./config/base.json",
			compilerOptions: { outDir: "out/game" },
		});

		const scope = await scopeOf("out/game");

		expect(scope.compiles(abs("src/a.spec.ts"))).toBe(false);
		expect(scope.compiles(abs("src/a.ts"))).toBe(true);
	});

	it("should read an outDir from the base that names it", async () => {
		await fs.writeFile(
			abs("config/base.json"),
			JSON.stringify({ compilerOptions: { outDir: "../build" } })
		);
		await write("tsconfig.game.json", {
			extends: "./config/base.json",
			include: ["src"],
		});

		const scope = await scopeOf("build");

		expect(scope.compiles(abs("other/a.ts"))).toBe(false);
	});

	it("should treat a name without a wildcard as a folder and all below it", async () => {
		await write("tsconfig.json", {
			compilerOptions: { outDir: "out" },
			exclude: ["src/tests"],
		});

		const scope = await scopeOf("out");

		expect(scope.compiles(abs("src/tests/deep/a.ts"))).toBe(false);
		expect(scope.compiles(abs("src/testsuite/a.ts"))).toBe(true);
	});

	it("should compile everything when tsconfig files in two folders write the compiled path", async () => {
		await write("tsconfig.lobby.json", {
			compilerOptions: { outDir: "out/lobby" },
			include: ["projects"],
		});
		await write("projects/lobby/tsconfig.json", {
			compilerOptions: { outDir: "../../out/lobby" },
			include: ["src"],
		});

		const scope = await toolchainOf(fs).compilerScope({
			folder: abs("out/lobby"),
			projectDir: abs("projects/lobby"),
		});

		expect(scope.compiles(abs("projects/common/src/a.ts"))).toBe(true);
	});

	it("should say it read every tsconfig it looked at", async () => {
		await write("tsconfig.match.json", {
			compilerOptions: { outDir: "out/match" },
		});

		const scope = await scopeOf("out/lobby");

		expect(scope.files).toEqual(
			expect.arrayContaining([
				abs("tsconfig.json"),
				abs("tsconfig.match.json"),
			])
		);
	});

	it("should say it read a tsconfig that doesn't parse, so that fixing it is noticed", async () => {
		await fs.writeFile(abs("tsconfig.broken.json"), "{ not json");

		const scope = await scopeOf("out");

		expect(scope.files).toContain(abs("tsconfig.broken.json"));
	});

	it("should not take a tsconfig that names no outDir as the one that compiles", async () => {
		await write("tsconfig.json", {
			files: [],
			references: [{ path: "./tsconfig.game.json" }],
		});

		const scope = await scopeOf("out");

		expect(scope.compiles(abs("src/a.ts"))).toBe(true);
	});

	it("should read ${configDir} as the folder of the tsconfig that compiles", async () => {
		await fs.writeFile(
			abs("config/base.json"),
			JSON.stringify({ exclude: ["${configDir}/src/**/*.spec.ts"] })
		);
		await write("tsconfig.json", {
			extends: "./config/base.json",
			compilerOptions: { outDir: "out" },
		});

		const scope = await scopeOf("out");

		expect(scope.compiles(abs("src/a.spec.ts"))).toBe(false);
		expect(scope.compiles(abs("src/a.ts"))).toBe(true);
	});

	it("should read a trailing ** as everything below the folder", async () => {
		await write("tsconfig.json", {
			compilerOptions: { outDir: "out" },
			exclude: ["src/generated/**"],
		});

		const scope = await scopeOf("out");

		expect(scope.compiles(abs("src/generated/deep/a.ts"))).toBe(false);
		expect(scope.compiles(abs("src/a.ts"))).toBe(true);
	});

	it("should match * and ? within one folder only", async () => {
		await write("tsconfig.json", {
			compilerOptions: { outDir: "out" },
			include: ["src/*.ts", "lib/?.ts"],
		});

		const scope = await scopeOf("out");

		expect(scope.compiles(abs("src/a.ts"))).toBe(true);
		expect(scope.compiles(abs("src/deep/a.ts"))).toBe(false);
		expect(scope.compiles(abs("lib/a.ts"))).toBe(true);
		expect(scope.compiles(abs("lib/ab.ts"))).toBe(false);
	});

	it("should compile the files it lists even where exclude names them", async () => {
		await write("tsconfig.json", {
			compilerOptions: { outDir: "out" },
			files: ["src/a.spec.ts"],
			exclude: ["src"],
		});

		const scope = await scopeOf("out");

		expect(scope.compiles(abs("src/a.spec.ts"))).toBe(true);
		expect(scope.compiles(abs("src/b.ts"))).toBe(false);
	});

	it("should compile only the files listed when it lists files and no include", async () => {
		await write("tsconfig.json", {
			compilerOptions: { outDir: "out" },
			files: ["src/a.ts"],
		});

		const scope = await scopeOf("out");

		expect(scope.compiles(abs("src/a.ts"))).toBe(true);
		expect(scope.compiles(abs("src/b.ts"))).toBe(false);
	});

	it("should compile everything when two tsconfig files write the compiled path", async () => {
		await write("tsconfig.json", {
			compilerOptions: { outDir: "out" },
			include: ["src"],
		});
		await write("tsconfig.other.json", {
			compilerOptions: { outDir: "out" },
			include: ["lib"],
		});

		const scope = await scopeOf("out");

		expect(scope.compiles(abs("elsewhere/a.ts"))).toBe(true);
	});

	it("should only decide for the files the compiler compiles", async () => {
		await write("tsconfig.json", {
			compilerOptions: { outDir: "out" },
			include: ["src"],
		});

		const scope = await scopeOf("out");

		expect(scope.compiles(abs("elsewhere/a.luau"))).toBe(true);
		expect(scope.compiles(abs("elsewhere/a.json"))).toBe(true);
	});

	it("should compile everything without a compiled path or a readable tsconfig", async () => {
		await fs.writeFile(abs("tsconfig.json"), "{ not json");

		expect((await scopeOf(undefined)).compiles(abs("src/a.spec.ts"))).toBe(
			true
		);
		expect((await scopeOf("out")).compiles(abs("src/a.spec.ts"))).toBe(
			true
		);
	});
});
