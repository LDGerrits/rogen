import { Result, err, ok } from "../../base/result.js";
import {
	closestMatches,
	editDistanceWithSwaps,
	joinedWithOr,
} from "../../base/strings.js";
import {
	Diagnostic,
	DiagnosticLocation,
	errorDiagnostic,
	replaceFixes,
} from "../../platform/diagnostics/diagnostic.js";
import {
	SUPPORTED_SERVICES,
	SupportedService,
	isSupportedService,
} from "./supported-services.js";

const PLAYER_SCRIPT_CONTAINERS: readonly string[] = [
	"StarterPlayerScripts",
	"StarterCharacterScripts",
];

const ROUTED_SERVICES: readonly string[] = [
	"ServerScriptService",
	"ServerStorage",
	"ReplicatedStorage",
	"ReplicatedFirst",
	"StarterPlayer",
	"StarterGui",
	"StarterPack",
	"Workspace",
];

/**
 * Where a script can be moved, by service. Not `Workspace`: its children often
 * share a name, and Rojo then lists nothing.
 */
export const LISTABLE_CONTAINERS: readonly (readonly string[])[] =
	ROUTED_SERVICES.filter((service) => service !== "Workspace").flatMap(
		(service) =>
			service === "StarterPlayer"
				? PLAYER_SCRIPT_CONTAINERS.map((child) => [service, child])
				: [[service]]
	);

export function isRoutedService(name: string): boolean {
	return ROUTED_SERVICES.includes(name);
}

const SERVER_ONLY_SERVICES: readonly string[] = [
	"ServerScriptService",
	"ServerStorage",
];

export function isServerOnlyService(service: string): boolean {
	return SERVER_ONLY_SERVICES.includes(service);
}

const SERVER_SCRIPT_SERVICES: readonly string[] = [
	"ServerScriptService",
	"Workspace",
];

/**
 * The containers whose LocalScripts run: the player's own, which clone from the
 * Starter containers, and ReplicatedFirst.
 */
const CLIENT_SCRIPT_SERVICES: readonly string[] = [
	"StarterGui",
	"StarterPack",
	"ReplicatedFirst",
];

/**
 * How a script runs: a legacy `Script` or a `LocalScript` by its class, any
 * other `Script` by its `RunContext`.
 */
export type ScriptRun =
	"Script" | "LocalScript" | "Server" | "Client" | "Plugin";

const SCRIPT_STORAGE_SERVICE = "ServerStorage";

export const WHERE_SCRIPTS_RUN = `A Script runs in ${joinedWithOr(SERVER_SCRIPT_SERVICES)}, and a LocalScript in ${joinedWithOr([...PLAYER_SCRIPT_CONTAINERS, ...CLIENT_SCRIPT_SERVICES])}. A Script with RunContext Client never runs in ${joinedWithOr(SERVER_ONLY_SERVICES.filter((service) => service !== SCRIPT_STORAGE_SERVICE))}, which clients can't see.`;

export function scriptFate(
	run: ScriptRun,
	instancePath: readonly string[]
): "runs" | "stored" | "neverRuns" {
	if (scriptRunsAt(run, instancePath)) return "runs";
	return instancePath[0] === SCRIPT_STORAGE_SERVICE ? "stored" : "neverRuns";
}

export function isPlayerScriptContainer(
	instancePath: readonly string[]
): boolean {
	const [service, child] = instancePath;
	return (
		service === "StarterPlayer" && PLAYER_SCRIPT_CONTAINERS.includes(child)
	);
}

function scriptRunsAt(
	run: ScriptRun,
	instancePath: readonly string[]
): boolean {
	const [service] = instancePath;
	switch (run) {
		case "Script":
			return SERVER_SCRIPT_SERVICES.includes(service);
		case "LocalScript":
			return (
				CLIENT_SCRIPT_SERVICES.includes(service) ||
				isPlayerScriptContainer(instancePath)
			);
		case "Server":
			return service !== SCRIPT_STORAGE_SERVICE;
		case "Client":
			return !isServerOnlyService(service);
		case "Plugin":
			return true;
	}
}

export class Target {
	constructor(
		readonly service: SupportedService,
		readonly folders: readonly string[]
	) {}

	static parse(
		text: string,
		location: DiagnosticLocation
	): Result<Target, Diagnostic[]> {
		const [service, ...folders] = text.split("/");
		if (!isSupportedService(service)) {
			const { message, replacement } = Target.explainService(
				text,
				service,
				folders
			);
			return err([
				errorDiagnostic(
					"roblox.unsupportedService",
					location,
					message,
					replacement
						? replaceFixes(
								location,
								JSON.stringify(text),
								JSON.stringify(replacement)
							)
						: []
				),
			]);
		}
		const unnamed = folders.find(
			(folder) => folder === "" || folder === "." || folder === ".."
		);
		if (unnamed !== undefined) {
			return err([
				errorDiagnostic(
					"roblox.invalidFolder",
					location,
					`the target "${text}" has ${unnamed === "" ? "an empty folder name" : `"${unnamed}" as a folder name`}; write each folder between single slashes, such as "${service}/Folder".`
				),
			]);
		}
		return ok(new Target(service, folders));
	}

