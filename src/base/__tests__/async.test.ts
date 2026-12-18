import { jest } from "@jest/globals";
import {
	DeferredPromise,
	RunOnceScheduler,
	Sequencer,
	aborted,
	raceTimeout,
	timeout,
} from "../async.js";
import { setUnexpectedErrorHandler } from "../errors.js";

describe("Async Utilities", () => {
	describe("Sequencer", () => {
		it("should execute asynchronous tasks in strict sequential order", async () => {
			const sequencer = new Sequencer();
			const executionOrder: number[] = [];

			const task1 = () =>
				new Promise<void>((resolve) => {
					setTimeout(() => {
						executionOrder.push(1);
						resolve();
					}, 20);
				});

			const task2 = () =>
				new Promise<void>((resolve) => {
					setTimeout(() => {
						executionOrder.push(2);
						resolve();
					}, 5);
				});

			const p1 = sequencer.queue(task1);
			const p2 = sequencer.queue(task2);

			await Promise.all([p1, p2]);

			expect(executionOrder).toEqual([1, 2]);
		});

		it("should gracefully recover and process subsequent tasks if a task rejects", async () => {
			const sequencer = new Sequencer();
			let task3Executed = false;

			const task1 = async () => "success 1";
			const task2 = async () => {
				throw new Error("Task 2 failed");
			};
			const task3 = async () => {
				task3Executed = true;
				return "success 3";
			};

			await sequencer.queue(task1);

			await expect(sequencer.queue(task2)).rejects.toThrow(
				"Task 2 failed"
			);

			await sequencer.queue(task3);
			expect(task3Executed).toBe(true);
		});
	});

	describe("DeferredPromise", () => {
		it("should resolve the underlying promise when complete is called", async () => {
			const deferred = new DeferredPromise<string>();

			expect(deferred.isSettled).toBe(false);

			deferred.complete("resolved value");

			expect(deferred.isSettled).toBe(true);
			await expect(deferred.p).resolves.toBe("resolved value");
		});

		it("should reject the underlying promise when error is called", async () => {
			const deferred = new DeferredPromise<number>();

			expect(deferred.isSettled).toBe(false);

			deferred.error(new Error("Manual rejection"));

			expect(deferred.isSettled).toBe(true);
			await expect(deferred.p).rejects.toThrow("Manual rejection");
		});

		it("should ignore subsequent attempts to settle the promise once it is already settled", async () => {
			const deferred = new DeferredPromise<string>();

			deferred.complete("first");
			deferred.complete("second");
			deferred.error(new Error("late error"));

			await expect(deferred.p).resolves.toBe("first");
		});
	});

	describe("RunOnceScheduler", () => {
		beforeEach(() => jest.useFakeTimers());
		afterEach(() => jest.useRealTimers());

		it("should run once, after the delay of the last schedule", () => {
			const runner = jest.fn();
			const scheduler = new RunOnceScheduler(runner, 100);

			scheduler.schedule();
			jest.advanceTimersByTime(60);
			scheduler.schedule();
			jest.advanceTimersByTime(60);
			expect(runner).not.toHaveBeenCalled();
			jest.advanceTimersByTime(40);

			expect(runner).toHaveBeenCalledTimes(1);
			expect(scheduler.isScheduled).toBe(false);
		});

		it("should wait for the delay it is given in place of its own", () => {
			const runner = jest.fn();
			const scheduler = new RunOnceScheduler(runner, 100);

			scheduler.schedule(10);
			jest.advanceTimersByTime(10);

			expect(runner).toHaveBeenCalledTimes(1);
		});

		it("should report what its runner throws as an unexpected error", () => {
			const reported: Error[] = [];
			const restore = setUnexpectedErrorHandler((error) => {
				reported.push(error);
			});
			const broken = new Error("The probe failed.");
			try {
				const scheduler = new RunOnceScheduler(() => {
					throw broken;
				}, 100);

				scheduler.schedule();
				jest.advanceTimersByTime(100);

				expect(reported).toEqual([broken]);
			} finally {
				setUnexpectedErrorHandler(restore);
			}
		});

		it("should not run once cancelled or disposed", () => {
			const runner = jest.fn();
			const scheduler = new RunOnceScheduler(runner, 100);

			scheduler.schedule();
			scheduler.cancel();
			scheduler.schedule();
			scheduler[Symbol.dispose]();
			jest.advanceTimersByTime(500);

			expect(runner).not.toHaveBeenCalled();
		});

		it("should not run when scheduled after it was disposed", () => {
			const runner = jest.fn();
			const scheduler = new RunOnceScheduler(runner, 100);

			scheduler[Symbol.dispose]();
			scheduler.schedule();
			jest.advanceTimersByTime(500);

			expect(runner).not.toHaveBeenCalled();
			expect(scheduler.isScheduled).toBe(false);
		});
	});

	describe("timeout", () => {
		beforeEach(() => jest.useFakeTimers());
		afterEach(() => jest.useRealTimers());

		it("should resolve after the time", async () => {
			const done = jest.fn();
			void timeout(100).then(done);

			await jest.advanceTimersByTimeAsync(99);
			expect(done).not.toHaveBeenCalled();
			await jest.advanceTimersByTimeAsync(1);

			expect(done).toHaveBeenCalled();
		});

		it("should resolve at once and leave no timer when its signal aborts", async () => {
			const stop = new AbortController();
			const done = jest.fn();
			void timeout(10_000, stop.signal).then(done);

			stop.abort();
			await jest.advanceTimersByTimeAsync(0);

			expect(done).toHaveBeenCalled();
			expect(jest.getTimerCount()).toBe(0);
		});

		it("should resolve at once when its signal has aborted already", async () => {
			const stop = new AbortController();
			stop.abort();

			await timeout(10_000, stop.signal);

			expect(jest.getTimerCount()).toBe(0);
		});
	});

	describe("aborted", () => {
		it("should resolve once its signal aborts", async () => {
			const stop = new AbortController();
			const done = jest.fn();
			const settled = aborted(stop.signal).then(done);

			await Promise.resolve();
			expect(done).not.toHaveBeenCalled();
			stop.abort();
			await settled;

			expect(done).toHaveBeenCalled();
		});

		it("should resolve at once when its signal has aborted already", async () => {
			await expect(aborted(AbortSignal.abort())).resolves.toBeUndefined();
		});
	});

	describe("raceTimeout", () => {
		it("should answer what the promise answers when it settles first", async () => {
			expect(await raceTimeout(Promise.resolve(7), 1_000)).toBe(7);
		});

		it("should fail when the promise fails first", async () => {
			await expect(
				raceTimeout(Promise.reject(new Error("no")), 1_000)
			).rejects.toThrow("no");
		});

		it("should answer undefined when the promise has not settled by then", async () => {
			expect(
				await raceTimeout(new Promise(() => {}), 10)
			).toBeUndefined();
		});
	});
});
