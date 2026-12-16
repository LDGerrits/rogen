import { Sequencer } from "../../base/async.js";
import { FileSystemService } from "../../platform/file-system/file-system-service.js";
import { Version } from "./version.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface UpdateRecord {
	readonly checkedAt: number;
	readonly versions: readonly string[];
	readonly announced?: string;
	readonly ran?: string;
}

const EMPTY: UpdateRecord = { checkedAt: 0, versions: [] };

export class UpdateCache {
	// Each change reads and writes the file, so they run one at a time.
	private readonly changes = new Sequencer();

	constructor(
		private readonly file: string,
		private readonly now: () => number,
		@FileSystemService
		private readonly fileSystemService: FileSystemService
	) {}

	async isDue(): Promise<boolean> {
		return this.now() - (await this.read()).checkedAt >= DAY_MS;
	}

	async versions(): Promise<readonly string[]> {
		return (await this.read()).versions;
	}

	/** Keeps the versions it knew when a check found none. */
	recordCheck(versions: readonly string[]): Promise<void> {
		return this.changes.queue(async () => {
			const record = await this.read();
			await this.write({
				...record,
				checkedAt: this.now(),
				versions: versions.length > 0 ? versions : record.versions,
			});
		});
	}

	async announce(version: string): Promise<boolean> {
		return (await this.raise("announced", version)).raised;
	}

	async updatedFrom(version: string): Promise<string | undefined> {
		const { raised, held } = await this.raise("ran", version);
		return raised ? held : undefined;
	}

	private raise(
		key: "announced" | "ran",
		version: string
	): Promise<{ raised: boolean; held?: string }> {
		return this.changes.queue(async () => {
			const record = await this.read();
			const held = record[key];
			const next = Version.parse(version);
			const past = held === undefined ? undefined : Version.parse(held);
			if (!next || (past && past.compareTo(next) >= 0))
				return { raised: false, held };
			await this.write({ ...record, [key]: version });
			return { raised: true, held };
		});
	}

	private async read(): Promise<UpdateRecord> {
		try {
			const value = JSON.parse(
				await this.fileSystemService.readFile(this.file)
			) as Partial<UpdateRecord> | null;
			return {
				checkedAt:
					typeof value?.checkedAt === "number" ? value.checkedAt : 0,
				versions: Array.isArray(value?.versions)
					? value.versions.filter((v) => typeof v === "string")
					: [],
				announced: textOf(value?.announced),
				ran: textOf(value?.ran),
			};
		} catch {
			return EMPTY;
		}
	}

	private async write(record: UpdateRecord): Promise<void> {
		await this.fileSystemService
			.writeFile(this.file, JSON.stringify(record))
			.catch(() => undefined);
	}
}

function textOf(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}
