import { AbstractDisposable } from "../../base/disposable.js";
import { Event } from "../../base/event.js";
import { Result } from "../../base/result.js";
import { DiagnosticsError } from "../../platform/diagnostics/diagnostics-error.js";
import { EnvironmentService } from "../../platform/environment/environment-service.js";
import { LogLevel } from "../../platform/log/log-service.js";
import { ProcessService } from "../../platform/process/process-service.js";
import { RojoServer } from "./rojo-server.js";
import { StartedRojo } from "./started-rojo.js";
import {
	RojoProcess,
	RojoRunner,
	ServerExecutable,
	SupervisedRojoOptions,
	SupervisedRojoProcess,
} from "./rojo-runner.js";
import { ServerFinder } from "./server-finder.js";
import { VersionCheck } from "./version-check.js";
import { SupervisedRojo } from "./supervised-rojo.js";
import { InstantiationService } from "../../platform/instantiation/instantiation-service.js";

export class CoreRojoRunner extends AbstractDisposable implements RojoRunner {
	declare readonly _serviceBrand: undefined;

	private readonly finder: ServerFinder;
	private readonly logLevel: LogLevel;
	readonly onDidStartCheck: Event<VersionCheck>;

	constructor(
		@ProcessService private readonly processService: ProcessService,
		@EnvironmentService environmentService: EnvironmentService,
		@InstantiationService instantiationService: InstantiationService
	) {
		super();
		this.logLevel = environmentService.logLevel;
		this.finder = this._register(
			instantiationService.createInstance(ServerFinder)
		);
		this.onDidStartCheck = this.finder.onDidStartCheck;
	}

	find(
		directory: string,
		resource: string,
		signal?: AbortSignal
	): Promise<Result<ServerExecutable, DiagnosticsError>> {
		return this.finder.find(directory, resource, signal);
	}

	start(
		executable: ServerExecutable,
		command: string,
		projectFile: string | undefined,
		flags: readonly string[],
		cwd: string,
		keepStdoutWhenQuiet = false
	): RojoProcess {
		return new StartedRojo(
			this.processService.spawn(
				executable.file,
				[
					command,
					...(projectFile === undefined ? [] : [projectFile]),
					...this.verbosity(),
					...flags,
				],
				{ cwd, env: RojoServer.logEnv(this.logLevel) }
			),
			!keepStdoutWhenQuiet && this.logLevel <= LogLevel.Error
		);
	}

	supervise(
		start: () => RojoProcess,
		options: SupervisedRojoOptions
	): SupervisedRojoProcess {
		return new SupervisedRojo(start, options);
	}

	private verbosity(): string[] {
		if (this.logLevel >= LogLevel.Trace) return ["-vv"];
		return this.logLevel >= LogLevel.Debug ? ["-v"] : [];
	}
}
