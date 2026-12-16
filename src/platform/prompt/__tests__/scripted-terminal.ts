import { PassThrough } from "stream";
import { stripVTControlCharacters } from "util";

export const KEY = {
	enter: "\r",
	up: "\x1b[A",
	down: "\x1b[B",
	ctrlC: "\x03",
	ctrlD: "\x04",
} as const;

export class ScriptedTerminal {
	readonly input = Object.assign(new PassThrough(), {
		isTTY: true,
		setRawMode: (_mode: boolean): void => undefined,
	});
	readonly output = Object.assign(new PassThrough(), { isTTY: true });
	private written = "";

	constructor() {
		this.output.on("data", (chunk: Buffer) => {
			this.written += chunk.toString();
		});
	}

	get raw(): string {
		return this.written;
	}

	get screen(): string {
		return stripVTControlCharacters(this.written);
	}

	async press(...keys: string[]): Promise<void> {
		await new Promise((resolve) => setTimeout(resolve, 20));
		for (const key of keys) {
			this.input.write(key);
			await new Promise((resolve) => setImmediate(resolve));
		}
	}

	[Symbol.dispose](): void {
		this.input.destroy();
		this.output.destroy();
	}
}
