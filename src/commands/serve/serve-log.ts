import { configPath } from "../../platform/config/config-path.js";
import {
	ServeChangeEvent,
	ServePlan,
	ServedTarget,
	ServeTarget,
	ServerConnectionEvent,
	ServerOutputEvent,
	ServerExitEvent,
	ServerReadyEvent,
	ServerRestartEvent,
	isServed,
} from "../../domain/serve/serve-service.js";
import { RojoServer, ServerInfo } from "../../domain/runner/rojo-server.js";
import { WatchUpdate } from "../../domain/watch/watch-service.js";
import { InstantiationService } from "../../platform/instantiation/instantiation-service.js";
import { LogService } from "../../platform/log/log-service.js";
import { ProcessExit } from "../../platform/process/process-service.js";
import { OutputShape } from "../../platform/output/output-shape.js";
import {
	agentRulesLineShape,
	watchLineShapes,
} from "../write/write-document.js";
import { messageRelativeTo } from "../../platform/diagnostics/diagnostic.js";
import { reportRojo } from "../write/report-rojo.js";
import { severityJson } from "../write/rojo-entry.js";
import { WatchJsonLog, WatchLog } from "../write/watch-log.js";
import {
	diagnosticShape,
	diagnosticToJson,
	diagnosticsJson,
} from "../../platform/diagnostics/diagnostic-json.js";

const S = OutputShape;

const serverEventFields = { config: S.string };

const connectionFields = {
	...serverEventFields,
	project: S.string,
	port: S.integer,
};

export const serveLineShape = S.union(
	agentRulesLineShape,
	watchLineShapes.write,
	watchLineShapes.notice,
	watchLineShapes.error,
	watchLineShapes.diagnostics,
	S.object({
		serving: S.object({
			...serverEventFields,
			version: S.string,
			project: S.string,
			host: S.string,
			port: S.integer,
			session: S.optional(S.string),
			reportsConnections: S.boolean,
			alreadyRunning: S.optional(S.boolean),
		}),
	}),
	S.object({
		restarted: S.object({
			...serverEventFields,
			version: S.string,
			project: S.string,
			host: S.string,
			port: S.integer,
			session: S.optional(S.string),
			code: S.nullable(S.integer),
		}),
	}),
	S.object({
		connected: S.object({ ...connectionFields, clients: S.integer }),
	}),
	S.object({
		disconnected: S.object({ ...connectionFields, clients: S.integer }),
	}),
	S.object({
		output: S.object({
			...serverEventFields,
			severity: S.enum("error", "warning", "info"),
			message: S.string,
			details: S.optional(S.array(S.string)),
		}),
	}),
	S.object({
		refused: S.object({
			...serverEventFields,
			diagnostics: S.array(diagnosticShape),
		}),
	}),
	S.object({
		orphan: S.object({
			...serverEventFields,
			pid: S.integer,
			owner: S.optional(S.integer),
			ended: S.boolean,
			error: S.optional(S.string),
		}),
	}),
	S.object({
		stopped: S.object({
			...serverEventFields,
			reason: S.enum(
				"exited",
				"crashed",
				"removed",
				"moved",
				"restarted",
				"shutdown"
			),
			code: S.optional(S.nullable(S.integer)),
			signal: S.optional(S.nullable(S.string)),
		}),
	})
);

const serverOf = (info: ServerInfo) => `Rojo ${info.version}`;

export interface ServeReporter {
	begin(): void;
	update(update: WatchUpdate): void;
	serving(serving: ServerReadyEvent): void;
	restarted(restart: ServerRestartEvent): void;
	said(said: ServerOutputEvent): void;
	connection(change: ServerConnectionEvent): void;
	stopped(stop: ServerExitEvent): void;
	changed(change: ServeChangeEvent): void;
	shutdown(target: ServeTarget | undefined): void;
	error(error: Error): void;
	abort(error: Error): void;
	end(message: string): void;
}

const RETIRED_BECAUSE = {
	removed: "its config is gone",
	moved: "its address changed",
	restarted:
		"it no longer ignores a path, which Rojo only drops on a restart",
} as const;

export class ServeLog implements ServeReporter {
	private readonly watchLog: WatchLog;

