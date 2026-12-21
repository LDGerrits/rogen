import { DiagnosticSeverity } from "../../../platform/diagnostics/diagnostic.js";
import {
	InstanceReference,
	Target,
	WHERE_SCRIPTS_RUN,
	containerClassName,
	rojoInfersClassName,
	isPlayerScriptContainer,
	requireExpression,
	scriptFate,
	whyNotRequirable,
} from "../roblox.js";

const location = {
	resource: "/repo/default.rogen.json",
	position: { line: 4, column: 15 },
};

describe("domain/roblox/roblox", () => {
	describe("Target.parse", () => {
		it("should read a bare service", () => {
			expect(
				Target.parse("ServerScriptService", location).unwrap()
			).toEqual({ service: "ServerScriptService", folders: [] });
		});

		it("should split a nested target into its service and folders", () => {
			expect(
				Target.parse(
					"StarterPlayer/StarterPlayerScripts",
					location
				).unwrap()
			).toEqual({
				service: "StarterPlayer",
				folders: ["StarterPlayerScripts"],
			});
		});

		it("should keep every folder below the service", () => {
			expect(
				Target.parse(
					"ReplicatedStorage/shared/utils",
					location
				).unwrap()
			).toEqual({
				service: "ReplicatedStorage",
				folders: ["shared", "utils"],
			});
		});

		it("should accept TextChatService as a first segment", () => {
			expect(
				Target.parse("TextChatService/Config", location).unwrap()
			).toEqual({ service: "TextChatService", folders: ["Config"] });
		});

		it.each([
			"Server",
			"StarterPlayerScripts",
			"replicatedstorage",
			"CoreGui",
			"ReplicatedStorge",
			"",
		])(
			"should reject %j as a first segment that is not a supported service",
			(target) => {
				const result = Target.parse(target, location);

				expect(result.isErr() && result.error).toMatchObject([
					{
						severity: DiagnosticSeverity.Error,
						code: "roblox.unsupportedService",
						message: expect.stringContaining(`"${target}"`),
						...location,
					},
				]);
			}
		);

		it("should offer the suggested service as a text replacement of the target", () => {
			const result = Target.parse("StarterPlayerScripts/Ui", location);

			expect(result.isErr() && result.error[0].fixes).toEqual([
				{
					replace: {
						file: location.resource,
						...location.position,
						from: '"StarterPlayerScripts/Ui"',
						to: '"StarterPlayer/StarterPlayerScripts/Ui"',
					},
				},
			]);
		});

		it.each([
			["ServerScripService", "ServerScriptService"],
			["ReplicatedStorag", "ReplicatedStorage"],
			["serverstorage", "ServerStorage"],
			["StarterPlayerScript/Ui", "StarterPlayer/StarterPlayerScripts/Ui"],
		])("should suggest %j as %j", (target, suggestion) => {
			const result = Target.parse(target, location);

			expect(result.isErr() && result.error[0].message).toContain(
				`Did you mean "${suggestion}"?`
			);
		});

		it.each(["NotAService", "StarterPlayerFiles"])(
			"should suggest nothing for %j, which no one could have meant",
			(target) => {
				const result = Target.parse(target, location);

				expect(result.isErr() && result.error[0].message).toBe(
					`"${target}" is not a supported service. Start the target with one such as ServerScriptService or ReplicatedStorage.`
				);
			}
		);

		it("should say to separate folders with a slash when a dot joins them", () => {
			const result = Target.parse("ReplicatedStorage.Shared", location);

			expect(result.isErr() && result.error[0]).toMatchObject({
				code: "roblox.unsupportedService",
				message:
					'"ReplicatedStorage.Shared" is not a supported service; separate folders with "/", as in "ReplicatedStorage/Shared".',
				fixes: [
					{
						replace: {
							from: '"ReplicatedStorage.Shared"',
							to: '"ReplicatedStorage/Shared"',
						},
					},
				],
			});
		});

		it.each([
			["ServerScriptService\\Game", "ServerScriptService/Game"],
			[
				"serverscriptservice\\Game\\v1.2/Ui",
				"ServerScriptService/Game/v1.2/Ui",
			],
			[
				"StarterPlayerScripts\\Ui",
				"StarterPlayer/StarterPlayerScripts/Ui",
			],
			["ServerScriptService\\", "ServerScriptService"],
		])(
			"should keep every folder of %j, which a backslash joins",
			(target, replacement) => {
				const result = Target.parse(target, location);

				expect(result.isErr() && result.error[0]).toMatchObject({
					code: "roblox.unsupportedService",
					message: `"${target.split("/")[0]}" is not a supported service; separate folders with "/", as in "${replacement}".`,
					fixes: [
						{
							replace: {
								from: JSON.stringify(target),
								to: JSON.stringify(replacement),
							},
						},
					],
				});
			}
		);

		it.each(["Nowhere\\Game", "\\"])(
			"should suggest nothing for %j, whose backslash follows no service",
			(target) => {
				const result = Target.parse(target, location);

				expect(result.isErr() && result.error[0].message).toBe(
					`"${target}" is not a supported service. Start the target with one such as ServerScriptService or ReplicatedStorage.`
				);
			}
		);

		it("should name the target, not an empty service, when it starts with a slash", () => {
			const result = Target.parse("/ReplicatedStorage", location);

			expect(result.isErr() && result.error[0]).toMatchObject({
				code: "roblox.unsupportedService",
				message:
					'"/ReplicatedStorage" is not a supported service; a target starts with the service, not with "/". Did you mean "ReplicatedStorage"?',
			});
		});

		it("should suggest nothing for a target that starts with a slash and no service", () => {
			const result = Target.parse("/Nowhere", location);

			expect(result.isErr() && result.error[0]).toMatchObject({
				message:
					'"/Nowhere" is not a supported service; a target starts with the service, not with "/".',
			});
			expect(result.isErr() && result.error[0].fixes).toBeUndefined();
		});

		it("should offer no replacement when nothing is close", () => {
			const result = Target.parse("Zzzzzzzzzz", location);

			expect(result.isErr() && result.error[0].fixes).toBeUndefined();
		});
	});

	describe("a target with a folder that has no name", () => {
		it.each([
			["ServerScriptService/", "an empty folder name"],
			["ReplicatedStorage//Shared", "an empty folder name"],
			["ReplicatedStorage/./Shared", '"." as a folder name'],
			["ReplicatedStorage/../Shared", '".." as a folder name'],
		])("should reject %j", (target, what) => {
			const result = Target.parse(target, location);

			expect(result.isErr() && result.error).toEqual([
				{
					severity: DiagnosticSeverity.Error,
					code: "roblox.invalidFolder",
					message: expect.stringContaining(what),
					...location,
				},
			]);
		});
	});

	describe("Target", () => {
		it.each([
			["ReplicatedStorge/Shared", "ReplicatedStorage/Shared"],
			["replicatedstorage", "ReplicatedStorage"],
			[
				"StarterPlayerScripts/Hud",
				"StarterPlayer/StarterPlayerScripts/Hud",
			],
			["StarterPlayerScript", "StarterPlayer/StarterPlayerScripts"],
			[
				"startercharacterscripts",
				"StarterPlayer/StarterCharacterScripts",
			],
		])("should suggest a supported service for %j", (text, suggestion) => {
			const result = Target.parse(text, location);

			expect(result.isErr() && result.error[0].message).toContain(
				`Did you mean "${suggestion}"?`
			);
		});

		it("should name the instance it points at", () => {
			const target = Target.parse(
				"ReplicatedStorage/shared/utils",
				location
			).unwrap();

			expect(target.instancePath).toEqual([
				"ReplicatedStorage",
				"shared",
				"utils",
			]);
			expect(target.toString()).toBe("ReplicatedStorage/shared/utils");
		});

		it.each([
			["StarterPlayer/StarterPlayerScripts", true],
			["StarterPlayer/StarterCharacterScripts/Nested", true],
			["StarterPlayer", false],
			["StarterPlayer/Other", false],
			["ReplicatedStorage/StarterPlayerScripts", false],
		])(
			"should say whether %s holds player scripts: %s",
			(text, expected) => {
				expect(
					isPlayerScriptContainer(
						Target.parse(text, location).unwrap().instancePath
					)
				).toBe(expected);
			}
		);
	});

	describe("containerClassName", () => {
		it("should give a service its own class", () => {
			expect(containerClassName(["Workspace"])).toBe("Workspace");
		});

		it("should give StarterPlayer's script containers their own class", () => {
			expect(
				containerClassName(["StarterPlayer", "StarterCharacterScripts"])
			).toBe("StarterCharacterScripts");
		});

		it("should make anything else a Folder", () => {
			expect(containerClassName(["ReplicatedStorage", "shared"])).toBe(
				"Folder"
			);
			expect(
				containerClassName([
					"ReplicatedStorage",
					"StarterPlayerScripts",
				])
			).toBe("Folder");
		});
	});

	describe("rojoInfersClassName", () => {
		it.each([
			[["Workspace"]],
			[["StarterPlayer", "StarterPlayerScripts"]],
			[["StarterPlayer", "StarterCharacterScripts"]],
			[["Workspace", "Terrain"]],
		])("should say Rojo names the class of %j", (instancePath) => {
			expect(rojoInfersClassName(instancePath)).toBe(true);
		});

		it.each([
			[["ReplicatedStorage", "Lighting"]],
			[["Workspace", "Camera"]],
			[["__proto__", "Terrain"]],
			[["StarterPlayer", "StarterPlayerScripts", "Client"]],
		])("should say Rojo needs a class for %j", (instancePath) => {
			expect(rojoInfersClassName(instancePath)).toBe(false);
		});
	});

	describe("InstanceReference", () => {
		const parse = (text: string) => InstanceReference.parse(text)?.text;

		it("should read a dotted path as Studio prints it", () => {
			expect(parse("ServerScriptService.Inventory.Save")).toBe(
				"ServerScriptService.Inventory.Save"
			);
		});

		it.each([
			[
				"Players.ldg.PlayerScripts.Chat.ChatController:4",
				"StarterPlayer.StarterPlayerScripts.Chat.ChatController",
			],
			["game.Players.ldg_2.PlayerGui.Hud.Main", "StarterGui.Hud.Main"],
			["Players/ldg/Backpack/Sword", "StarterPack/Sword"],
			[
				"Players/ldg/PlayerScripts/Net",
				"StarterPlayer/StarterPlayerScripts/Net",
			],
		])(
			"should read a player's copy %s as the Starter container it comes from",
			(input, expected) => {
				expect(parse(input)).toBe(expected);
			}
		);

		it("should not read Players or a player's own instance as a Starter container", () => {
			expect(parse("Players.ldg")).toBe("Players.ldg");
			expect(parse("Players.ldg.Character.Animate")).toBe(
				"Players.ldg.Character.Animate"
			);
		});

		it("should read a character's script as the StarterCharacterScripts path it may be a copy of", () => {
			expect(
				InstanceReference.parse("Workspace.ldg.Hud.Anim:3")
					?.characterScript
			).toMatchObject({
				text: "StarterPlayer.StarterCharacterScripts.Hud.Anim",
				namesScript: true,
			});
			expect(
				InstanceReference.parse("Workspace/ldg/Anim")?.characterScript
					?.text
			).toBe("StarterPlayer/StarterCharacterScripts/Anim");
		});

		it("should not read a character, or a path out of Workspace, as a character's script", () => {
			for (const text of [
				"Workspace.ldg",
				"Workspace",
				"ServerScriptService.ldg.Anim",
			])
				expect(
					InstanceReference.parse(text)?.characterScript
				).toBeUndefined();
		});

		it("should read a slashed path", () => {
			expect(
				InstanceReference.parse("ServerScriptService/Inventory/Save")
			).toMatchObject({
				text: "ServerScriptService/Inventory/Save",
				separator: "/",
			});
		});

		it("should drop a leading game and everything from the line number on", () => {
			expect(
				parse(
					"game.ServerScriptService.Inventory.Save:12: attempt to index nil"
				)
			).toBe("ServerScriptService.Inventory.Save");
		});

		it("should take the name from a quoted stack frame", () => {
			expect(
				parse("Script 'ServerScriptService.Inventory.Save', Line 12")
			).toBe("ServerScriptService.Inventory.Save");
		});

		it("should not read a path that doesn't start with a service", () => {
			expect(parse("src/Inventory/Save.luau")).toBeUndefined();
			expect(parse("Inventory.Save")).toBeUndefined();
		});

		it("should contain the instance itself and what's inside it, not a longer name", () => {
			const reference = InstanceReference.parse(
				"ServerScriptService.Inventory"
			)!;

			expect(
				reference.contains(["ServerScriptService", "Inventory"])
			).toBe(true);
			expect(
				reference.contains(["ServerScriptService", "Inventory", "Save"])
			).toBe(true);
			expect(
				reference.contains(["ServerScriptService", "InventoryData"])
			).toBe(false);
		});

		it("should contain only the instance itself when a line number names it", () => {
			for (const text of [
				"ServerScriptService.Ui:3: attempt to index nil",
				"game.ServerScriptService.Ui:3",
				"Script 'ServerScriptService.Ui', Line 3 - function run",
				"Script 'ServerScriptService.Ui' (line 3)",
			]) {
				const reference = InstanceReference.parse(text)!;

				expect(reference.contains(["ServerScriptService", "Ui"])).toBe(
					true
				);
				expect(
					reference.contains(["ServerScriptService", "Ui", "Button"])
				).toBe(false);
			}
		});

		it("should not take a time or a count elsewhere in the line for a line number", () => {
			expect(
				InstanceReference.parse(
					"12:30 Script 'ServerScriptService.Ui' errored"
				)!.contains(["ServerScriptService", "Ui", "Button"])
			).toBe(true);
		});

		it("should still contain what's inside a name with no line number", () => {
			expect(
				InstanceReference.parse("'ServerScriptService.Ui'")!.contains([
					"ServerScriptService",
					"Ui",
					"Button",
				])
			).toBe(true);
		});

		it("should match a name that holds a dot", () => {
			expect(
				InstanceReference.parse(
					"ReplicatedStorage.Shared.Types.shared"
				)!.contains(["ReplicatedStorage", "Shared", "Types.shared"])
			).toBe(true);
		});
	});
});

