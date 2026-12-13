import { ProjectTemplate } from "../project-template.js";

describe("ProjectTemplate", () => {
	it("should write the .gitignore Rojo writes for each kind, with every place file ignored", () => {
		expect(new ProjectTemplate("place", "game").gitignore.content).toBe(
			"# Place files\n/*.rbxl\n/*.rbxlx\n\n# Roblox Studio lock files\n/*.rbxlx.lock\n/*.rbxl.lock\n\nsourcemap.json\n*.project.json\n/.rogen-syncback/\n"
		);
		expect(new ProjectTemplate("model", "lib").gitignore.content).toBe(
			"# Roblox Studio lock files\n/*.rbxlx.lock\n/*.rbxl.lock\n\nsourcemap.json\n*.project.json\n/.rogen-syncback/\n"
		);
		expect(new ProjectTemplate("plugin", "tool").gitignore.content).toBe(
			"# Plugin model files\n/tool.rbxmx\n/tool.rbxm\n\nsourcemap.json\n*.project.json\n/.rogen-syncback/\n"
		);
	});

	it("should list compiler output and installed packages after the rest", () => {
		const { content } = new ProjectTemplate("model", "lib", {
			compiled: ["/out"],
			installed: ["/node_modules", "/Packages"],
		}).gitignore;

		expect(content).toBe(
			"# Roblox Studio lock files\n/*.rbxlx.lock\n/*.rbxl.lock\n\nsourcemap.json\n*.project.json\n/.rogen-syncback/\n\n# Compiler output\n/out\n\n# Installed packages\n/node_modules\n/Packages\n"
		);
	});

	it("should let the project files nobody generates through the *.project.json line", () => {
		const { content } = new ProjectTemplate("place", "game", {
			compiled: [],
			installed: [],
			handWritten: ["lobby.project.json", "src/Lib/default.project.json"],
		}).gitignore;

		expect(content).toContain(
			"*.project.json\n/.rogen-syncback/\n\n# Project files Rogen doesn't write\n!/lobby.project.json\n!/src/Lib/default.project.json\n"
		);
	});

	it("should escape what gitignore reads as a pattern in a hand-written project file", () => {
		const { content } = new ProjectTemplate("place", "game", {
			compiled: [],
			installed: [],
			handWritten: [
				"src/Lib[2]/default.project.json",
				"a*b?/x.project.json",
				"back\\slash.project.json",
				"trail /x.project.json ",
			],
		}).gitignore;

		expect(content).toContain(
			"!/src/Lib\\[2\\]/default.project.json\n!/a\\*b\\?/x.project.json\n!/back\\\\slash.project.json\n!/trail /x.project.json\\ \n"
		);
	});

	it.each([
		["", "*.project.json\n"],
		["node_modules", "node_modules\n*.project.json\n"],
		["node_modules\n", "node_modules\n*.project.json\n"],
	])(
		"should add *.project.json to a .gitignore that holds %j on a line of its own",
		(existing, content) => {
			expect(
				new ProjectTemplate("place", "game").ignoreAddition(existing)
			).toEqual([
				{ fileName: ".gitignore", content, addition: "*.project.json" },
			]);
		}
	);

	it("should end the lines it adds as the .gitignore ends its own", () => {
		expect(
			new ProjectTemplate("place", "game", {
				compiled: [],
				installed: [],
				handWritten: ["test.project.json"],
			}).ignoreAddition("node_modules\r\n*.rbxl")[0].content
		).toBe(
			"node_modules\r\n*.rbxl\r\n*.project.json\r\n\r\n# Project files Rogen doesn't write\r\n!/test.project.json\r\n"
		);
	});

	it("should add nothing to a .gitignore that already ignores the project files", () => {
		expect(
			new ProjectTemplate("place", "game").ignoreAddition(
				"node_modules\r\n *.project.json \r\n"
			)
		).toEqual([]);
	});

	it("should leave out a section with nothing in it", () => {
		const { content } = new ProjectTemplate("model", "lib", {
			compiled: [],
			installed: ["/Packages"],
		}).gitignore;

		expect(content).not.toContain("Compiler output");
		expect(content).toContain("# Installed packages\n/Packages\n");
	});

	it("should write the one script of a model or a plugin, and none for a place", () => {
		expect(new ProjectTemplate("model", "lib").script?.fileName).toBe(
			"src/init.luau"
		);
		expect(new ProjectTemplate("plugin", "tool").script?.fileName).toBe(
			"src/init.server.luau"
		);
		expect(new ProjectTemplate("place", "game").script).toBeUndefined();
	});

	it("should leave the README of a place to its sample", () => {
		expect(new ProjectTemplate("place", "game").readme).toBeUndefined();
	});

	it("should name the project in the README and build it with Rogen", () => {
		const content = new ProjectTemplate("plugin", "tool").readme?.content;

		expect(content).toContain("# tool\n");
		expect(content).toContain('rogen build -p "tool.rbxm"');
	});
});
