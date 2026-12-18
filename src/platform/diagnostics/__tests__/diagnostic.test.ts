import { DOCS_URL } from "../../product/product-service.js";
import path from "path";
import {
	Diagnostic,
	DiagnosticSeverity,
	errorDiagnostic,
	isAbout,
	reaches,
	renderDiagnostic,
	replaceFixes,
	warningDiagnostic,
} from "../diagnostic.js";
import { diagnosticToJson } from "../diagnostic-json.js";

describe("platform/diagnostics/diagnostic", () => {
	describe("renderDiagnostic", () => {
		it("should render resource, position, severity and message", () => {
			const diagnostic: Diagnostic = {
				severity: DiagnosticSeverity.Error,
				code: "test.example",
				message: 'unknown field "outDir".',
				resource: "lobby.rogen.json",
				position: { line: 7, column: 3 },
			};

			expect(renderDiagnostic(diagnostic)).toBe(
				'lobby.rogen.json:7:3 - error: unknown field "outDir". (test.example)'
			);
		});

		it("should leave the position out when there is none", () => {
			const diagnostic: Diagnostic = {
				severity: DiagnosticSeverity.Warning,
				code: "test.example",
				message: "it contributes nothing.",
				resource: "/repo/src",
			};

			expect(renderDiagnostic(diagnostic)).toEqual(
				"/repo/src - warning: it contributes nothing. (test.example)"
			);
		});

		it("should render the resource relative to a working directory", () => {
			const diagnostic: Diagnostic = {
				severity: DiagnosticSeverity.Warning,
				code: "test.example",
				message: "it contributes nothing.",
				resource: "/repo/src/Net/HttpClient.luau",
			};

			expect(renderDiagnostic(diagnostic, "/repo")).toEqual(
				"src/Net/HttpClient.luau - warning: it contributes nothing. (test.example)"
			);
		});

		it("should print no anchor for a diagnostic about the working directory itself", () => {
			const diagnostic: Diagnostic = {
				severity: DiagnosticSeverity.Warning,
				code: "test.example",
				message: "it contributes nothing.",
				resource: "/repo",
			};

			expect(renderDiagnostic(diagnostic, "/repo")).toBe(
				"warning: it contributes nothing. (test.example)"
			);
		});

		it("should put the code on the headline of a message of several lines", () => {
			const diagnostic: Diagnostic = {
				severity: DiagnosticSeverity.Warning,
				code: "test.group",
				message: "2 names are odd:\n  a\n  b",
				resource: "/repo/default.rogen.json",
			};

			expect(renderDiagnostic(diagnostic)).toEqual(
				`${path.normalize("/repo/default.rogen.json")} - warning: 2 names are odd: (test.group)\n  a\n  b`
			);
		});

		it("should write the paths inside the message relative to the working directory too", () => {
			const diagnostic: Diagnostic = {
				severity: DiagnosticSeverity.Warning,
				code: "test.example",
				message:
					'"a" is defined by /repo/src/A.luau and /repo/src/B.luau, not /repo2/src/C.luau.',
				resource: "/repo/default.project.json",
			};

			expect(renderDiagnostic(diagnostic, "/repo")).toEqual(
				'default.project.json - warning: "a" is defined by src/A.luau and src/B.luau, not /repo2/src/C.luau. (test.example)'
			);
			expect(renderDiagnostic(diagnostic)).toContain("/repo/src/A.luau");
		});

		it("should put each detail on an indented line of its own, with its paths relative to the working directory", () => {
			const diagnostic: Diagnostic = {
				severity: DiagnosticSeverity.Error,
				code: "test.example",
				message: "Rojo couldn't build this project:",
				details: [
					"Unresolvable property in project at path /repo/default.project.json",
					"Caused by: Wrong type of value",
				],
				resource: "/repo/default.project.json",
			};

			expect(renderDiagnostic(diagnostic, "/repo")).toBe(
				"default.project.json - error: Rojo couldn't build this project: (test.example)\n  Unresolvable property in project at path default.project.json\n  Caused by: Wrong type of value"
			);
		});

		it.each([
			["/", "see /etc/foo", "see /etc/foo"],
			["/repo/", "see /repo/src/A.luau", "see src/A.luau"],
			["/repo", "see /mnt/repo/src/A.luau", "see /mnt/repo/src/A.luau"],
			["/repo", "(/repo/a, /repo/b)", "(a, b)"],
			[
				"/repo/a",
				'path "/repo/a" holds "/repo/a/b"',
				'path "." holds "b"',
			],
			[
				"/repo/a",
				'path "/repo" holds "/repo/c"',
				'path ".." holds "/repo/c"',
			],
			[
				"/x/y/a/proj",
				"see /x/y/a/shared/A, /x/y/b/B and /x/C",
				"see ../shared/A, ../../b/B and /x/C",
			],
			[
				"/x/a/b/c/d/e",
				"see /x/a/b/c/d/F, /x/a/b/G and /x/a/H",
				"see ../F, ../../../G and /x/a/H",
			],
			[
				"/x/y/a/proj",
				"mounts /x/y/a/proj, not /x/y/a/proj.json",
				"mounts /x/y/a/proj, not ../proj.json",
			],
			[".", 'path "." holds "b"', 'path "." holds "b"'],
			["/app", 'a pattern has no "/"', 'a pattern has no "/"'],
		])(
			"should strip the working directory %j from %j only at the start of a path",
			(cwd, message, expected) => {
				const diagnostic: Diagnostic = {
					severity: DiagnosticSeverity.Warning,
					code: "test.example",
					message,
					resource: "/elsewhere",
				};

				expect(renderDiagnostic(diagnostic, cwd)).toContain(
					` warning: ${expected}`
				);
			}
		);
	});

	describe("diagnosticToJson", () => {
		it("should name the paths in its message and related messages relative to the folder it runs in, as text does, and keep file absolute", () => {
			const cwd = path.resolve("/repo");
			const diagnostic = {
				...errorDiagnostic(
					"tree.instanceClash",
					{ resource: path.join(cwd, "src", "Types.lua") },
					`becomes "X", as ${path.join(cwd, "src", "Types.luau")} does.`
				),
				related: [
					{
						resource: path.join(cwd, "src", "Types.luau"),
						message: `takes ${path.join(cwd, "src", "Types.lua")}'s place`,
					},
				],
			};

			const json = diagnosticToJson(diagnostic, cwd);

			expect(json.file).toBe(path.join(cwd, "src", "Types.lua"));
			expect(json.message).toBe(
				`becomes "X", as ${path.join("src", "Types.luau")} does.`
			);
			expect(json.related?.[0].message).toBe(
				`takes ${path.join("src", "Types.lua")}'s place`
			);
		});

		it("should name the file, position, severity, code, message and the code's docs", () => {
			const diagnostic: Diagnostic = {
				severity: DiagnosticSeverity.Error,
				code: "test.example",
				message: 'unknown field "outDir".',
				resource: "/repo/lobby.rogen.json",
				position: { line: 7, column: 3 },
			};

			expect(diagnosticToJson(diagnostic)).toEqual({
				file: "/repo/lobby.rogen.json",
				line: 7,
				column: 3,
				severity: "error",
				code: "test.example",
				message: 'unknown field "outDir".',
				url: `${DOCS_URL}/diagnostics#test-example`,
			});
		});

		it("should carry the details as an array, and leave them out when there are none", () => {
			const diagnostic: Diagnostic = {
				severity: DiagnosticSeverity.Error,
				code: "test.example",
				message: "Rojo couldn't build this project:",
				details: ["File $path: nothere"],
				resource: "/repo/default.project.json",
			};

			expect(diagnosticToJson(diagnostic).details).toEqual([
				"File $path: nothere",
			]);
			expect(
				diagnosticToJson({ ...diagnostic, details: undefined })
			).not.toHaveProperty("details");
		});

		it("should leave the position out when there is none", () => {
			const diagnostic: Diagnostic = {
				severity: DiagnosticSeverity.Warning,
				code: "test.example",
				message: "it contributes nothing.",
				resource: "/repo/src",
			};

			expect(diagnosticToJson(diagnostic)).toEqual({
				file: "/repo/src",
				severity: "warning",
				code: "test.example",
				message: "it contributes nothing.",
				url: `${DOCS_URL}/diagnostics#test-example`,
			});
		});

		it("should give each fix's paths as native paths, and leave fixes out when there are none", () => {
			const fixed = warningDiagnostic(
				"test.example",
				{ resource: "/repo/default.rogen.json" },
				"",
				[
					{
						rename: {
							from: "/repo/src/A@sever.luau",
							to: "/repo/src/A@server.luau",
						},
					},
				]
			);

			expect(diagnosticToJson(fixed).fixes).toEqual([
				{
					rename: {
						from: path.normalize("/repo/src/A@sever.luau"),
						to: path.normalize("/repo/src/A@server.luau"),
					},
				},
			]);
			expect(
				diagnosticToJson(
					warningDiagnostic("test.example", { resource: "/repo" }, "")
				)
			).not.toHaveProperty("fixes");
		});

		it("should give a replace fix's file as a native path and keep its text", () => {
			const fixed = warningDiagnostic(
				"test.example",
				{ resource: "/repo/default.rogen.json" },
				"",
				replaceFixes(
					{
						resource: "/repo/default.rogen.json",
						position: { line: 2, column: 3 },
					},
					'"a"',
					'"b"'
				)
			);

			expect(diagnosticToJson(fixed).fixes).toEqual([
				{
					replace: {
						file: path.normalize("/repo/default.rogen.json"),
						line: 2,
						column: 3,
						from: '"a"',
						to: '"b"',
					},
				},
			]);
		});

		it("should offer no replace fix for a location with no position", () => {
			expect(
				replaceFixes(
					{ resource: "/repo/default.rogen.json" },
					'"a"',
					'"b"'
				)
			).toEqual([]);
		});

		it("should give each related file as a native path with its message, and leave related out when there is none", () => {
			const clash = warningDiagnostic(
				"test.example",
				{ resource: "/repo/src/B.luau" },
				"clashes with A.",
				[],
				[
					{
						resource: "/repo/src/A.luau",
						message: "takes its place",
					},
				]
			);

			expect(diagnosticToJson(clash).related).toEqual([
				{
					file: path.normalize("/repo/src/A.luau"),
					message: "takes its place",
				},
			]);
			expect(
				diagnosticToJson(
					warningDiagnostic("test.example", { resource: "/repo" }, "")
				)
			).not.toHaveProperty("related");
		});

		it("should leave fixes out of the rendered line", () => {
			const fixed = warningDiagnostic(
				"test.example",
				{ resource: "/repo/a.json" },
				"near miss.",
				[{ rename: { from: "/repo/a", to: "/repo/b" } }]
			);

			expect(renderDiagnostic(fixed)).toEqual(
				`${path.normalize("/repo/a.json")} - warning: near miss. (test.example)`
			);
		});

		it("should anchor the url at the code in lower case, with the dot as a hyphen", () => {
			const diagnostic: Diagnostic = {
				severity: DiagnosticSeverity.Warning,
				code: "route.dotRoute",
				message: "",
				resource: "/repo/src",
			};

			expect(diagnosticToJson(diagnostic).url).toBe(
				`${DOCS_URL}/diagnostics#route-dotroute`
			);
		});
	});

	describe("isAbout", () => {
		const own = warningDiagnostic(
			"x.own",
			{ resource: "/repo/src/A.luau" },
			"own"
		);
		const clash = warningDiagnostic(
			"x.clash",
			{ resource: "/repo/src/B.luau" },
			"clashes with A",
			[],
			[{ resource: "/repo/src/A.luau", message: "takes its place" }]
		);

		it("should hold for a diagnostic whose resource is the path", () => {
			expect(isAbout(own, "/repo/src/A.luau")).toBe(true);
			expect(isAbout(own, "/repo/src/B.luau")).toBe(false);
		});

		it("should hold for one that names the path as a related file", () => {
			expect(isAbout(clash, "/repo/src/A.luau")).toBe(true);
			expect(isAbout(clash, "/repo/src/B.luau")).toBe(true);
			expect(isAbout(clash, "/repo/src/C.luau")).toBe(false);
		});
	});

	describe("reaches", () => {
		const about = (resource: string) =>
			warningDiagnostic("x.y", { resource }, "odd");

		it("should hold for one about the path, one inside it and one about a folder it lies in", () => {
			const file = about("/repo/src/F/A.luau");
			const inside = about("/repo/src/F/Sever");
			const above = about("/repo/src/F");

			expect(
				[file, inside, above].map((diagnostic) =>
					reaches(diagnostic, "/repo/src/F/A.luau")
				)
			).toEqual([true, false, true]);
			expect(
				[file, inside, above].map((diagnostic) =>
					reaches(diagnostic, "/repo/src/F")
				)
			).toEqual([true, true, true]);
		});

		it("should hold for one that names the path as a related file", () => {
			const clash = warningDiagnostic(
				"x.clash",
				{ resource: "/repo/src/F/B.luau" },
				"clashes",
				[],
				[{ resource: "/repo/src/G/A.luau", message: "takes its place" }]
			);

			expect(reaches(clash, "/repo/src/G/A.luau")).toBe(true);
			expect(reaches(clash, "/repo/src/G")).toBe(true);
		});

		it("should reach from a folder only the related files of one that lists them", () => {
			const unmounted = warningDiagnostic(
				"x.unmounted",
				{ resource: "/repo/src" },
				"unmounted",
				[],
				[{ resource: "/repo/src/other/b.luau", message: "unmounted" }]
			);

			expect(reaches(unmounted, "/repo/src/lib/a.luau")).toBe(false);
			expect(reaches(unmounted, "/repo/src/other/b.luau")).toBe(true);
			expect(reaches(unmounted, "/repo/src")).toBe(true);
			expect(reaches(unmounted, "/repo")).toBe(true);
		});

		it("should reach from the folder it is given in place of its file", () => {
			const marker = about("/repo/src/M/@SERVER");

			expect(reaches(marker, "/repo/src/M/a.luau")).toBe(false);
			expect(reaches(marker, "/repo/src/M/a.luau", "/repo/src/M")).toBe(
				true
			);
			expect(reaches(marker, "/repo/src/O/b.luau", "/repo/src/M")).toBe(
				false
			);
		});

		it("should not hold for one about a sibling, or one filed under a config", () => {
			expect(
				[
					about("/repo/src/F/B.luau"),
					about("/repo/src/Fx/A.luau"),
					about("/repo/default.rogen.json"),
				].some((diagnostic) =>
					reaches(diagnostic, "/repo/src/F/A.luau")
				)
			).toBe(false);
		});
	});
});
