import { Sequencer } from "../../base/async.js";
import { FileSystemService } from "../../platform/file-system/file-system-service.js";
import { Version } from "./version.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface UpdateRecord {
	readonly checkedAt: number;
	readonly versions: readonly string[];
	readonly announced: readonly string[];
	readonly ran: Readonly<Record<string, string>>;
}

const EMPTY: UpdateRecord = {
	checkedAt: 0,
	versions: [],
	announced: [],
	ran: {},
};

const KEPT_ANNOUNCEMENTS = 20;
const KEPT_RUNS = 20;

export class UpdateCache {
	private readonly changes = new Sequencer();

	constructor(
		private readonly file: string,
		private readonly now: () => number,
		@FileSystemService
		private readonly fileSystemService: FileSystemService
	) {}

	/**
	 * Marks a check as made when one is due, and says whether it is, so a
	 * cache that can't be written never sends a request on every command. A
	 * check time in the future is due.
	 */
	claimCheck(): Promise<boolean> {
		return this.changes.queue(async () => {
			const record = await this.read();
			const age = this.now() - record.checkedAt;
			if (age >= 0 && age < DAY_MS) return false;
			return this.write({ ...record, checkedAt: this.now() });
		});
	}

	async versions(): Promise<readonly string[]> {
		return (await this.read()).versions;
	}

	/** Keeps the versions it knew when a check found none. */
	recordVersions(versions: readonly string[]): Promise<void> {
		return this.changes.queue(async () => {
			if (versions.length === 0) return;
			await this.write({ ...(await this.read()), versions });
		});
	}

	async wasAnnounced(version: string): Promise<boolean> {
		return (await this.read()).announced.includes(version);
	}

	markAnnounced(version: string): Promise<void> {
		return this.changes.queue(async () => {
			const record = await this.read();
			if (record.announced.includes(version)) return;
			await this.write({
				...record,
				announced: [...record.announced, version].slice(
					-KEPT_ANNOUNCEMENTS
				),
			});
		});
	}

	async lastRan(install: string): Promise<string | undefined> {
		const { ran } = await this.read();
		return Object.hasOwn(ran, install) ? ran[install] : undefined;
	}

	markRan(install: string, version: string): Promise<void> {
		return this.changes.queue(async () => {
			const record = await this.read();
			const held = Object.hasOwn(record.ran, install)
				? Version.parse(record.ran[install])
				: undefined;
			const next = Version.parse(version);
			if (!next || (held && held.compareTo(next) >= 0)) return;
			const others = Object.entries(record.ran).filter(
				([key]) => key !== install
			);
			await this.write({
				...record,
				ran: Object.fromEntries(
					[...others, [install, version]].slice(-KEPT_RUNS)
				),
			});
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
				announced: announcedOf(value?.announced),
				ran: textsOf(value?.ran),
			};
		} catch {
			return EMPTY;
		}
	}

	private async write(record: UpdateRecord): Promise<boolean> {
		return this.fileSystemService
			.writeFile(this.file, JSON.stringify(record))
			.then(
				() => true,
				() => false
			);
	}
}

function textsOf(value: unknown): Record<string, string> {
	if (typeof value !== "object" || value === null || Array.isArray(value))
		return {};
	return Object.fromEntries(
		Object.entries(value).filter(
			(entry): entry is [string, string] => typeof entry[1] === "string"
		)
	);
}

function announcedOf(value: unknown): string[] {
	if (Array.isArray(value))
		return value.filter((version) => typeof version === "string");
	const version = (value as { version?: unknown } | undefined)?.version;
	return typeof version === "string" ? [version] : [];
}
