import { stripVTControlCharacters } from "util";
import { AbstractDisposable } from "../../base/disposable.js";
import { Emitter, Event } from "../../base/event.js";

export class VersionCheck extends AbstractDisposable {
	private readonly _onDidPrint = this._register(new Emitter<string>());
	readonly onDidPrint: Event<string> = this._onDidPrint.event;

	private readonly _onDidEnd = this._register(new Emitter<void>());
	readonly onDidEnd: Event<void> = this._onDidEnd.event;

	print(line: string): void {
		const text = stripVTControlCharacters(line).trim();
		if (text) this._onDidPrint.fire(text);
	}

	end(): void {
		this._onDidEnd.fire();
		this[Symbol.dispose]();
	}
}
