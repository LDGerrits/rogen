import { Disposable } from "../../base/disposable.js";
import { Diagnostic } from "../diagnostics/diagnostic.js";
import { createDecorator } from "../instantiation/instantiation.js";

export enum LogLevel {
	Off = 0,
	Error = 1,
	Warn = 2,
	Info = 3,
	Debug = 4,
	Trace = 5,
}

export type OutputStream = "stdout" | "stderr";

export interface DiagnosticsPresentation {
	readonly present?: (found: readonly Diagnostic[]) => readonly Diagnostic[];
	readonly asResult?: true;
}

/** Something the user waits on, shown while it lasts; dispose it when it ends. */
export interface LogWait extends Disposable {
	/** A line the awaited program printed, shown with the wait. */
	detail(text: string): void;
}

export const NullLogWait: LogWait = Object.freeze({
	detail: () => {},
	[Symbol.dispose]: () => {},
});

export interface LogService {
	readonly _serviceBrand: undefined;

	error(message: string | Error, ...args: unknown[]): void;
	warn(message: string, ...args: unknown[]): void;
	info(message: string, ...args: unknown[]): void;
	debug(message: string, ...args: unknown[]): void;
	trace(message: string, ...args: unknown[]): void;

	result(text: string): void;
	note(text: string): void;
	notice(text: string): void;
	/**
	 * Shows art above a command's frame. Only a terminal draws it, and lights
	 * it up where it has colours; aborting `signal` cuts the light short.
	 */
	splash(art: string, signal?: AbortSignal): Promise<void>;
	intro(title: string): void;
	step(title: string): void;
	success(message: string): void;
	outro(message: string): void;
	closeFrame(message: string): void;
	wait(text: string): LogWait;
	diagnostics(
		found: readonly Diagnostic[],
		how?: DiagnosticsPresentation
	): void;
	annotate(found: readonly Diagnostic[]): void;
	diagnosticText(diagnostic: Diagnostic, withResource: boolean): string;
	failure(error: Error, command?: string): void;
	crash(error: unknown): void;
}

export const LogService = createDecorator<LogService>("logService");
