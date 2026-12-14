import { Luau } from "../../toolchain/luau.js";
import { workspaceOf } from "../../toolchain/__tests__/workspaces.js";
import { GreeterSample } from "../greeter-sample.js";

describe("GreeterSample", () => {
	const sample = new GreeterSample(new Luau(), "lobby");
	const fileNamed = (files: { fileName: string }[], name: string) =>
		files.find(({ fileName }) => fileName === name) as {
			fileName: string;
			content: string;
		};

	it("should put the feature in the folders its routes are named after", () => {
		expect(
			sample.featureFiles("src").map(({ fileName }) => fileName)
		).toEqual([
			"src/Greeter/shared/Greeting.luau",
			"src/Greeter/server/Greeter.server.luau",
			"src/Greeter/client/Greeter.client.luau",
		]);
	});

	it("should have both scripts require the module at the path rogen where prints", () => {
		const files = sample.featureFiles("src");

		for (const name of [
			"src/Greeter/server/Greeter.server.luau",
			"src/Greeter/client/Greeter.client.luau",
		])
			expect(fileNamed(files, name).content).toContain(
				'local ReplicatedStorage = game:GetService("ReplicatedStorage")\n\nlocal Greeting = require(ReplicatedStorage.Shared.Greeter.Greeting)'
			);
	});

	it("should greet from each side", () => {
		const files = sample.featureFiles("src");

		expect(
			fileNamed(files, "src/Greeter/server/Greeter.server.luau").content
		).toContain('print(Greeting("server"))');
		expect(
			fileNamed(files, "src/Greeter/client/Greeter.client.luau").content
		).toContain('print(Greeting("client"))');
	});

	it("should put the script of a place in its own feature", () => {
		const files = sample.place("src/lobby");

		expect(files.map(({ fileName }) => fileName)).toEqual([
			"src/lobby/Welcome/server/Welcome.server.luau",
		]);
		expect(files[0].content).toContain('print(Greeting("lobby"))');
	});

	it("should describe one place in the README, with the commands to build and serve it", () => {
		const { content } = sample.readme("src", "rogen serve");

		expect(content).toContain("# lobby\n");
		expect(content).toContain(
			"rogen where src/Greeter/shared/Greeting.luau"
		);
		expect(content).toContain('rogen build -o "lobby.rbxlx"');
		expect(content).toContain("rogen serve");
	});

	it("should describe a multi-place game in the README, with the editor and how to add one", () => {
		const { content } = sample.readme(
			"src/common",
			"rogen serve lobby",
			"lobby"
		);

		expect(content).toContain(
			"rogen where src/common/Greeter/shared/Greeting.luau"
		);
		expect(content).toContain("`lobby.rogen.json`");
		expect(content).toContain("`src/lobby`");
		expect(content).toContain('rogen build lobby -o "lobby.rbxlx"');
		expect(content).toContain("```bash\nrogen serve lobby\n```");
		expect(content).toContain("rogen sourcemap lobby --watch");
		expect(content).toContain("luau-lsp analyze");
		expect(content).toContain("rogen serve match --port");
		expect(content).toContain(
			"Copy `lobby.rogen.json` to `match.rogen.json`"
		);
		expect(content).not.toContain("place/");
	});

	it("should print the command that serves the project", () => {
		const { content } = sample.readme("src", "rogen serve dist");

		expect(content).toContain("```bash\nrogen serve dist\n```");
	});

	describe("for roblox-ts", () => {
		const typescript = new GreeterSample(
			workspaceOf().languageFor("roblox-ts"),
			"lobby"
		);

		it("should write TypeScript in the folders its routes are named after", () => {
			expect(
				typescript.featureFiles("src").map(({ fileName }) => fileName)
			).toEqual([
				"src/greeter/shared/greeting.ts",
				"src/greeter/server/greeter.server.ts",
				"src/greeter/client/greeter.client.ts",
			]);
		});

		it("should have both scripts import the module by relative path", () => {
			for (const { content } of typescript.featureFiles("src").slice(1))
				expect(content).toContain(
					'import { greeting } from "../shared/greeting";'
				);
		});

		it("should say how to add a place with its map, and to watch it from a terminal of its own", () => {
			const { content } = typescript.readme(
				"src/common",
				"rogen serve lobby",
				"lobby"
			);

			expect(content).toContain(
				"Copy `lobby.rogen.json` to `match.rogen.json` and `tsconfig.lobby.json` to `tsconfig.match.json`"
			);
			expect(content).toContain(
				"```bash\nnpx rbxtsc -w -p tsconfig.match.json\n```"
			);
		});

		it("should export the greeting", () => {
			expect(typescript.featureFiles("src")[0].content).toBe(
				"export function greeting(who: string): string {\n\treturn `Hello, ${who}!`;\n}\n"
			);
		});

		it("should say to compile before building or serving", () => {
			const { content } = typescript.readme("src", "rogen serve");

			expect(content).toContain("npm run watch");
			expect(content.indexOf("npm run watch")).toBeLessThan(
				content.indexOf("rogen build")
			);
		});

		it("should print no Luau", () => {
			expect(typescript.place("src/lobby")[0].content).not.toContain(
				"local "
			);
		});
	});

	describe("templates", () => {
		const languages = [new Luau(), workspaceOf().languageFor("roblox-ts")];

		it.each(languages)(
			"should find the first place's code of $id where its template has it",
			(language) => {
				expect(
					new GreeterSample(language, "lobby").place("src/lobby")
				).not.toEqual([]);
			}
		);

		it.each(languages)(
			"should name the feature's folders after the routes of $id",
			(language) => {
				const folders = new GreeterSample(language, "lobby")
					.featureFiles("src")
					.map(({ fileName }) => fileName.split("/")[2]);

				expect(folders.sort()).toEqual(
					["shared", "server", "client"]
						.map((route) => language.routeKey(route))
						.sort()
				);
			}
		);

		it.each(languages)(
			"should write every file of $id with its extension",
			(language) => {
				const sample = new GreeterSample(language, "lobby");
				const scripts = [
					...sample.featureFiles("src"),
					...sample.place("src/lobby"),
				];

				expect(scripts).toHaveLength(4);
				for (const { fileName } of scripts)
					expect(fileName).toMatch(
						new RegExp(`\\.${language.extension}$`)
					);
			}
		);

		it.each(languages)(
			"should fill every placeholder of $id",
			(language) => {
				const sample = new GreeterSample(language, "lobby");
				const files = [
					...sample.featureFiles("lib"),
					...sample.place("src/lobby"),
					sample.readme("lib", "rogen serve"),
					sample.readme("src/common", "rogen serve lobby", "lobby"),
				];

				for (const { content } of files)
					expect(content).not.toContain("{{");
			}
		);

		it("should leave a Luau interpolation alone", () => {
			expect(sample.featureFiles("src")[0].content).toContain(
				"`Hello, {who}!`"
			);
		});
	});
});
