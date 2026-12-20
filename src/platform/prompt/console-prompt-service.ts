import type { Prompt } from "@clack/core";
import { Readable, Writable } from "stream";
import { wrappedWords } from "../../base/strings.js";
import { Styler, style, unstyled } from "../../base/style.js";
import {
	ConfirmPromptOptions,
	KeyHold,
	NullKeyHold,
	PromptChoice,
	PromptDetails,
	PromptService,
	SelectPromptOptions,
} from "./prompt-service.js";

type State = Prompt<unknown>["state"];

const GUTTER = "│  ".length;
const CTRL_C = 3;

type KeyboardInput = Readable &
	Partial<Pick<NodeJS.ReadStream, "isTTY" | "isRaw" | "setRawMode">>;

/**
 * Loaded when a prompt is shown: the library styles text as it loads, and Node
 * warns about `NO_COLOR` beside `FORCE_COLOR` the first time anything is styled.
 */
async function importClack() {
	return {
		...(await import("@clack/core")),
		...(await import("@clack/prompts")),
	};
}

type Clack = Awaited<ReturnType<typeof importClack>>;

let loading: Promise<Clack> | undefined;
const loadClack = () => (loading ??= importClack());

const choiceText = <T extends string>(
	{ label, hint }: PromptChoice<T>,
	dim: (text: string) => string,
	styleLabel: (label: string) => string = (text) => text
) => `${styleLabel(label)}${hint ? ` ${dim(`(${hint})`)}` : ""}`;

interface Frame {
	readonly state: State;
	readonly message: string;
	readonly details: PromptDetails;
	readonly body: readonly string[];
	readonly answer: string;
}

function drawFrame(
	clack: Clack,
	output: Writable,
	frame: Frame,
	style: Styler
): string {
	const { S_BAR, S_BAR_END, symbol, symbolBar, wrapTextWithPrefix } = clack;
	const dim = (text: string) => style("dim", text);
	const struck = (text: string) => style(["strikethrough", "dim"], text);
	const { state, message, details } = frame;
	const bar = `${symbolBar(state)!}  `;
	const gray = `${style("gray", S_BAR)}  `;
	const wrap = (text: string, prefix: string, first = prefix) =>
		wrapTextWithPrefix(output, text, prefix, first);
	const head = [
		style("gray", S_BAR),
		wrap(message, bar, `${symbol(state)}  `),
	];

	if (state === "submit") {
		return [...head, wrap(dim(frame.answer), gray)].join("\n");
	}
	if (state === "cancel") {
		return [
			...head,
			...(frame.answer ? [wrap(struck(frame.answer), gray)] : []),
			style("gray", S_BAR),
		].join("\n");
	}

	const { columns } = output as { columns?: number };
	const fit = (line: string) => {
		if (!columns) return [line];
		const own = /^ */.exec(line)![0];
		return wrappedWords(
			line.slice(own.length),
			columns - GUTTER - own.length
		).map((row) => `${own}${row}`);
	};
	const detailLines = [details.description, details.hint]
		.filter((text): text is string => text !== undefined)
		.flatMap((text) => text.split("\n"))
		.flatMap(fit)
		.map((line) => wrap(dim(line), bar));
	return `${[
		...head,
		...detailLines,
		...frame.body.map((line) => `${bar}${line}`),
		style("cyan", S_BAR_END),
	].join("\n")}\n`;
}

interface PromptStreams {
	readonly input?: Readable;
	readonly output?: Writable;
}

interface PromptSession extends PromptStreams {
	readonly interactive: boolean;
	readonly color: boolean;
}

export class ConsolePromptService implements PromptService {
	declare readonly _serviceBrand: undefined;

	readonly isInteractive: boolean;
	private readonly streams: Required<PromptStreams>;
	private readonly style: Styler;

	constructor({
		input = process.stdin,
		output = process.stdout,
		interactive,
		color,
	}: PromptSession) {
		this.streams = { input, output };
		this.isInteractive = interactive;
		this.style = color ? style : unstyled;
	}

