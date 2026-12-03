import path from "path";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { toolchainOf } from "../../toolchain/__tests__/toolchain-of.js";
import { codeFinderOf } from "./init-of.js";

describe("CodeFinder.layoutOf", () => {
	const cwd = path.resolve("/mock/workspace");
	let fs: MemoryFileSystemService;

	const write = async (file: string, content = "") => {
		await fs.writeFile(path.join(cwd, file), content);
	};

	const layout = async () =>
		codeFinderOf(fs).layoutOf(cwd, await toolchainOf(fs).detect(cwd));

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		await fs.createDirectory(cwd);
	});

	describe("code folders", () => {
		it("should list top-level folders holding code, sorted", async () => {
			await write("src/a/b/Deep.luau");
			await write("lib/Game.server.lua");
			await write("shared/Util.ts");
			await write("web/App.tsx");

			const found = await layout();

			expect(found.codeFolders).toEqual(["lib", "shared", "src", "web"]);
		});

		it("should skip folders without code, dot-folders and node_modules", async () => {
			await write("docs/readme.md");
			await write(".git/hooks/pre-commit.lua");
			await write("node_modules/pkg/index.ts");
			await write("src/nested/node_modules/x/y.lua");
			await write("src/Real.luau");

			const found = await layout();

			expect(found.codeFolders).toEqual(["src"]);
		});

		it("should skip package folders, include and the outDir", async () => {
			await write(
				"tsconfig.json",
				'{"compilerOptions":{"outDir":"lib"}}'
			);
			await write("Packages/Roact.luau");
			await write("include/RuntimeLib.lua");
			await write("lib/main.luau");
			await write("src/main.ts");

			const found = await layout();

			expect(found.codeFolders).toEqual(["src"]);
		});

		it("should leave out a src without code", async () => {
			await fs.createDirectory(path.join(cwd, "src"));

			expect((await layout()).codeFolders).toEqual([]);
		});
	});

	describe("Rojo's template layout", () => {
		it("should list the folders of the template that hold Luau", async () => {
			await write("src/server/init.server.luau");
			await write("src/shared/Hello.luau");

			expect((await layout()).templateFolders).toEqual([
				"src/shared",
				"src/server",
			]);
		});

		it("should list none where the code is roblox-ts, which compiles to its own layout", async () => {
			await write("src/server/main.server.ts");

			expect((await layout()).templateFolders).toEqual([]);
		});
	});

	describe("scripts at the root", () => {
		it("should list the scripts Rojo reads at the top of the folder", async () => {
			await write("Main.server.luau");
			await write("Util.lua");
			await write("vite.config.ts");
			await write("README.md");

			expect((await layout()).rootScripts).toEqual([
				"Main.server.luau",
				"Util.lua",
			]);
		});
	});

	describe("a folder that can't be read", () => {
		it("should have no code folders when the working directory is missing", async () => {
			const found = await codeFinderOf(fs).layoutOf(
				path.resolve("/nowhere"),
				await toolchainOf(fs).detect(cwd)
			);

			expect(found.codeFolders).toEqual([]);
		});

		it("should hold no code when it is missing", async () => {
			expect(
				await codeFinderOf(fs).holdsCode(path.join(cwd, "gone"))
			).toBe(false);
		});
	});
});

describe("CodeFinder.keySpellings", () => {
	const cwd = path.resolve("/mock/workspace");
	let fs: MemoryFileSystemService;

	const write = async (file: string) => {
		await fs.writeFile(path.join(cwd, file), "");
	};

	const spellings = () =>
		codeFinderOf(fs).keySpellings(
			cwd,
			["src"],
			["server", "client", "shared"]
		);

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		await fs.createDirectory(cwd);
	});

	it("should take each key as most folders, marker files and @ names in the code spell it", async () => {
		await write("src/Shop/server/A.luau");
		await write("src/Bag/server/B.luau");
		await write("src/Hud/Server/C.luau");
		await write("src/Inventory/@client");
		await write("src/Inventory/Save@Shared.luau");

		expect(Object.fromEntries(await spellings())).toEqual({
			server: "server",
			client: "client",
			shared: "Shared",
		});
	});

	it("should read a key through a hoisting ^ and an invisible folder's parentheses", async () => {
		await write("src/Shop/^Server/A.luau");
		await write("src/Bag/(^Server)/B.luau");
		await write("src/Hud/(Ui@Client)/C.luau");
		await write("src/Hud/^Save@Shared.luau");

		expect(Object.fromEntries(await spellings())).toEqual({
			server: "Server",
			client: "Client",
			shared: "Shared",
		});
	});

	it("should break a tie with the spelling it was given", async () => {
		await write("src/Shop/server/A.luau");
		await write("src/Bag/Server/B.luau");

		expect(
			await codeFinderOf(fs).keySpellings(cwd, ["src"], ["Server"])
		).toEqual(new Map([["server", "Server"]]));
	});

	it("should leave the folders it is told to skip out, with what they hold", async () => {
		await write("src/server/A.luau");
		await write("src/Shop/client/B.luau");
		await write("src/Hud/Shared/C.luau");

		expect(
			await codeFinderOf(fs).keySpellings(
				cwd,
				["src"],
				["server", "client", "shared"],
				["src/server", "src/Shop"]
			)
		).toEqual(new Map([["shared", "Shared"]]));
	});

	it("should name no spelling for a key the code doesn't spell", async () => {
		await write("src/Shop/Main.luau");
		await write("src/Servers/A.luau");

		expect(await spellings()).toEqual(new Map());
	});
});

