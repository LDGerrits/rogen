import path from "path";
import { LogLevel } from "../../log/log-service.js";
import { EnvironmentService } from "../environment-service.js";

export class MockEnvironmentService implements EnvironmentService {
	declare readonly _serviceBrand: undefined;

	readonly cwd: string;
	readonly hasColor: boolean;
	invocation?: readonly string[];

	constructor(
		cwd: string = "/mock/cwd",
		public readonly logLevel: LogLevel = LogLevel.Info,
		public readonly isInteractive: boolean = false,
		public readonly userHome: string = "/mock/home",
		public readonly tmpDir: string = "/mock/tmp",
		public readonly pid: number = 4242,
		public readonly annotationsIn?: string,
		public readonly cacheDir: string = "/mock/cache",
		public readonly isWindows: boolean = false,
		public readonly isCi: boolean = false,
		private readonly variables: Readonly<Record<string, string>> = {},
		public readonly isPlain: boolean = !isInteractive
	) {
		this.cwd = path.isAbsolute(cwd) ? path.resolve(cwd) : cwd;
		this.hasColor = isInteractive;
	}

	readVariable(name: string): string | undefined {
		return this.variables[name];
	}
}
