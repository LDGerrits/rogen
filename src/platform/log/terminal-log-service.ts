import * as clack from "@clack/prompts";
import { Writable } from "stream";
import { stripVTControlCharacters } from "util";
import { defanged, wrappedWords } from "../../base/strings.js";
import {
	AbstractLogService,
	LogKind,
	LogServiceOptions,
} from "./abstract-log-service.js";
import { LogWait, OutputStream } from "./log-service.js";
import { TerminalSplash } from "./terminal-splash.js";
import { exitCodeOfSignal } from "../lifecycle/lifecycle-service.js";

/** Long enough that a wait which ends at once never flickers. */
export const TERMINAL_WAIT_MS = 300;

const ERASE_LINE = "\r\x1b[2K";
const HIDE_CURSOR = "\x1b[?25l";
const SHOW_CURSOR = "\x1b[?25h";
const ERASE_DOWN = "\x1b[J";

export const SPLASH_FRAMES = 16;
export const SPLASH_FRAME_MS = 40;

const SPLASH_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
const CTRL_C = 3;

const FRAME_WIDTH = "│  ".length;

/**
 * Keeps keys pressed during the sweep from echoing into the art or answering
 * the first question: a raw terminal neither echoes nor turns Ctrl-C into
 * SIGINT, so Ctrl-C is noted here instead.
 */
class HeldKeys {
	interrupted = false;
	private onData?: (data: Buffer) => void;

	constructor() {
		const { stdin } = process;
		if (!stdin.isTTY || stdin.isRaw) return;
		this.onData = (data) => {
			if (data.includes(CTRL_C)) this.interrupted = true;
		};
		stdin.setRawMode(true);
		stdin.on("data", this.onData);
	}

	release(): void {
		if (!this.onData) return;
		const { stdin } = process;
		stdin.off("data", this.onData);
		this.onData = undefined;
		stdin.setRawMode(false);
		stdin.pause();
	}
}

interface Status {
	readonly text: string;
	detail?: string;
	shown: boolean;
}

class Uncoloured extends Writable {
	constructor(private readonly stream: NodeJS.WriteStream) {
		super();
	}

	override _write(
		chunk: unknown,
		_encoding: BufferEncoding,
		done: (error?: Error | null) => void
	): void {
		this.stream.write(stripVTControlCharacters(String(chunk)));
		done();
	}
}

export class TerminalLogService extends AbstractLogService {
	declare readonly _serviceBrand: undefined;

	protected readonly drawsFrame = true;

	private readonly symbols: Readonly<
		Record<"success" | "warning" | "error", string>
	>;
	private readonly outputs: Readonly<Record<OutputStream, Writable>>;
	private readonly color: boolean;
	private status?: Status;

	constructor(options: LogServiceOptions = {}) {
		super(options);
		this.color = Boolean(options.color);
		this.symbols = {
			success: this.style("green", "✔"),
			warning: this.style("yellow", "▲"),
			error: this.style("red", "■"),
		};
		this.outputs = options.color
			? { stdout: process.stdout, stderr: process.stderr }
			: {
					stdout: new Uncoloured(process.stdout),
					stderr: new Uncoloured(process.stderr),
				};
	}

	protected override async drawSplash(art: string): Promise<void> {
		const stream =
			this.ownLines === "stderr" ? process.stderr : process.stdout;
		const splash = new TerminalSplash(art);
		if (!stream.isTTY || !splash.fits(stream.columns, stream.rows)) return;
		const colorDepth = this.color ? stream.getColorDepth() : 1;
		if (colorDepth < 8) {
			stream.write(`\n${this.style("cyan", art)}\n\n`);
			return;
		}
		const rewind = `${"\x1b[A".repeat(splash.height - 1)}\r`;
		const fits = () => splash.fits(stream.columns, stream.rows);
		const keys = new HeldKeys();
		const restore = () => {
			keys.release();
			stream.write(SHOW_CURSOR);
		};
		const onSignal = (signal: NodeJS.Signals) => {
			restore();
			process.exit(exitCodeOfSignal(signal));
		};
		process.once("exit", restore);
		for (const signal of SPLASH_SIGNALS) process.once(signal, onSignal);
		try {
			stream.write(`\n${HIDE_CURSOR}`);
			for (
				let frame = 1;
				frame <= SPLASH_FRAMES && !keys.interrupted && fits();
				frame++
			) {
				const progress = frame / (SPLASH_FRAMES + 1);
				stream.write(`${splash.frame(colorDepth, progress)}${rewind}`);
				await new Promise((resolve) =>
					setTimeout(resolve, SPLASH_FRAME_MS)
				);
			}
			stream.write(
				fits() ? `${splash.frame(colorDepth)}\n\n` : ERASE_DOWN
			);
		} finally {
			restore();
			process.off("exit", restore);
			for (const signal of SPLASH_SIGNALS) process.off(signal, onSignal);
		}
		if (keys.interrupted) process.exit(exitCodeOfSignal("SIGINT"));
	}

