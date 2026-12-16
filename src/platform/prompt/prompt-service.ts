import { Disposable } from "../../base/disposable.js";
import { createDecorator } from "../instantiation/instantiation.js";

export interface PromptChoice<T extends string> {
	readonly value: T;
	readonly label: string;
	readonly hint?: string;
}

export interface PromptDetails {
	readonly id?: string;
	readonly description?: string;
	readonly hint?: string;
}

export interface ConfirmPromptOptions extends PromptDetails {
	readonly message: string;
	readonly initialValue?: boolean;
}

export interface SelectPromptOptions<T extends string> extends PromptDetails {
	readonly message: string;
	readonly choices: readonly PromptChoice<T>[];
	readonly initialValue?: T;
}

/**
 * The keyboard, held between questions: keys pressed meanwhile are dropped
 * rather than left for the next question, and Ctrl+C aborts `cancelled`.
 * Dispose it to let go.
 */
export interface KeyHold extends Disposable {
	readonly cancelled: AbortSignal;
}

export const NullKeyHold: KeyHold = Object.freeze({
	cancelled: new AbortController().signal,
	[Symbol.dispose]: () => {},
});

export interface PromptService {
	readonly _serviceBrand: undefined;
	readonly isInteractive: boolean;
	readonly detailWidth?: number;

	holdKeys(): KeyHold;
	confirm(options: ConfirmPromptOptions): Promise<boolean | undefined>;
	select<T extends string>(
		options: SelectPromptOptions<T>
	): Promise<T | undefined>;
}

export const PromptService = createDecorator<PromptService>("promptService");
