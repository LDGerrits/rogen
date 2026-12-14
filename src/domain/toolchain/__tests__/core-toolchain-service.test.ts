import path from "path";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { CoreToolchainService } from "../core-toolchain-service.js";
import { DetectedWorkspace } from "../toolchain.js";
import { toolchainOf } from "./toolchain-of.js";

const rbxts = (workspace: DetectedWorkspace) =>
	workspace.languageFor("roblox-ts");

describe("CoreToolchainService.detect", () => {
	const cwd = path.resolve("/mock/workspace");
	let fs: MemoryFileSystemService;
	const toolchain = () => toolchainOf(fs);

	const write = async (file: string, content = "") => {
		await fs.writeFile(path.join(cwd, file), content);
	};

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		await fs.createDirectory(cwd);
	});

	describe("test runner", () => {
		it("should name the runner a manifest depends on", async () => {
			await write(
				"wally.toml",
				'[dev-dependencies]\nJest = "jsdotlua/jest@3"\n'
			);

			expect((await toolchain().detect(cwd)).testRunner).toBe("Jest");
		});

		it("should find none without one", async () => {
			expect((await toolchain().detect(cwd)).testRunner).toBeUndefined();
		});
	});

	describe("language and darklua", () => {
		it("should be luau without darklua when nothing is found", async () => {
			const workspace = await toolchain().detect(cwd);

			expect(workspace.language.id).toBe("luau");
			expect(workspace.languages.map(({ id }) => id)).toEqual([
				"luau",
				"roblox-ts",
			]);
			expect(workspace).toMatchObject({
				darkluaConfig: undefined,
				packageDirs: new Set(),
			});
			expect(workspace.packageManager).toBeUndefined();
		});

		it.each([
			[{ scripts: { watch: "rbxtsc -w" } }, "npm run watch"],
			[{ scripts: { build: "rbxtsc" } }, "npx rbxtsc -w"],
			[undefined, "npx rbxtsc -w"],
		])(
			"should watch through package.json's watch script, else the local compiler, for %j",
			async (manifest, command) => {
				await write("tsconfig.json", "{}");
				if (manifest)
					await write("package.json", JSON.stringify(manifest));

				expect(
					rbxts(await toolchain().detect(cwd)).compiler
						?.compileCommand
				).toBe(command);
			}
		);

		it("should watch through the local compiler when package.json can't be read", async () => {
			await write("tsconfig.json", "{}");
			await fs.createDirectory(path.join(cwd, "package.json"));

			expect(
				rbxts(await toolchain().detect(cwd)).compiler?.compileCommand
			).toBe("npx rbxtsc -w");
		});

		it("should detect roblox-ts from tsconfig.json and the compiler in package.json", async () => {
			await write("tsconfig.json", "{}");
			await write(
				"package.json",
				JSON.stringify({ devDependencies: { "roblox-ts": "^3.0.0" } })
			);

			const workspace = await toolchain().detect(cwd);

			expect(workspace.language.id).toBe("roblox-ts");
			expect(workspace.darkluaConfig).toBeUndefined();
		});

		it.each([
			["devDependencies", { devDependencies: { "roblox-ts": "^3" } }],
			["dependencies", { dependencies: { "roblox-ts": "^3" } }],
			["peerDependencies", { peerDependencies: { "roblox-ts": "*" } }],
			["a build script", { scripts: { build: "rbxtsc -w" } }],
		])("should detect roblox-ts from %s", async (_, manifest) => {
			await write("tsconfig.json", "{}");
			await write("package.json", JSON.stringify(manifest));

			expect((await toolchain().detect(cwd)).language.id).toBe(
				"roblox-ts"
			);
		});

		it.each([
			["an installed compiler", "node_modules/roblox-ts/package.json"],
			["the runtime it copies into include", "include/RuntimeLib.lua"],
		])("should detect roblox-ts from %s", async (_, file) => {
			await write("tsconfig.json", "{}");
			await write(file, "{}");

			expect((await toolchain().detect(cwd)).language.id).toBe(
				"roblox-ts"
			);
		});

		it.each(["src/server/main.server.ts", "src/shared/ui/Button.tsx"])(
			"should detect roblox-ts from %s under the rootDir when the compiler is installed elsewhere",
			async (file) => {
				await write(
					"tsconfig.json",
					JSON.stringify({ compilerOptions: { rootDir: "src" } })
				);
				await write(
					"package.json",
					JSON.stringify({
						devDependencies: {
							"@rbxts/compiler-types": "^3",
							"@rbxts/types": "^1",
							typescript: "^5",
						},
					})
				);
				await write(file);

				expect((await toolchain().detect(cwd)).language.id).toBe(
					"roblox-ts"
				);
			}
		);

		it("should read a Luau package with only typings under its rootDir as luau", async () => {
			await write(
				"tsconfig.json",
				JSON.stringify({ compilerOptions: { rootDir: "lib" } })
			);
			await write(
				"package.json",
				JSON.stringify({
					devDependencies: { "@rbxts/types": "^1", typescript: "^5" },
				})
			);
			await write("lib/init.luau");
			await write("lib/index.d.ts");
			await write("lib/node_modules/dep/index.ts");
			await write("lib/deep/types.d.ts");
			await write("types.ts");
			await fs.createSymbolicLink(cwd, path.join(cwd, "lib/back"));

			expect((await toolchain().detect(cwd)).language.id).toBe("luau");
		});

		it.each([
			[
				"a release script under a rootDir of .",
				".",
				["scripts/release.ts", "src/server/Main.server.luau"],
			],
			[
				"a vite config at the root with a rootDir of .",
				".",
				["vite.config.ts", "src/shared/M.luau", "src/server/S.luau"],
			],
			[
				"a docs site with a rootDir of .",
				".",
				["docs/src/main.ts", "src/a.luau", "src/b.luau"],
			],
			[
				"one spec file among Luau code",
				"src",
				["src/__tests__/a.spec.ts", "src/a.luau", "src/b.luau"],
			],
			[
				"a typings file among Luau code",
				"src",
				["src/typings/types.ts", "src/a.luau", "src/b.luau"],
			],
		])(
			"should read %s as luau, since most of the code is Luau",
			async (_, rootDir, files) => {
				await write(
					"tsconfig.json",
					JSON.stringify({ compilerOptions: { rootDir } })
				);
				for (const file of files) await write(file);

				expect((await toolchain().detect(cwd)).language.id).toBe(
					"luau"
				);
			}
		);

		it("should read a Luau package that lists roblox-ts as a development dependency as luau, as chickynoid, charm and jecs are", async () => {
			await write(
				"tsconfig.json",
				JSON.stringify({ compilerOptions: { rootDir: "src" } })
			);
			await write(
				"package.json",
				JSON.stringify({ devDependencies: { "roblox-ts": "^3" } })
			);
			await write("node_modules/roblox-ts/package.json", "{}");
			await write("src/init.luau");
			await write("src/Server/Main.luau");
			await write("types/index.d.ts");

			expect((await toolchain().detect(cwd)).language.id).toBe("luau");
		});

		it.each([
			["an installed compiler", undefined],
			[
				"a manifest that lists the compiler",
				{ devDependencies: { "roblox-ts": "^3" } },
			],
			["a manifest that runs rbxtsc", { scripts: { build: "rbxtsc" } }],
		])(
			"should read a project with %s and a TypeScript file as roblox-ts, even with more Lua files than TypeScript",
			async (_, manifest) => {
				await write(
					"tsconfig.json",
					JSON.stringify({ compilerOptions: { rootDir: "src" } })
				);
				if (manifest)
					await write("package.json", JSON.stringify(manifest));
				else await write("node_modules/roblox-ts/package.json", "{}");
				await write("src/main.server.ts");
				await write("src/a.lua");
				await write("src/b.lua");
				await write("src/c.lua");

				expect((await toolchain().detect(cwd)).language.id).toBe(
					"roblox-ts"
				);
			}
		);

		it("should read Luau code beside the runtime of include as luau", async () => {
			await write(
				"tsconfig.json",
				JSON.stringify({ compilerOptions: { rootDir: "src" } })
			);
			await write("include/RuntimeLib.lua");
			await write("src/shared/M.luau");

			expect((await toolchain().detect(cwd)).language.id).toBe("luau");
		});

		it("should read a project with more TypeScript than Luau as roblox-ts", async () => {
			await write(
				"tsconfig.json",
				JSON.stringify({ compilerOptions: { rootDir: "src" } })
			);
			await write("src/a.ts");
			await write("src/b.tsx");
			await write("src/vendor/c.luau");

			expect((await toolchain().detect(cwd)).language.id).toBe(
				"roblox-ts"
			);
		});

		it("should leave the compiled output, the runtime and hidden folders out of the count when the rootDir is the project", async () => {
			await write(
				"tsconfig.json",
				JSON.stringify({ compilerOptions: { outDir: "build" } })
			);
			await write("src/a.ts");
			await write("build/a.luau");
			await write("build/b.luau");
			await write("include/RuntimeLib.lua");
			await write("Packages/Dep/init.luau");
			await write("roblox_packages/dep.luau");
			await write(".cache/x.luau");
			await write("node_modules/dep/y.luau");

			expect((await toolchain().detect(cwd)).language.id).toBe(
				"roblox-ts"
			);
		});

		it("should read TypeScript behind a link to a folder as roblox-ts", async () => {
			await write(
				"tsconfig.json",
				JSON.stringify({ compilerOptions: { rootDir: "src" } })
			);
			await write("real/server/main.server.ts");
			await fs.createDirectory(path.join(cwd, "src"));
			await fs.createSymbolicLink(
				path.join(cwd, "real/server"),
				path.join(cwd, "src/server")
			);

			expect((await toolchain().detect(cwd)).language.id).toBe(
				"roblox-ts"
			);
		});

		it("should stop counting in folders nested deeper than any project is", async () => {
			await write(
				"tsconfig.json",
				JSON.stringify({ compilerOptions: { rootDir: "src" } })
			);
			await write(`src/${"d/".repeat(20)}a.ts`);

			expect((await toolchain().detect(cwd)).language.id).toBe("luau");
		});

		it("should read a tsconfig.json whose rootDir is missing as luau", async () => {
			await write(
				"tsconfig.json",
				JSON.stringify({ compilerOptions: { rootDir: "src" } })
			);

			expect((await toolchain().detect(cwd)).language.id).toBe("luau");
		});

		it.each([
			["no package.json", undefined],
			["only typings in package.json", { types: "index.d.ts" }],
			[
				"types of roblox-ts in package.json",
				{ devDependencies: { "@rbxts/types": "^1" }, scripts: [] },
			],
			["a package.json that is not an object", []],
			["a package.json that can't be read", "{ nope"],
		])(
			"should read a tsconfig.json beside %s as luau, which a Luau package keeps for its typings",
			async (_, manifest) => {
				await write("tsconfig.json", "{}");
				if (manifest !== undefined)
					await write(
						"package.json",
						typeof manifest === "string"
							? manifest
							: JSON.stringify(manifest)
					);

				const workspace = await toolchain().detect(cwd);

				expect(workspace.language.id).toBe("luau");
				expect(rbxts(workspace).present).toBe(false);
			}
		);

		it.each([".darklua.json", ".darklua.json5"])(
			"should detect darklua from %s, and name the file",
			async (file) => {
				await write(file);

				const workspace = await toolchain().detect(cwd);

				expect(workspace.language.id).toBe("luau");
				expect(workspace.darkluaConfig).toBe(file);
			}
		);

		it("should name .darklua.json when both configs exist, as Darklua reads it first", async () => {
			await write(".darklua.json5");
			await write(".darklua.json");

			const workspace = await toolchain().detect(cwd);

			expect(workspace.darkluaConfig).toBe(".darklua.json");
		});

		it("should report roblox-ts and darklua together", async () => {
			await write("tsconfig.json", "{}");
			await write(
				"package.json",
				JSON.stringify({ devDependencies: { "roblox-ts": "^3.0.0" } })
			);
			await write(".darklua.json");

			const workspace = await toolchain().detect(cwd);

			expect(workspace.language.id).toBe("roblox-ts");
			expect(workspace.darkluaConfig).toBe(".darklua.json");
		});
	});

	describe("outDir", () => {
		it("should read compilerOptions.outDir from tsconfig.json", async () => {
			await write(
				"tsconfig.json",
				JSON.stringify({ compilerOptions: { outDir: "build" } })
			);

			const workspace = await toolchain().detect(cwd);

			expect(rbxts(workspace).compiler?.outDir).toBe("build");
		});

		it("should read a tsconfig.json that has comments and trailing commas", async () => {
			await write(
				"tsconfig.json",
				`{
					"compilerOptions": { "outDir": "lib", },
				}`
			);

			const workspace = await toolchain().detect(cwd);

			expect(rbxts(workspace).compiler?.outDir).toBe("lib");
		});

		it.each([
			["has no outDir", "{}"],
			["has no compilerOptions", '{"include": ["src"]}'],
			["has a non-string outDir", '{"compilerOptions":{"outDir":1}}'],
			["has an empty outDir", '{"compilerOptions":{"outDir":""}}'],
			["is not valid JSON", "{ nope"],
		])("should fall back to out when tsconfig.json %s", async (_, text) => {
			await write("tsconfig.json", text);

			const workspace = await toolchain().detect(cwd);

			expect(rbxts(workspace).compiler?.outDir).toBe("out");
		});
	});

	describe("extends", () => {
		const extending = (extendsPath: string | string[]) =>
			write("tsconfig.json", JSON.stringify({ extends: extendsPath }));

		it("should read the outDir of a base config", async () => {
			await write(
				"tsconfig.base.json",
				JSON.stringify({ compilerOptions: { outDir: "build" } })
			);
			await extending("./tsconfig.base");

			expect(rbxts(await toolchain().detect(cwd)).compiler?.outDir).toBe(
				"build"
			);
		});

		it("should let the config override the base, and keep the rest of it", async () => {
			await write(
				"tsconfig.base.json",
				JSON.stringify({
					compilerOptions: { outDir: "build", rootDir: "game" },
					include: ["game"],
				})
			);
			await write(
				"tsconfig.json",
				JSON.stringify({
					extends: "./tsconfig.base.json",
					compilerOptions: { outDir: "lib" },
				})
			);

			const language = rbxts(await toolchain().detect(cwd));

			expect(language.compiler?.outDir).toBe("lib");
			expect(language.configuredSourcePath()).toBe("game");
		});

		it("should read a base in another folder, with its paths made relative to here", async () => {
			await write(
				"configs/tsconfig.base.json",
				JSON.stringify({ compilerOptions: { outDir: "../build" } })
			);
			await extending("./configs/tsconfig.base.json");

			expect(rbxts(await toolchain().detect(cwd)).compiler?.outDir).toBe(
				"build"
			);
		});

		it("should follow a chain of bases and a package under node_modules, reading paths from the file that sets them", async () => {
			await write(
				"node_modules/@acme/tsconfig/tsconfig.json",
				JSON.stringify({ compilerOptions: { outDir: "dist" } })
			);
			await write(
				"tsconfig.base.json",
				JSON.stringify({ extends: "@acme/tsconfig" })
			);
			await extending("./tsconfig.base.json");

			expect(rbxts(await toolchain().detect(cwd)).compiler?.outDir).toBe(
				"node_modules/@acme/tsconfig/dist"
			);
		});

		it("should read a list of bases, the last of them having the last word", async () => {
			await write(
				"tsconfig.a.json",
				JSON.stringify({
					compilerOptions: { outDir: "from-a", rootDir: "game" },
				})
			);
			await write(
				"tsconfig.b.json",
				JSON.stringify({ compilerOptions: { outDir: "from-b" } })
			);
			await extending(["./tsconfig.a.json", "./tsconfig.b.json"]);

			const language = rbxts(await toolchain().detect(cwd));

			expect(language.compiler?.outDir).toBe("from-b");
			expect(language.configuredSourcePath()).toBe("game");
		});

		it("should find a package in a node_modules above the folder", async () => {
			await write(
				"../node_modules/@acme/tsconfig/tsconfig.json",
				JSON.stringify({ compilerOptions: { rootDir: "shared" } })
			);
			await extending("@acme/tsconfig");

			expect(
				rbxts(await toolchain().detect(cwd)).configuredSourcePath()
			).toBe("../node_modules/@acme/tsconfig/shared");
		});

		it.each([
			["a folder", undefined],
			["not an object", "5"],
		])(
			"should compile to out when tsconfig.json is %s",
			async (_, text) => {
				if (text === undefined)
					await fs.createDirectory(path.join(cwd, "tsconfig.json"));
				else await write("tsconfig.json", text);

				expect(
					rbxts(await toolchain().detect(cwd)).compiler?.outDir
				).toBe("out");
			}
		);

		it("should stop at a loop or a base that is missing", async () => {
			await write(
				"tsconfig.json",
				JSON.stringify({ extends: "./tsconfig.json" })
			);

			expect(rbxts(await toolchain().detect(cwd)).compiler?.outDir).toBe(
				"out"
			);

			await extending("./nowhere.json");

			expect(rbxts(await toolchain().detect(cwd)).compiler?.outDir).toBe(
				"out"
			);
		});
	});

	describe("source path", () => {
		it("should read compilerOptions.rootDir from tsconfig.json", async () => {
			await write(
				"tsconfig.json",
				JSON.stringify({ compilerOptions: { rootDir: "game" } })
			);

			expect(
				rbxts(await toolchain().detect(cwd)).configuredSourcePath()
			).toBe("game");
		});

		it("should not report a source path when tsconfig.json has no rootDir", async () => {
			await write("tsconfig.json", "{}");

			expect(
				rbxts(await toolchain().detect(cwd)).configuredSourcePath()
			).toBeUndefined();
		});
	});

	describe("packages", () => {
		const mkdir = (dir: string) => fs.createDirectory(path.join(cwd, dir));

		it.each([
			["wally.toml", "wally"],
			["pesde.toml", "pesde"],
		])(
			"should detect the package manager from %s",
			async (file, manager) => {
				await write(file);

				const workspace = await toolchain().detect(cwd);

				expect(workspace.packageManager?.id).toBe(manager);
			}
		);

		it("should prefer pesde when both manifests are present", async () => {
			await write("wally.toml");
			await write("pesde.toml");

			const workspace = await toolchain().detect(cwd);

			expect(workspace.packageManager?.id).toBe("pesde");
		});

		it("should report whether node_modules exists", async () => {
			expect((await toolchain().detect(cwd)).nodeModules).toBe(false);

			await mkdir("node_modules");

			expect((await toolchain().detect(cwd)).nodeModules).toBe(true);
		});

		it("should report the package directories that exist", async () => {
			await mkdir("Packages");
			await mkdir("roblox_server_packages");
			await mkdir("DevPackages");

			const workspace = await toolchain().detect(cwd);

			expect(workspace.packageManager).toBeUndefined();
			expect(workspace.packageDirs).toEqual(
				new Set(["Packages", "DevPackages", "roblox_server_packages"])
			);
		});

		it("should report the rbxts scopes installed in node_modules", async () => {
			await write("node_modules/@rbxts/types/package.json");
			await write("node_modules/@flamework/core/package.json");
			await write("node_modules/@other/thing/package.json");

			const workspace = await toolchain().detect(cwd);

			expect(
				rbxts(workspace)
					.mounts()
					.map(({ path }) => path)
			).toEqual([
				"include",
				"node_modules/@rbxts",
				"node_modules/@flamework",
			]);
		});

		it("should mount include and @rbxts even before they are installed", async () => {
			const workspace = await toolchain().detect(cwd);

			expect(
				rbxts(workspace)
					.mounts()
					.map(({ path }) => path)
			).toEqual(["include", "node_modules/@rbxts"]);
		});
	});
});