describe("scriptFate", () => {
	it("should run a Script in ServerScriptService and a LocalScript in a player container", () => {
		expect(scriptFate("Script", ["ServerScriptService", "A"])).toBe("runs");
		expect(
			scriptFate("LocalScript", ["StarterPlayer", "StarterPlayerScripts"])
		).toBe("runs");
	});

	it("should keep any script in ServerStorage as stored, not dead", () => {
		expect(scriptFate("Script", ["ServerStorage", "A"])).toBe("stored");
		expect(scriptFate("Server", ["ServerStorage", "A"])).toBe("stored");
	});

	it("should say a script never runs where Roblox doesn't run it", () => {
		expect(scriptFate("Script", ["ReplicatedStorage", "A"])).toBe(
			"neverRuns"
		);
		expect(scriptFate("Client", ["ServerScriptService", "A"])).toBe(
			"neverRuns"
		);
	});

	it("should run a plugin script wherever it is", () => {
		expect(scriptFate("Plugin", ["ReplicatedStorage", "A"])).toBe("runs");
	});
});

describe("WHERE_SCRIPTS_RUN", () => {
	it("should name every service where each kind of script runs", () => {
		expect(WHERE_SCRIPTS_RUN).toBe(
			"A Script runs in ServerScriptService or Workspace, and a LocalScript in StarterPlayerScripts, StarterCharacterScripts, StarterGui, StarterPack or ReplicatedFirst. A Script with RunContext Client never runs in ServerScriptService, which clients can't see."
		);
	});
});

