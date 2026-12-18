import fs from "fs";
import path from "path";
import "../write-command.js";
import { WriteService } from "../../../domain/write/write-service.js";
import { ConfigService } from "../../../domain/config/config-service.js";
import {
	classes,
	describeWithRojo,
	makeRojoDir,
	sourcemap,
} from "../../../domain/rojo/__tests__/rojo-cli.js";
import {
	CommandRegistry,
	Extensions,
} from "../../../platform/commands/commands.js";
import { CoreCommandService } from "../../../platform/commands/core-command-service.js";
import { Registry } from "../../../platform/registry/registry.js";
import { NativeEnvironmentService } from "../../../platform/environment/native-environment-service.js";
import { cleanProcess } from "../../../platform/environment/__tests__/clean-process.js";
import { CoreIndexService } from "../../../platform/file-system/core-index-service.js";
import { DiskFileSystemService } from "../../../platform/file-system/disk-file-system-service.js";
import { FileSystemService } from "../../../platform/file-system/file-system-service.js";
import { IndexService } from "../../../platform/file-system/index-service.js";
import { InitService } from "../../../domain/init/init-service.js";
import { CoreInstantiationService } from "../../../platform/instantiation/core-instantiation-service.js";
import { LifecycleService } from "../../../platform/lifecycle/lifecycle-service.js";
import { MockLifecycleService } from "../../../platform/lifecycle/__tests__/mock-lifecycle-service.js";
import { ServiceCollection } from "../../../platform/instantiation/service-collection.js";
import { EnvironmentService } from "../../../platform/environment/environment-service.js";
import { LogService } from "../../../platform/log/log-service.js";
import { NullLogService } from "../../../platform/log/null-log-service.js";
import { writeServiceOf } from "../../../domain/write/__tests__/fixtures.js";
import { configServiceOf } from "../../../domain/config/__tests__/config-of.js";

describeWithRojo("write command against Rojo", () => {
	let dir: string;

	const write = (file: string, content: string) => {
		fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
		fs.writeFileSync(path.join(dir, file), content);
	};

	const runWrite = async (names: string[]) => {
		const line = { positionals: names, options: {} };
		const environment = new NativeEnvironmentService(
			line.options,
			dir,
			cleanProcess
		);
		const fileSystem = new DiskFileSystemService();
		const logService = new NullLogService();
		const configService = configServiceOf(fileSystem, environment);

		const services = new ServiceCollection();
		services.set(ConfigService, configService);
		services.set(EnvironmentService, environment);
		services.set(FileSystemService, fileSystem);
		const indexService = new CoreIndexService(fileSystem);
		services.set(IndexService, indexService);
		services.set(WriteService, writeServiceOf(fileSystem, indexService));
		services.set(LogService, logService);
		services.set(LifecycleService, new MockLifecycleService());
		services.set(InitService, {
			refreshAgentRules: async () => [],
		} as unknown as InitService);
		return new CoreCommandService(
			Registry.as<CommandRegistry>(Extensions.Commands),
			new CoreInstantiationService(services, true),
			logService
		).executeCommand("write", line);
	};

	beforeEach(() => {
		dir = makeRojoDir("rogen-rojo-");
	});

	afterEach(() => {
		fs.rmSync(dir, { recursive: true, force: true });
	});

	it("should write a project file that Rojo places as routed", async () => {
		write("src/Main.server.luau", "print('main')");
		write("src/shared/Util.luau", "return 1");
		write("src/client/Hud.client.luau", "print('hud')");
		write(
			"default.rogen.json",
			JSON.stringify({
				sourcePaths: ["src"],
				routes: {
					server: "ServerScriptService",
					client: "StarterPlayer/StarterPlayerScripts",
					"*": "ReplicatedStorage",
				},
			})
		);

		const result = await runWrite([]);

		expect(result.isOk()).toBe(true);
		expect(classes(sourcemap(dir, "default.project.json"))).toEqual(
			expect.arrayContaining([
				expect.stringMatching(/\/ServerScriptService\/Main: Script$/),
				expect.stringMatching(/\/ReplicatedStorage\/shared: Folder$/),
				expect.stringMatching(/\/shared\/Util: ModuleScript$/),
				expect.stringMatching(
					/\/StarterPlayerScripts\/Hud: LocalScript$/
				),
			])
		);
	});

	it("should write a project file that Rojo accepts for each folder built, one at a time", async () => {
		write("src/Main.server.luau", "print('main')");
		const routes = { server: "ServerScriptService", "*": "Workspace" };
		for (const folder of ["lobby", "arena"])
			write(
				`${folder}/default.rogen.json`,
				JSON.stringify({ sourcePaths: ["../src"], routes })
			);

		expect((await runWrite(["lobby"])).isOk()).toBe(true);
		expect((await runWrite(["arena"])).isOk()).toBe(true);
		for (const folder of ["lobby", "arena"])
			expect(
				classes(sourcemap(dir, `${folder}/default.project.json`))
			).toEqual(
				expect.arrayContaining([
					`${folder}/ServerScriptService/Main: Script`,
				])
			);
	});

	it("should write copied folder meta that Rojo accepts", async () => {
		write("src/Combat/server/Hit.server.luau", "print('hit')");
		write("src/Combat/server/Moves/Punch.luau", "return 1");
		write("src/Combat/Other.luau", "return 1");
		write(
			"src/Combat/init.meta.json",
			JSON.stringify({
				className: "Actor",
				properties: { Archivable: false },
				attributes: { Priority: 1 },
				id: "combat",
			})
		);
		write(
			"default.rogen.json",
			JSON.stringify({
				globIgnorePaths: ["src/Combat/Other.luau"],
				sourcePaths: ["src"],
				routes: { server: "ServerScriptService", "*": "Workspace" },
			})
		);

		const result = await runWrite([]);

		expect(result.isOk()).toBe(true);
		const project = JSON.parse(
			fs.readFileSync(path.join(dir, "default.project.json"), "utf8")
		);
		expect(project.tree.ServerScriptService.Combat).toMatchObject({
			$className: "Actor",
			$properties: { Archivable: false },
			$attributes: { Priority: 1 },
			$id: "combat",
		});
		expect(classes(sourcemap(dir, "default.project.json"))).toEqual(
			expect.arrayContaining([
				expect.stringMatching(/\/ServerScriptService\/Combat: Actor$/),
				expect.stringMatching(/\/Combat\/Hit: Script$/),
			])
		);
	});
});