describe("CoreToolchainService", () => {
	const toolchain = toolchainOf(new MemoryFileSystemService());

	describe("syncTools", () => {
		it("should list Darklua and roblox-ts", () => {
			expect(toolchain.syncTools.map(({ id }) => id)).toEqual([
				"darklua",
				"roblox-ts",
			]);
		});
	});
});

describe("CoreToolchainService.readManifests", () => {
	let fs: MemoryFileSystemService;
	let toolchain: CoreToolchainService;
	const files = async (directory: string) =>
		(await toolchain.readManifests(directory)).map(({ file }) => file);

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		await fs.createDirectory("/repo/game");
		toolchain = toolchainOf(fs);
	});

	it("should list the files of the folder and every folder above, the nearest first", async () => {
		await fs.writeFile("/repo/rokit.toml", "[tools]\n");
		await fs.writeFile("/repo/game/aftman.toml", "[tools]\n");
		await fs.writeFile("/repo/game/rokit.toml", "[tools]\n");

		expect(await files("/repo/game")).toEqual([
			"/repo/game/rokit.toml",
			"/repo/game/aftman.toml",
			"/repo/rokit.toml",
		]);
	});

	it("should list none when no folder has one", async () => {
		expect(await files("/repo/game")).toEqual([]);
	});

	it("should skip a file that cannot be read", async () => {
		await fs.createDirectory("/repo/game/rokit.toml");
		await fs.writeFile("/repo/foreman.toml", "[tools]\n");

		expect(await files("/repo/game")).toEqual(["/repo/foreman.toml"]);
	});
});