	constructor(
		private readonly cwd: string,
		private readonly plan: ServePlan,
		@LogService private readonly logService: LogService,
		@InstantiationService instantiationService: InstantiationService
	) {
		this.watchLog = instantiationService.createInstance(
			WatchLog,
			cwd,
			"serve"
		);
	}

	begin(): void {
		const { plan } = this;
		const { selection } = plan;
		this.watchLog.begin(selection.configs, selection.home);
		if (isServed(plan.target)) this.running(plan.target);
	}

	update(update: WatchUpdate): void {
		this.watchLog.update(update);
	}

	serving({ target, info }: ServerReadyEvent): void {
		const { label } = target.config;
		this.logService.success(
			`Serving ${label} at ${target.address.asInRojoBanner} · ${target.address.url}\n  In Studio, press Connect in the Rojo plugin.`
		);
		this.logService.debug(
			`${serverOf(info)} serves ${label}${info.session ? ` (session ${info.session})` : ""}.`
		);
	}

	restarted({ target }: ServerRestartEvent): void {
		this.logService.info(
			`Rojo crashed, so Rogen restarted it on ${target.address.asInRojoBanner}.\n  In Studio, press Connect in the Rojo plugin.`
		);
	}

	said(said: ServerOutputEvent): void {
		reportRojo(this.logService, [said.message], this.cwd);
	}

	connection({ target, opened, clients }: ServerConnectionEvent): void {
		const label = this.nameOf(target);
		this.logService.info(
			opened
				? `Studio connected to ${label}${clients > 1 ? ` (${clients} connected)` : ""}.`
				: `Studio disconnected from ${label}${clients > 0 ? `, ${clients} still connected` : ""}.`
		);
	}

	stopped(stop: ServerExitEvent): void {
		switch (stop.kind) {
			case "served-elsewhere":
				this.running({ ...stop.target, servedBy: stop.servedBy });
				return;
			case "stopped":
				this.logService.info(
					`Rojo stopped serving ${stop.target.config.label}.`
				);
				return;
			case "interrupted":
				return;
			case "crashed":
			case "failed":
				this.logService.diagnostics([stop.failure]);
		}
	}

	changed(change: ServeChangeEvent): void {
		const { target } = change;
		const label = this.nameOf(target);
		switch (change.kind) {
			case "servedElsewhere":
				this.running(change.target);
				return;
			case "refused":
				this.logService.diagnostics([change.diagnostic]);
				return;
			case "retired":
				this.logService.info(
					`Stopped serving ${label}${change.reason === "moved" ? ` at ${target.address.asInRojoBanner}` : ""}: ${RETIRED_BECAUSE[change.reason]}.`
				);
				return;
			case "orphan": {
				const left = `the Rojo (process ${change.pid}) that a rogen serve${change.owner === undefined ? "" : ` (process ${change.owner})`} left running`;
				if (change.error)
					this.logService.warn(
						`Couldn't end ${left}: ${change.error}`
					);
				else
					this.logService.info(
						`Ended ${left} when it stopped without ending it.`
					);
			}
		}
	}

	shutdown(): void {}

	error(error: Error): void {
		this.watchLog.error(error);
	}

	abort(error: Error): void {
		this.watchLog.error(error);
		this.logService.closeFrame("serve failed.");
	}

	end(message: string): void {
		this.watchLog.end(message);
	}

	private nameOf(target: ServeTarget): string {
		return configPath(this.cwd, target.config.file);
	}

	private running(target: ServedTarget): void {
		const { servedBy: info } = target;
		this.logService.info(
			`${this.nameOf(target)} is already served at ${target.address.asInRojoBanner} by another rogen serve (${serverOf(info)}).`
		);
		this.logService.debug(
			`${serverOf(info)} serves ${info.project}${info.session ? ` (session ${info.session})` : ""}.`
		);
	}
}

export class ServeJsonLog implements ServeReporter {
	private readonly watchLog: WatchJsonLog;

	constructor(
		private readonly cwd: string,
		private readonly plan: ServePlan,
		@LogService private readonly logService: LogService,
		@InstantiationService instantiationService: InstantiationService
	) {
		this.watchLog = instantiationService.createInstance(WatchJsonLog, cwd);
	}

