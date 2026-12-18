import os from "os";
import path from "path";
import { LogLevel } from "../log/log-service.js";
import { EnvironmentService } from "./environment-service.js";

type Variables = Readonly<Record<string, string | undefined>>;

const GENERIC_VARIABLES = ["CI", "AGENT", "AI_AGENT"];

// Pipelines that don't set CI: Azure Pipelines, Jenkins, TeamCity, Bamboo.
const CI_VARIABLES = [
	"TF_BUILD",
	"JENKINS_URL",
	"TEAMCITY_VERSION",
	"bamboo_buildKey",
];

const HARNESS_VARIABLES = [
	"CLAUDECODE",
	"CODEX_SANDBOX",
	"CODEX_THREAD_ID",
	"CURSOR_AGENT",
	"GEMINI_CLI",
	"COPILOT_AGENT",
	"OPENCODE",
	"CLINE_ACTIVE",
];

const isSet = (value: string | undefined) =>
	value !== undefined && value !== "";

function isOn(value: string | undefined): boolean {
	const lowered = value?.toLowerCase();
	return isSet(lowered) && lowered !== "0" && lowered !== "false";
}

const FORCED_COLOR = new Set(["", "1", "2", "3", "true"]);

function isAutomated(env: Variables): boolean {
	return (
		GENERIC_VARIABLES.some((name) => isOn(env[name])) ||
		HARNESS_VARIABLES.some((name) => isSet(env[name]))
	);
}

function userCacheDir(
	env: Variables,
	platform: NodeJS.Platform,
	userHome: string
): string {
	if (isSet(env.XDG_CACHE_HOME)) return env.XDG_CACHE_HOME!;
	if (platform === "darwin") return path.join(userHome, "Library", "Caches");
	if (platform === "win32")
		return env.LOCALAPPDATA || path.join(userHome, "AppData", "Local");
	return path.join(userHome, ".cache");
}

interface ProcessContext {
	readonly env: Variables;
	readonly isTerminal: boolean;
	readonly userHome: string;
	readonly tmpDir: string;
	readonly pid: number;
	readonly platform: NodeJS.Platform;
}

const nativeProcess = (): ProcessContext => ({
	env: process.env,
	isTerminal: Boolean(process.stdin.isTTY && process.stdout.isTTY),
	userHome: os.homedir(),
	tmpDir: os.tmpdir(),
	pid: process.pid,
	platform: process.platform,
});

interface OutputFlags {
	readonly json?: boolean;
	readonly verbose?: readonly boolean[];
	readonly quiet?: boolean;
	readonly color?: string;
	readonly invocation?: readonly string[];
}

export class NativeEnvironmentService implements EnvironmentService {
	declare readonly _serviceBrand: undefined;

	readonly logLevel: LogLevel;
	readonly isCi: boolean;
	readonly isInteractive: boolean;
	readonly isPlain: boolean;
	readonly hasColor: boolean;
	readonly userHome: string;
	readonly tmpDir: string;
	readonly cacheDir: string;
	readonly annotationsIn?: string;
	readonly pid: number;
	readonly invocation?: readonly string[];
	readonly isWindows: boolean;
	private readonly variables: Variables;

	constructor(
		{ json, verbose = [], quiet, color, invocation }: OutputFlags,
		readonly cwd: string,
		{
			env,
			isTerminal,
			userHome,
			tmpDir,
			pid,
			platform,
		}: ProcessContext = nativeProcess()
	) {
		this.variables = env;
		this.userHome = userHome;
		this.tmpDir = tmpDir;
		this.cacheDir = userCacheDir(env, platform, userHome);
		if (env.GITHUB_ACTIONS === "true")
			this.annotationsIn = env.GITHUB_WORKSPACE || cwd;
		this.pid = pid;
		this.invocation = invocation;
		this.isWindows = platform === "win32";
		this.logLevel = quiet
			? LogLevel.Error
			: verbose.length > 1
				? LogLevel.Trace
				: verbose.length === 1
					? LogLevel.Debug
					: LogLevel.Info;
		this.isCi =
			isOn(env.CI) || CI_VARIABLES.some((name) => isSet(env[name]));
		this.isInteractive =
			isTerminal && env.TERM !== "dumb" && !isAutomated(env);
		this.isPlain = json === true || !this.isInteractive;
		this.hasColor =
			color === "always" ||
			(color !== "never" &&
				(env.FORCE_COLOR !== undefined
					? FORCED_COLOR.has(env.FORCE_COLOR.toLowerCase())
					: !this.isPlain && !isSet(env.NO_COLOR)));
	}

	readVariable(name: string): string | undefined {
		return this.variables[name];
	}
}
