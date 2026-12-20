import { DisposableStore } from "../../base/disposable.js";
import { untilShutdown } from "../../platform/commands/commands.js";
import { LifecycleService } from "../../platform/lifecycle/lifecycle-service.js";
import {
	ConfirmPromptOptions,
	PromptService,
	SelectPromptOptions,
} from "../../platform/prompt/prompt-service.js";

export class OpeningPrompts {
	readonly view: PromptService;
	private opening: Promise<boolean> | undefined;

	constructor(
		private readonly open: (signal: AbortSignal) => Promise<void>,
		@PromptService private readonly real: PromptService,
		@LifecycleService private readonly lifecycleService: LifecycleService
	) {
		this.view = {
			_serviceBrand: undefined,
			isInteractive: real.isInteractive,
			detailWidth: real.detailWidth,
			holdKeys: () => real.holdKeys(),
			confirm: async (options: ConfirmPromptOptions) =>
				(await this.afterOpening()) ? real.confirm(options) : undefined,
			select: async <T extends string>(
				options: SelectPromptOptions<T>
			) =>
				(await this.afterOpening()) ? real.select(options) : undefined,
		};
	}

	get opened(): boolean {
		return this.opening !== undefined;
	}

	private afterOpening(): Promise<boolean> {
		return (this.opening ??= this.play());
	}

	private async play(): Promise<boolean> {
		this.real.warm?.();
		const store = new DisposableStore();
		const keys = store.add(this.real.holdKeys());
		const shutdown = untilShutdown(this.lifecycleService, store);
		try {
			await this.open(
				AbortSignal.any([keys.cancelled, keys.pressed, shutdown])
			);
		} finally {
			store[Symbol.dispose]();
		}
		return !keys.cancelled.aborted && !shutdown.aborted;
	}
}