	begin(): void {
		if (isServed(this.plan.target)) this.running(this.plan.target);
	}

	update(update: WatchUpdate): void {
		this.watchLog.update(update);
	}

	serving({ target, info }: ServerReadyEvent): void {
		this.line({ serving: this.servingJson(target, info, false) });
	}

	restarted({ target, info, exit }: ServerRestartEvent): void {
		this.line({
			restarted: {
				...this.runningServerJson(target, info),
				code: exit.code,
			},
		});
	}

	said(said: ServerOutputEvent): void {
		const { target, message } = said;
		if (message.severity === "noise") {
			this.logService.debug(`Rojo: ${message.text}`);
			return;
		}
		this.line({
			output: {
				...this.serverFields(target),
				severity: severityJson(message.severity),
				message: messageRelativeTo(message.text, this.cwd),
				...(message.details && {
					details: message.details.map((detail) =>
						messageRelativeTo(detail, this.cwd)
					),
				}),
			},
		});
	}

	connection({ target, opened, clients }: ServerConnectionEvent): void {
		this.line({
			[opened ? "connected" : "disconnected"]: {
				...this.serverFields(target),
				project: target.project,
				port: target.address.port,
				clients,
			},
		});
	}

	stopped(stop: ServerExitEvent): void {
		const { target } = stop;
		if (stop.kind === "served-elsewhere") {
			this.running({ ...target, servedBy: stop.servedBy });
			return;
		}
		const reason = stop.kind === "crashed" ? "crashed" : "exited";
		this.line({ stopped: this.exitedJson(target, reason, stop.exit) });
		if ("failure" in stop)
			this.line(diagnosticsJson([stop.failure], this.cwd));
	}

	changed(change: ServeChangeEvent): void {
		const { target } = change;
		switch (change.kind) {
			case "servedElsewhere":
				this.running(change.target);
				return;
			case "refused":
				this.line({
					refused: {
						...this.serverFields(target),
						diagnostics: [
							diagnosticToJson(change.diagnostic, this.cwd),
						],
					},
				});
				return;
			case "retired":
				this.line({ stopped: this.stoppedJson(target, change.reason) });
				return;
			case "orphan":
				this.line({
					orphan: {
						...this.serverFields(target),
						pid: change.pid,
						...(change.owner !== undefined && {
							owner: change.owner,
						}),
						ended: change.error === undefined,
						...(change.error !== undefined && {
							error: change.error,
						}),
					},
				});
		}
	}

	shutdown(target: ServeTarget | undefined): void {
		if (target)
			this.line({ stopped: this.stoppedJson(target, "shutdown") });
	}

	error(error: Error): void {
		this.watchLog.error(error);
	}

	abort(error: Error): void {
		this.watchLog.error(error);
	}

	end(): void {}

	private running(target: ServedTarget): void {
		this.line({
			serving: this.servingJson(target, target.servedBy, true),
		});
	}

	private exitedJson(
		target: ServeTarget,
		reason: "exited" | "crashed",
		exit: ProcessExit
	): Record<string, unknown> {
		return this.stoppedJson(target, reason, {
			code: exit.code,
			signal: exit.signal,
		});
	}

	private stoppedJson(
		target: ServeTarget,
		reason: string,
		extra: Record<string, unknown> = {}
	): Record<string, unknown> {
		return {
			...this.serverFields(target),
			reason,
			...extra,
		};
	}

	private serverFields(target: ServeTarget): { config: string } {
		return { config: configPath(this.cwd, target.config.file) };
	}

	private runningServerJson(
		target: ServeTarget,
		info: ServerInfo
	): Record<string, unknown> {
		return {
			...this.serverFields(target),
			version: info.version,
			project: info.project,
			host: target.address.host,
			port: target.address.port,
			...(info.session && { session: info.session }),
		};
	}

	private servingJson(
		target: ServeTarget,
		info: ServerInfo,
		alreadyRunning: boolean
	): Record<string, unknown> {
		return {
			...this.runningServerJson(target, info),
			reportsConnections:
				!alreadyRunning && RojoServer.reportsConnections(info.version),
			...(alreadyRunning && { alreadyRunning }),
		};
	}

	private line(value: unknown): void {
		this.watchLog.line(value);
	}
}