	private static explainService(
		text: string,
		service: string,
		folders: readonly string[]
	): { message: string; replacement?: string } {
		const [head, ...afterDot] = service.split(".");
		if (afterDot.length > 0 && isSupportedService(head)) {
			const replacement = [head, ...afterDot, ...folders].join("/");
			return {
				message: `"${service}" is not a supported service; separate folders with "/", as in "${replacement}".`,
				replacement,
			};
		}
		if (service.includes("\\")) {
			const [named = "", ...below] = service
				.split("\\")
				.filter((name) => name !== "");
			const meant = isSupportedService(named)
				? named
				: Target.serviceFor(named);
			if (meant) {
				const replacement = [meant, ...below, ...folders].join("/");
				return {
					message: `"${service}" is not a supported service; separate folders with "/", as in "${replacement}".`,
					replacement,
				};
			}
		}
		if (text.startsWith("/")) {
			const rest = text.replace(/^\/+/, "");
			const replacement = isSupportedService(rest.split("/")[0])
				? rest
				: undefined;
			return {
				message: `"${text}" is not a supported service; a target starts with the service, not with "/".${replacement ? ` Did you mean "${replacement}"?` : ""}`,
				replacement,
			};
		}
		const suggestion = Target.serviceFor(service);
		if (suggestion) {
			const replacement = [suggestion, ...folders].join("/");
			return {
				message: `"${service}" is not a supported service. Did you mean "${replacement}"?`,
				replacement,
			};
		}
		return {
			message: `"${service}" is not a supported service. Start the target with one such as ServerScriptService or ReplicatedStorage.`,
		};
	}

	private static serviceFor(name: string): string | undefined {
		const container = Target.couldHaveMeant(name, PLAYER_SCRIPT_CONTAINERS);
		if (container) return `StarterPlayer/${container}`;
		return Target.couldHaveMeant(name, SUPPORTED_SERVICES);
	}

	private static couldHaveMeant(
		name: string,
		candidates: readonly string[]
	): string | undefined {
		const closest = closestMatches(name, candidates);
		if (closest.length === 0) return undefined;
		const distance = editDistanceWithSwaps(
			name.toLowerCase(),
			closest[0].toLowerCase()
		);
		if (distance * 4 > name.length) return undefined;
		return closest.find((c) => ROUTED_SERVICES.includes(c)) ?? closest[0];
	}

	get instancePath(): readonly string[] {
		return [this.service, ...this.folders];
	}

	toString(): string {
		return instanceKey(this.instancePath);
	}
}

const RESERVED_WORDS: ReadonlySet<string> = new Set([
	"and",
	"break",
	"do",
	"else",
	"elseif",
	"end",
	"false",
	"for",
	"function",
	"if",
	"in",
	"local",
	"nil",
	"not",
	"or",
	"repeat",
	"return",
	"then",
	"true",
	"until",
	"while",
]);

const indexedNames = (names: readonly string[]): string =>
	names
		.map((name) =>
			/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !RESERVED_WORDS.has(name)
				? `.${name}`
				: `[${JSON.stringify(name)}]`
		)
		.join("");

const PLAYERS = 'game:GetService("Players").LocalPlayer';

const CLONED_AT_RUNTIME: readonly {
	readonly container: readonly string[];
	readonly into: string;
	readonly lives?: string;
}[] = [
	{
		container: ["StarterPlayer", "StarterPlayerScripts"],
		into: "each player",
		lives: `${PLAYERS}.PlayerScripts`,
	},
	{
		container: ["StarterPlayer", "StarterCharacterScripts"],
		into: "each character",
	},
	{
		container: ["StarterGui"],
		into: "each player",
		lives: `${PLAYERS}.PlayerGui`,
	},
	{
		container: ["StarterPack"],
		into: "each player",
		lives: `${PLAYERS}.Backpack`,
	},
];

function clonedAtRuntime(instancePath: readonly string[]) {
	return CLONED_AT_RUNTIME.find(({ container }) =>
		container.every((name, index) => instancePath[index] === name)
	);
}

export function whyNotRequirable(
	instancePath: readonly string[]
): string | undefined {
	const cloned = clonedAtRuntime(instancePath);
	if (cloned === undefined) return undefined;
	const reason = `${cloned.container[cloned.container.length - 1]} is cloned into ${cloned.into}`;
	return cloned.lives === undefined
		? reason
		: `${reason}; on a client it is at ${cloned.lives}${indexedNames(instancePath.slice(cloned.container.length))}`;
}