	get detailWidth(): number | undefined {
		const { columns } = this.streams.output as { columns?: number };
		return columns ? columns - GUTTER : undefined;
	}

	warm(): void {
		void loadClack();
	}

	// A terminal in raw mode neither echoes keys nor turns Ctrl+C into SIGINT.
	holdKeys(): KeyHold {
		const input: KeyboardInput = this.streams.input;
		const { setRawMode } = input;
		if (!this.isInteractive || !input.isTTY || input.isRaw || !setRawMode)
			return NullKeyHold;
		const cancelled = new AbortController();
		const pressed = new AbortController();
		const onData = (data: Buffer) => {
			if (data.includes(CTRL_C)) cancelled.abort();
			else pressed.abort();
		};
		setRawMode.call(input, true);
		input.on("data", onData);
		return {
			cancelled: cancelled.signal,
			pressed: pressed.signal,
			[Symbol.dispose]: () => {
				input.off("data", onData);
				setRawMode.call(input, false);
				input.pause();
			},
		};
	}

	// The prompt library never settles when the input ends or Ctrl+D closes it.
	private async untilEndOfInput<T>(
		ask: (signal: AbortSignal) => Promise<T>
	): Promise<T> {
		const ended = new AbortController();
		const { input } = this.streams;
		const stop = () => ended.abort();
		const onKey = (_: unknown, key?: { name?: string; ctrl?: boolean }) => {
			if (key?.ctrl && key.name === "d") stop();
		};
		input.on("keypress", onKey);
		input.once("end", stop);
		try {
			return await ask(ended.signal);
		} finally {
			input.off("keypress", onKey);
			input.off("end", stop);
		}
	}

	async confirm(options: ConfirmPromptOptions): Promise<boolean | undefined> {
		const clack = await loadClack();
		const { ConfirmPrompt, isCancel, S_RADIO_ACTIVE, S_RADIO_INACTIVE } =
			clack;
		const { output } = this.streams;
		const { style } = this;
		const dim = (text: string) => style("dim", text);
		const [yes, no] = ["Yes", "No"];
		const answer = await this.untilEndOfInput((signal) =>
			new ConfirmPrompt({
				...this.streams,
				signal,
				active: yes,
				inactive: no,
				initialValue: options.initialValue ?? true,
				render() {
					const radio = (on: boolean, label: string) =>
						on
							? `${style("green", S_RADIO_ACTIVE)} ${label}`
							: `${dim(S_RADIO_INACTIVE)} ${dim(label)}`;
					return drawFrame(
						clack,
						output,
						{
							state: this.state,
							message: options.message,
							details: options,
							body: [
								`${radio(Boolean(this.value), yes)} ${dim("/")} ${radio(!this.value, no)}`,
							],
							answer: this.value ? yes : no,
						},
						style
					);
				},
			}).prompt()
		);
		return isCancel(answer) ? undefined : answer;
	}

	async select<T extends string>(
		options: SelectPromptOptions<T>
	): Promise<T | undefined> {
		const clack = await loadClack();
		const {
			S_RADIO_ACTIVE,
			S_RADIO_INACTIVE,
			SelectPrompt,
			isCancel,
			limitOptions,
		} = clack;
		const { output } = this.streams;
		const { style } = this;
		const dim = (text: string) => style("dim", text);
		const answer = await this.untilEndOfInput((signal) =>
			new SelectPrompt<PromptChoice<T>>({
				...this.streams,
				signal,
				options: [...options.choices],
				initialValue: options.initialValue,
				render() {
					const rows = limitOptions({
						output,
						cursor: this.cursor,
						options: this.options,
						style: (choice, active) =>
							active
								? `${style("green", S_RADIO_ACTIVE)} ${choiceText(choice, dim)}`
								: `${dim(S_RADIO_INACTIVE)} ${choiceText(choice, dim, dim)}`,
					});
					return drawFrame(
						clack,
						output,
						{
							state: this.state,
							message: options.message,
							details: options,
							body: rows,
							answer: this.options[this.cursor]?.label ?? "",
						},
						style
					);
				},
			}).prompt()
		);
		return isCancel(answer) ? undefined : (answer as T);
	}
}
