import { Diagnostic } from "../diagnostics/diagnostic.js";
import {
	DiagnosticsPresentation,
	LogService,
	LogWait,
	NullLogWait,
} from "./log-service.js";

export class NullLogService implements LogService {
	declare readonly _serviceBrand: undefined;

	error(_message: string | Error, ..._args: unknown[]): void {}
	warn(_message: string, ..._args: unknown[]): void {}
	info(_message: string, ..._args: unknown[]): void {}
	debug(_message: string, ..._args: unknown[]): void {}
	trace(_message: string, ..._args: unknown[]): void {}
	result(_text: string): void {}
	markdown(_text: string): void {}
	note(_text: string): void {}
	notice(_text: string): void {}
	async splash(_art: string, _signal?: AbortSignal): Promise<void> {}
	intro(_title: string): void {}
	step(_title: string): void {}
	success(_message: string): void {}
	outro(_message: string): void {}
	closeFrame(_message: string): void {}
	wait(_text: string): LogWait {
		return NullLogWait;
	}
	annotate(_found: readonly Diagnostic[]): void {}
	diagnosticText(_diagnostic: Diagnostic, _withResource: boolean): string {
		return "";
	}
	diagnostics(
		_found: readonly Diagnostic[],
		_how?: DiagnosticsPresentation
	): void {}
	failure(_error: Error, _command?: string): void {}
	crash(_error: unknown): void {}
}
