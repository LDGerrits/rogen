import { DisposableStore } from "../../base/disposable.js";
import { untilShutdown } from "../../platform/commands/commands.js";
import { LifecycleService } from "../../platform/lifecycle/lifecycle-service.js";
import {
	ConfirmPromptOptions,
	KeyHold,
	PromptService,
	SelectPromptOptions,
} from "../../platform/prompt/prompt-service.js";

export class OpeningPrompts implements PromptService {
	declare readonly _serviceBrand: undefined;
	private opening: Promise<boolean> | undefined;

	constructor(
		private readonly open: (signal: AbortSignal) => Promise<void>,
		@PromptService private readonly real: PromptService,
		@LifecycleService private readonly lifecycleService: LifecycleService
	) {}

	get opened(): boolean {
		return this.opening !== undefined;
	}

	get isInteractive(): boolean {
		return this.real.isInteractive;
	}

	get detailWidth(): number | undefined {
		return this.real.detailWidth;
	}

	holdKeys(): KeyHold {
		return this.real.holdKeys();
	}

	async confirm(options: ConfirmPromptOptions): Promise<boolean | undefined> {
		return (await this.afterOpening())
			? this.real.confirm(options)
			: undefined;
	}

	async select<T extends string>(
		options: SelectPromptOptions<T>
	): Promise<T | undefined> {
		return (await this.afterOpening())
			? this.real.select(options)
			: undefined;
	}

	private afterOpening(): Promise<boolean> {
		return (this.opening ??= this.play());
	}

	private async play(): Promise<boolean> {
		const store = new DisposableStore();
		const keys = store.add(this.real.holdKeys());
		const shutdown = untilShutdown(this.lifecycleService, store);
		try {
			await this.open(AbortSignal.any([keys.cancelled, shutdown]));
		} finally {
			store[Symbol.dispose]();
		}
		return !keys.cancelled.aborted && !shutdown.aborted;
	}
}