describe("CodeFinder.scriptSuffixKeys", () => {
	const cwd = path.resolve("/mock/workspace");
	let fs: MemoryFileSystemService;

	const write = async (file: string) => {
		await fs.writeFile(path.join(cwd, file), "");
	};

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		await fs.createDirectory(cwd);
	});

	it("should name the script suffixes that Luau scripts in the code carry", async () => {
		await write("src/Boot.server.luau");
		await write("src/Hud/Ui.client.lua");
		await write("src/Hud/Util.luau");
		await write("src/Hud/node_modules/Skip.server.luau");
		await write("src/Hud/data.server.json");

		expect(
			await codeFinderOf(fs).scriptSuffixKeys(cwd, ["src"], [], [], [])
		).toEqual(new Set(["server", "client"]));
	});

	it("should leave out the folders it is told to skip", async () => {
		await write("src/Pkg/Boot.server.luau");
		await write("src/Hud/Util.luau");

		expect(
			await codeFinderOf(fs).scriptSuffixKeys(
				cwd,
				["src"],
				[],
				["src/Pkg"],
				[]
			)
		).toEqual(new Set());
	});

	it("should leave out what globIgnorePaths ignores", async () => {
		await write("src/Combat/Damage.server.luau");
		await write("src/Hud/Ui.client.luau");

		expect(
			await codeFinderOf(fs).scriptSuffixKeys(
				cwd,
				["src"],
				[],
				[],
				["src/Combat"]
			)
		).toEqual(new Set(["client"]));
	});

	it("should leave out the folders a route governs", async () => {
		await write("src/server/Boot.server.luau");
		await write("src/Hud/Ui.client.luau");

		expect(
			await codeFinderOf(fs).scriptSuffixKeys(
				cwd,
				["src"],
				["server"],
				[],
				[]
			)
		).toEqual(new Set(["client"]));
	});
});

describe("CodeFinder.syntaxPaths", () => {
	const cwd = path.resolve("/mock/workspace");
	let fs: MemoryFileSystemService;

	const write = async (file: string) => {
		await fs.writeFile(path.join(cwd, file), "");
	};

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		await fs.createDirectory(cwd);
	});

	it("should leave out what globIgnorePaths ignores", async () => {
		await write("src/Old/^Up/A.luau");
		await write("src/New/^Down/B.luau");

		expect(
			await codeFinderOf(fs).syntaxPaths(cwd, ["src"], ["src/Old"])
		).toEqual(["src/New/^Down"]);
	});

	it("should list the folders and instance files whose names Rogen reads as syntax, without what is inside them", async () => {
		await write("src/shared/^Up/A.luau");
		await write("src/shared/(Hidden)/B.luau");
		await write("src/shared/Deep/Net.client/C.luau");
		await write("src/shared/Deep/Save@server.luau");
		await write("src/shared/^Hoist.luau");
		await write("src/shared/Plain/D.luau");
		await write("src/shared/node_modules/^Skip/E.luau");
		await write("src/shared/icon@2x.png");
		await write("src/shared/Meta@x.meta.json");

		expect(await codeFinderOf(fs).syntaxPaths(cwd, ["src"], [])).toEqual([
			"src/shared/(Hidden)",
			"src/shared/Deep/Net.client",
			"src/shared/Deep/Save@server.luau",
			"src/shared/^Hoist.luau",
			"src/shared/^Up",
		]);
	});
});

describe("CodeFinder.holdsNoInstances", () => {
	const cwd = path.resolve("/mock/workspace");
	let fs: MemoryFileSystemService;

	const write = async (file: string) => {
		await fs.writeFile(path.join(cwd, file), "");
	};

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		await fs.createDirectory(cwd);
	});

	it.each([
		["a folder with only notes in it", ["a/README.md", "a/.gitkeep"], true],
		["an empty folder", [], true],
		["a folder with a script", ["a/M.luau"], false],
		["a folder with a data file", ["a/Config.json"], false],
		["a folder with a meta file", ["a/init.meta.json"], false],
		["a folder with a folder in it", ["a/sub/README.md"], false],
	])(
		"should say for %s that it holds no instances: %s",
		async (_, files, bare) => {
			await fs.createDirectory(path.join(cwd, "a"));
			for (const file of files) await write(file);

			expect(
				await codeFinderOf(fs).holdsNoInstances(path.join(cwd, "a"))
			).toBe(bare);
		}
	);

	it("should not take a folder that is missing for an empty one", async () => {
		expect(
			await codeFinderOf(fs).holdsNoInstances(path.join(cwd, "gone"))
		).toBe(false);
	});
});
