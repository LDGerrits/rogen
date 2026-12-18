import { Disposable } from "./disposable.js";
import { onUnexpectedError } from "./errors.js";

export interface Task<T> {
	(): T;
}

export class Sequencer {
	private current: Promise<unknown> = Promise.resolve(null);

	queue<T>(promiseTask: Task<Promise<T>>): Promise<T> {
		return (this.current = this.current.then(
			() => promiseTask(),
			() => promiseTask()
		));
	}
}

export class DeferredPromise<T> {
	private completeCallback!: (value: T | Promise<T>) => void;
	private errorCallback!: (err: unknown) => void;

	private _isResolved = false;
	private _isRejected = false;

	public readonly p: Promise<T>;

	constructor() {
		this.p = new Promise<T>((c, e) => {
			this.completeCallback = c;
			this.errorCallback = e;
		});
	}

	public get isSettled(): boolean {
		return this._isResolved || this._isRejected;
	}

	public complete(value: T): void {
		if (this.isSettled) return;
		this._isResolved = true;
		this.completeCallback(value);
	}

	public error(err: unknown): void {
		if (this.isSettled) return;
		this._isRejected = true;
		this.errorCallback(err);
	}
}

export class RunOnceScheduler implements Disposable {
	private timer: ReturnType<typeof setTimeout> | undefined;
	private disposed = false;

	constructor(
		private readonly runner: () => void,
		private readonly delay: number
	) {}

	schedule(delay = this.delay): void {
		this.cancel();
		if (this.disposed) return;
		this.timer = setTimeout(() => {
			this.timer = undefined;
			try {
				this.runner();
			} catch (error) {
				onUnexpectedError(error);
			}
		}, delay);
	}

	cancel(): void {
		clearTimeout(this.timer);
		this.timer = undefined;
	}

	get isScheduled(): boolean {
		return this.timer !== undefined;
	}

	[Symbol.dispose](): void {
		this.disposed = true;
		this.cancel();
	}
}

export function aborted(signal: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (signal.aborted) resolve();
		else signal.addEventListener("abort", () => resolve(), { once: true });
	});
}

export function timeout(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (signal?.aborted) {
			resolve();
			return;
		}
		const done = () => {
			clearTimeout(timer);
			signal?.removeEventListener("abort", done);
			resolve();
		};
		const timer = setTimeout(done, ms);
		signal?.addEventListener("abort", done);
	});
}

/** Answers `undefined` when the promise has not settled by then. */
export function raceTimeout<T>(
	promise: Promise<T>,
	ms: number
): Promise<T | undefined> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => resolve(undefined), ms);
		timer.unref();
		promise.then(
			(value) => {
				clearTimeout(timer);
				resolve(value);
			},
			(error: unknown) => {
				clearTimeout(timer);
				reject(error);
			}
		);
	});
}