export function requireExpression(
	instancePath: readonly string[]
): string | undefined {
	const [service, ...names] = instancePath;
	if (
		service === undefined ||
		!isSupportedService(service) ||
		whyNotRequirable(instancePath) !== undefined
	)
		return undefined;
	return `game:GetService("${service}")${indexedNames(names)}`;
}

const CLASSES_ROJO_INFERS_BELOW: ReadonlyMap<string, readonly string[]> =
	new Map([
		["StarterPlayer", PLAYER_SCRIPT_CONTAINERS],
		["Workspace", ["Terrain"]],
	]);

export function rojoInfersClassName(instancePath: readonly string[]): boolean {
	if (instancePath.length === 1) return true;
	if (instancePath.length !== 2) return false;
	const [parent, name] = instancePath;
	return CLASSES_ROJO_INFERS_BELOW.get(parent)?.includes(name) ?? false;
}

export function containerClassName(instancePath: readonly string[]): string {
	return rojoInfersClassName(instancePath)
		? instancePath[instancePath.length - 1]
		: "Folder";
}

export class InstanceReference {
	private static readonly GAME_PREFIX = /^game[./]/;
	private static readonly QUOTED = /'([^']+)'/;
	private static readonly COLON_LINE = /^[^:]*:(\d+)/;
	private static readonly LINE_AFTER_QUOTE = /^[\s,(]*line\s+(\d+)/i;
	private static readonly PLAYER_COPY =
		/^Players([./])[^./]+[./](PlayerScripts|PlayerGui|Backpack)(?=[./]|$)/;
	private static readonly CHARACTER_SCRIPTS = [
		"StarterPlayer",
		"StarterCharacterScripts",
	];
	private static readonly STARTER_OF: Readonly<Record<string, string[]>> = {
		PlayerScripts: ["StarterPlayer", "StarterPlayerScripts"],
		PlayerGui: ["StarterGui"],
		Backpack: ["StarterPack"],
	};

	private constructor(
		readonly text: string,
		readonly separator: "." | "/",
		readonly line?: number
	) {}

	get namesScript(): boolean {
		return this.line !== undefined;
	}

	get withoutLine(): InstanceReference {
		return new InstanceReference(this.text, this.separator);
	}

	static parse(input: string): InstanceReference | undefined {
		const quote = InstanceReference.QUOTED.exec(input);
		const unquoted = input
			.trim()
			.replace(InstanceReference.GAME_PREFIX, "");
		const text = (quote?.[1] ?? input)
			.trim()
			.replace(InstanceReference.GAME_PREFIX, "")
			.split(":")[0]
			.replace(/[./]+$/, "")
			.replace(InstanceReference.PLAYER_COPY, (_, separator, container) =>
				InstanceReference.STARTER_OF[container].join(separator)
			);
		const separator = text.includes("/") ? "/" : ".";
		const [service] = text.split(separator);
		const line = quote
			? InstanceReference.LINE_AFTER_QUOTE.exec(
					input.slice(quote.index + quote[0].length)
				)?.[1]
			: InstanceReference.COLON_LINE.exec(unquoted)?.[1];
		return isSupportedService(service)
			? new InstanceReference(
					text,
					separator,
					line === undefined ? undefined : Number(line)
				)
			: undefined;
	}

	get service(): string {
		return this.text.split(this.separator)[0];
	}

	get characterScript(): InstanceReference | undefined {
		const [service, , ...names] = this.text.split(this.separator);
		if (service !== "Workspace" || names.length === 0) return undefined;
		return new InstanceReference(
			[...InstanceReference.CHARACTER_SCRIPTS, ...names].join(
				this.separator
			),
			this.separator,
			this.line
		);
	}

	contains(instancePath: readonly string[]): boolean {
		const key = instancePath.join(this.separator);
		return (
			key === this.text ||
			(!this.namesScript && key.startsWith(this.text + this.separator))
		);
	}
}

const INSTANCE_SEPARATOR = "/";

export function instanceKey(instancePath: readonly string[]): string {
	return instancePath.join(INSTANCE_SEPARATOR);
}

export class InstanceMap<V> implements Iterable<[readonly string[], V]> {
	private readonly entries = new Map<
		string,
		{ readonly path: readonly string[]; value: V }
	>();

	get(instancePath: readonly string[]): V | undefined {
		return this.entries.get(instanceKey(instancePath))?.value;
	}

	set(instancePath: readonly string[], value: V): this {
		const key = instanceKey(instancePath);
		const existing = this.entries.get(key);
		if (existing) existing.value = value;
		else this.entries.set(key, { path: instancePath, value });
		return this;
	}

	*values(): IterableIterator<V> {
		for (const { value } of this.entries.values()) yield value;
	}

	*[Symbol.iterator](): IterableIterator<[readonly string[], V]> {
		for (const { path, value } of this.entries.values())
			yield [path, value];
	}
}