	protected override waitFor(text: string): LogWait {
		if (!process.stderr.isTTY) return super.waitFor(text);
		const status: Status = { text, shown: false };
		this.status = status;
		const timer = setTimeout(() => {
			status.shown = true;
			this.draw(status);
		}, TERMINAL_WAIT_MS);
		return {
			detail: (line) => {
				status.detail = line;
				if (status.shown) this.draw(status);
			},
			[Symbol.dispose]: () => {
				clearTimeout(timer);
				if (this.status !== status) return;
				this.status = undefined;
				if (status.shown) process.stderr.write(ERASE_LINE);
			},
		};
	}

	private draw({ text, detail }: Status): void {
		const line = defanged(
			detail === undefined ? text : `${text} · ${detail}`
		);
		const width = Math.max((process.stderr.columns || 80) - 1, 1);
		const fitted =
			line.length > width ? `${line.slice(0, width - 1)}…` : line;
		process.stderr.write(`${ERASE_LINE}${this.style("dim", fitted)}`);
	}

	protected write(kind: LogKind, stream: OutputStream, text: string): void {
		const { status } = this;
		if (!status?.shown) return this.writeLine(kind, stream, text);
		process.stderr.write(ERASE_LINE);
		this.writeLine(kind, stream, text);
		this.draw(status);
	}

	private writeLine(kind: LogKind, stream: OutputStream, text: string): void {
		const line = stream === "stderr" ? console.error : console.info;
		const output = this.outputs[stream];
		switch (kind) {
			case "result":
			case "annotation":
				line(text);
				return;
			case "note":
			case "notice":
				line(this.style("dim", text));
				return;
			case "intro":
				clack.intro(text, { output });
				return;
			case "step":
				clack.log.step(text, { output });
				return;
		}
		if (!this.framed) return this.writeUnframed(kind, line, text);
		const { symbols } = this;
		const nested = (message: string, symbol?: string) =>
			clack.log.message(this.fitted(stream, message, symbol), {
				spacing: 0,
				output,
			});
		switch (kind) {
			case "outro":
				clack.outro(text, { output });
				break;
			case "success":
				nested(text, symbols.success);
				break;
			case "warn":
			case "diagnosticWarning":
				nested(text, symbols.warning);
				break;
			case "error":
			case "diagnosticError":
				nested(text, symbols.error);
				break;
			case "debug":
			case "trace":
				nested(this.style("dim", text));
				break;
			default:
				nested(text);
		}
	}

	private fitted(
		stream: OutputStream,
		message: string,
		symbol?: string
	): string {
		const { columns } =
			stream === "stderr" ? process.stderr : process.stdout;
		const under = symbol ? "  " : "";
		return message
			.split("\n")
			.flatMap((line, at) => {
				const own = /^ */.exec(line)![0];
				const lead = at === 0 ? `${under}${own}` : own;
				const first = at === 0 && symbol ? `${symbol} ${own}` : lead;
				return (
					columns
						? wrappedWords(
								line.slice(own.length),
								columns - FRAME_WIDTH - lead.length
							)
						: [line.slice(own.length)]
				).map((row, index) => `${index === 0 ? first : lead}${row}`);
			})
			.join("\n");
	}

	private writeUnframed(
		kind: LogKind,
		line: (text: string) => void,
		text: string
	): void {
		switch (kind) {
			case "debug":
			case "trace":
				line(this.style("dim", text));
				break;
			case "warn":
			case "diagnosticWarning":
				line(`${this.symbols.warning} ${text}`);
				break;
			case "error":
			case "diagnosticError":
				line(`${this.symbols.error} ${text}`);
				break;
			default:
				line(text);
		}
	}
}
