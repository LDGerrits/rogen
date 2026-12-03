import { jest } from "@jest/globals";
import { ChangeBatcher } from "../change-batcher.js";
import { FileType } from "../../../platform/file-system/file-system-service.js";
import { FileChangeType } from "../../../platform/file-system/file-changes.js";

describe("ChangeBatcher", () => {
	let batcher: ChangeBatcher;

	beforeEach(() => {
		jest.useFakeTimers();
		batcher = new ChangeBatcher({
			burstThreshold: 5,
			debounceMs: 100,
		});
	});

	afterEach(() => {
		batcher[Symbol.dispose]();
		jest.runOnlyPendingTimers();
		jest.useRealTimers();
	});

	it("should flush normal events below the threshold after the trailing debounce delay", () => {
		const changeListener = jest.fn();
		batcher.onDidEmitChanges(changeListener);

		batcher.queueEvents([
			{
				type: FileChangeType.ADDED,
				path: "src/a.ts",
				fileType: FileType.File,
			},
		]);

		jest.advanceTimersByTime(50);

		batcher.queueEvents([
			{
				type: FileChangeType.ADDED,
				path: "src/b.ts",
				fileType: FileType.File,
			},
		]);

		jest.advanceTimersByTime(50);
		expect(changeListener).not.toHaveBeenCalled();

		jest.advanceTimersByTime(50);

		expect(changeListener).toHaveBeenCalledTimes(1);
		expect(changeListener.mock.calls[0][0]).toHaveLength(2);
	});

	it("should trip the circuit immediately if the incoming queue pushes the buffer over the threshold", () => {
		const changeListener = jest.fn();
		const reconListener = jest.fn();

		batcher.onDidEmitChanges(changeListener);
		batcher.onDidOverflow(reconListener);

		batcher.queueEvents(
			Array.from({ length: 6 }).map((_, i) => ({
				type: FileChangeType.ADDED,
				path: `src/file_${i}.ts`,
				fileType: FileType.File,
			}))
		);

		expect(changeListener).not.toHaveBeenCalled();
		expect(reconListener).toHaveBeenCalledTimes(1);
		expect(reconListener).toHaveBeenCalledWith({
			dropped: 6,
			threshold: 5,
			ended: false,
		});
	});

	it("should not crash on massive arrays", () => {
		const massiveArray = Array.from({ length: 150000 }).map(() => ({
			type: FileChangeType.ADDED,
			path: "src/spam.ts",
			fileType: FileType.File,
		}));

		expect(() => batcher.queueEvents(massiveArray)).not.toThrow();
	});

	it("should report a burst that goes on once when it starts and once when it stops, not once per threshold", () => {
		const overflowListener = jest.fn();
		batcher.onDidOverflow(overflowListener);
		const change = (i: number) => ({
			type: FileChangeType.ADDED,
			path: `src/file_${i}.ts`,
			fileType: FileType.File,
		});

		batcher.queueEvents(Array.from({ length: 6 }, (_, i) => change(i)));
		for (let i = 0; i < 40; i++) batcher.queueEvents([change(i)]);
		expect(overflowListener).toHaveBeenCalledTimes(1);

		jest.advanceTimersByTime(100);

		expect(overflowListener).toHaveBeenCalledTimes(2);
		expect(overflowListener).toHaveBeenLastCalledWith({
			dropped: 40,
			threshold: 5,
			ended: true,
		});
	});

	it("should follow changes one by one again once a burst has stopped", () => {
		const changeListener = jest.fn();
		batcher.onDidEmitChanges(changeListener);
		const change = {
			type: FileChangeType.UPDATED,
			path: "src/a.ts",
			fileType: FileType.File,
		};

		batcher.queueEvents(Array.from({ length: 6 }, () => change));
		jest.advanceTimersByTime(100);
		batcher.queueEvents([change]);
		jest.advanceTimersByTime(100);

		expect(changeListener).toHaveBeenCalledWith([change]);
	});

	it("should emit nothing for a file added and deleted again before the delay ends", () => {
		const changeListener = jest.fn();
		batcher.onDidEmitChanges(changeListener);

		batcher.queueEvents([
			{
				type: FileChangeType.ADDED,
				path: "src/a.ts~",
				fileType: FileType.File,
			},
			{
				type: FileChangeType.DELETED,
				path: "src/a.ts~",
				fileType: FileType.File,
			},
		]);
		jest.advanceTimersByTime(100);

		expect(changeListener).not.toHaveBeenCalled();
	});
});