describe("whyNotRequirable", () => {
	it.each([
		[
			["StarterPlayer", "StarterPlayerScripts", "Net", "Http"],
			'StarterPlayerScripts is cloned into each player; on a client it is at game:GetService("Players").LocalPlayer.PlayerScripts.Net.Http',
		],
		[
			["StarterPlayer", "StarterCharacterScripts", "Animate"],
			"StarterCharacterScripts is cloned into each character",
		],
		[
			["StarterGui", "Hud"],
			'StarterGui is cloned into each player; on a client it is at game:GetService("Players").LocalPlayer.PlayerGui.Hud',
		],
		[
			["StarterPack", "Tool"],
			'StarterPack is cloned into each player; on a client it is at game:GetService("Players").LocalPlayer.Backpack.Tool',
		],
	])("should say why %j has none", (path, reason) => {
		expect(whyNotRequirable(path)).toBe(reason);
	});

	it("should say nothing elsewhere", () => {
		expect(
			whyNotRequirable(["StarterPlayer", "Shared", "X"])
		).toBeUndefined();
		expect(whyNotRequirable(["ReplicatedStorage", "X"])).toBeUndefined();
	});
});

describe("requireExpression", () => {
	it("should reach a service with GetService and the rest by name", () => {
		expect(
			requireExpression([
				"ReplicatedStorage",
				"Shared",
				"Inventory",
				"Types",
			])
		).toBe('game:GetService("ReplicatedStorage").Shared.Inventory.Types');
	});

	it("should write a name that isn't an identifier as an index", () => {
		expect(
			requireExpression(["ReplicatedStorage", "Foo Bar", "3D", "a.b"])
		).toBe('game:GetService("ReplicatedStorage")["Foo Bar"]["3D"]["a.b"]');
	});

	it("should write a reserved word as an index", () => {
		expect(requireExpression(["ReplicatedStorage", "end"])).toBe(
			'game:GetService("ReplicatedStorage")["end"]'
		);
		expect(requireExpression(["ReplicatedStorage", "ending"])).toBe(
			'game:GetService("ReplicatedStorage").ending'
		);
	});

	it("should escape a quote in a name", () => {
		expect(requireExpression(["ReplicatedStorage", 'a"b'])).toBe(
			'game:GetService("ReplicatedStorage")["a\\"b"]'
		);
	});

	it("should give none in a model, whose root is no service", () => {
		expect(requireExpression(["lib", "a", "X"])).toBeUndefined();
	});

	it("should reach a service itself", () => {
		expect(requireExpression(["ReplicatedStorage"])).toBe(
			'game:GetService("ReplicatedStorage")'
		);
	});

	it.each([
		["StarterPlayer", "StarterPlayerScripts", "Net", "Http"],
		["StarterPlayer", "StarterCharacterScripts", "Animate"],
		["StarterGui", "Hud"],
		["StarterPack", "Tool"],
	])(
		"should give none under %s, which Roblox clones at runtime",
		(...path) => {
			expect(requireExpression(path)).toBeUndefined();
		}
	);

	it("should still reach the rest of StarterPlayer", () => {
		expect(requireExpression(["StarterPlayer", "Shared", "X"])).toBe(
			'game:GetService("StarterPlayer").Shared.X'
		);
	});
});
