import { UsageError } from "../../base/errors.js";
import { IpAddress } from "../../base/ip-address.js";
import { samePath, shownFrom } from "../../base/path.js";
import { Result, err, ok } from "../../base/result.js";
import { commandWith, quotedCommand, shellWord } from "../../base/strings.js";
import {
	Diagnostic,
	errorDiagnostic,
} from "../../platform/diagnostics/diagnostic.js";
import { ProcessService } from "../../platform/process/process-service.js";
import { ConfigService } from "../config/config-service.js";
import { ResolvedConfig } from "../config/resolved-config.js";
import { RojoServer, ServerInfo } from "../runner/rojo-server.js";
import { ServeFlags } from "../runner/serve-flags.js";
import { ServeAddress } from "./serve.js";
import { ServeTarget } from "./serve-service.js";
import { ServerProbe } from "./server-probe.js";
import { ServerRecord, ServerRecords } from "./server-records.js";

const FREE_PORT_SEARCH = 20;

type RecordStanding = "ours" | "orphan" | "stale" | "unowned";

export type PortHolder =
	| { readonly kind: "free" }
	| { readonly kind: "taken" }
	| {
			readonly kind: "foreign";
			readonly info: ServerInfo;
			readonly record?: ServerRecord;
	  }
	| { readonly kind: "pending"; readonly info: ServerInfo }
	| {
			readonly kind: RecordStanding;
			readonly info: ServerInfo;
			readonly record: ServerRecord;
	  };

/**
 * Whether serving is refused while `holder` holds the port. A stale or unowned
 * record frees nothing: the real Rojo can outlive the shim the record names.
 */
export function refuses(holder: PortHolder): boolean {
	switch (holder.kind) {
		case "taken":
		case "foreign":
		case "pending":
		case "stale":
		case "unowned":
			return true;
		case "free":
		case "ours":
		case "orphan":
			return false;
	}
}

export class ServePorts {
	private readonly host: string | undefined;
	private readonly port: Result<number | undefined, UsageError>;
	private readonly otherArgs: readonly string[];

	constructor(
		private readonly probe: ServerProbe,
		private readonly records: ServerRecords,
		serverArgs: readonly string[],
		private readonly cwd: string,
		@ProcessService private readonly processService: ProcessService,
		@ConfigService private readonly configService: ConfigService
	) {
		this.host = ServeFlags.hostIn(serverArgs);
		this.port = ServeFlags.portIn(serverArgs);
		this.otherArgs = ServeFlags.withoutPort(serverArgs);
	}

	get portError(): UsageError | undefined {
		if (this.host !== undefined && !IpAddress.parse(this.host))
			return new UsageError(
				`Invalid value "${this.host}" for '--address': it is not an IP address.`
			);
		return this.port.isErr() ? this.port.error : undefined;
	}

	async runningServeOf(
		config: ResolvedConfig
	): Promise<ServeTarget | undefined> {
		if (this.port.unwrapOr(undefined) !== undefined) return undefined;
		for (const recorded of await this.records.recordsFor(
			config.projectFile
		)) {
			if (this.standingOf(recorded) !== "ours") continue;
			const target = {
				...this.targetOf(config),
				address: new ServeAddress(recorded.host, recorded.port),
			};
			const holder = await this.classify(target);
			if (holder.kind === "ours")
				return { ...target, servedBy: holder.info };
		}
		return undefined;
	}

	targetOf(config: ResolvedConfig): ServeTarget {
		const { project } = config;
		return {
			config,
			project: config.projectName,
			address: new ServeAddress(
				this.host ?? project?.serveAddress ?? RojoServer.DEFAULT_HOST,
				this.port.unwrapOr(undefined) ??
					project?.servePort ??
					RojoServer.DEFAULT_PORT
			),
		};
	}

	async classify(target: ServeTarget): Promise<PortHolder> {
		const state = await this.probe.probe(target.address);
		if (state.kind !== "serving") return state;
		const { info } = state;
		const record = await this.records.recordOf(target.address, info);
		if (record && samePath(record.projectFile, target.config.projectFile))
			return { kind: this.standingOf(record), info, record };
		if (!record && info.project === target.project)
			return { kind: "pending", info };
		return { kind: "foreign", info, record };
	}

	async check(target: ServeTarget): Promise<Result<ServeTarget, Diagnostic>> {
		const holder = await this.classify(target);
		switch (holder.kind) {
			case "free":
				return ok(target);
			case "taken":
				return err(await this.portTaken(target, undefined, undefined));
			case "foreign":
				return err(
					await this.portTaken(target, holder.info, holder.record)
				);
			case "pending":
			case "stale":
			case "unowned":
				return err(
					await this.portTaken(target, holder.info, undefined)
				);
			case "ours":
				return ok({ ...target, servedBy: holder.info });
			case "orphan":
				return ok({ ...target, orphan: holder.record });
		}
	}

	private standingOf(record: ServerRecord): RecordStanding {
		if (record.owner === undefined) return "unowned";
		if (this.processService.isRunning(record.owner)) return "ours";
		return record.pid !== undefined &&
			this.processService.isRunning(record.pid)
			? "orphan"
			: "stale";
	}

	private async portTaken(
		target: ServeTarget,
		holder: ServerInfo | undefined,
		recorded: ServerRecord | undefined
	): Promise<Diagnostic> {
		const { config, address } = target;
		const by =
			holder && recorded
				? `taken by Rojo serving ${holder.project}, which rogen serve started for ${this.nameOfFile(recorded.configFile ?? recorded.projectFile)}`
				: `held by another process${holder ? ` (Rojo serving ${holder.project})` : ""}`;
		const free = address.isLocal
			? await this.freePortAfter(address)
			: undefined;
		const rest =
			this.otherArgs.length === 0
				? ""
				: ` ${this.otherArgs.map(shellWord).join(" ")}`;
		const serve = `${commandWith("rogen serve", await this.configService.referenceTo(config.file, this.cwd))} --port`;
		const command = `${serve} ${free ?? "<port>"}${rest}`;
		const stop =
			this.port.unwrapOr(undefined) !== undefined
				? "Stop it or"
				: config.project?.servePort === address.port
					? `Stop it, change the servePort in ${this.nameOf(config)}, or`
					: `Stop it, set a servePort in ${this.nameOf(config)}, or`;
		return errorDiagnostic(
			"serve.portTaken",
			{ resource: config.file },
			`Port ${address.port} is ${by}. ${stop} run ${quotedCommand(command)}.`,
			free === undefined
				? []
				: [
						{
							run: { command, cwd: this.cwd },
						},
					]
		);
	}

	private nameOf(config: ResolvedConfig): string {
		return this.nameOfFile(config.file);
	}

	private nameOfFile(file: string): string {
		return shownFrom(this.cwd, file);
	}

	private async freePortAfter(
		address: ServeAddress
	): Promise<number | undefined> {
		for (let offset = 1; offset <= FREE_PORT_SEARCH; offset++) {
			const port = address.port + offset;
			if (port > 65535) return undefined;
			const state = await this.probe.probe(
				new ServeAddress(address.host, port)
			);
			if (state.kind === "free") return port;
		}
		return undefined;
	}
}
