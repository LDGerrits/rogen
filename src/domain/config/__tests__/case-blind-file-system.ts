import path from "path";
import { FileType } from "../../../platform/file-system/file-system-service.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";

export class CaseBlindFileSystem extends MemoryFileSystemService {
	private async spelled(filePath: string): Promise<string> {
		const { root } = path.parse(filePath);
		let found = root;
		for (const segment of path
			.relative(root, filePath)
			.split(path.sep)
			.filter(Boolean)) {
			const entries = await super
				.readDirectory(found)
				.catch((): [string, FileType][] => []);
			const same = entries.find(
				([name]) => name.toLowerCase() === segment.toLowerCase()
			);
			found = path.join(found, same ? same[0] : segment);
		}
		return found;
	}

	override async exists(filePath: string): Promise<boolean> {
		return super.exists(await this.spelled(filePath));
	}

	override async isFile(filePath: string): Promise<boolean> {
		return super.isFile(await this.spelled(filePath));
	}

	override async isDirectory(filePath: string): Promise<boolean> {
		return super.isDirectory(await this.spelled(filePath));
	}

	override async readDirectory(
		filePath: string
	): Promise<[string, FileType][]> {
		return super.readDirectory(await this.spelled(filePath));
	}

	override async readFileBytes(filePath: string): Promise<Uint8Array> {
		return super.readFileBytes(await this.spelled(filePath));
	}
}
