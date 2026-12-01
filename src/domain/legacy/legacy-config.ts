import path from "path";
import { parse } from "../../base/jsonc.js";
import { tryWithAsync } from "../../base/result.js";
import {
	Diagnostic,
	errorDiagnostic,
} from "../../platform/diagnostics/diagnostic.js";
import {
	FileReader,
	isFileType,
} from "../../platform/file-system/file-system-service.js";
import { SITE_URL } from "../../platform/product/product-service.js";
import { FailedConfigFile } from "../config/config-service.js";

export class LegacyConfig {
	static readonly MIGRATION_URL = `${SITE_URL}/docs/v1/migrating-to-v2`;

	static readonly FILE_NAME = /\.rogen\.jsonc?$/;
	private static readonly KEYS = ["source", "aliases"];
	private static readonly MODE_KEYS = ["output", "build"];
	private static readonly NAME_MAPS = ["routes", "tree"];
	private static readonly V2_KEYS = ["name", "sourcePaths", "routes", "tree"];

	static detects(value: unknown): boolean {
		if (typeof value !== "object" || value === null) return false;
		const fields = Object.entries(value);
		if (fields.some(([key]) => LegacyConfig.V2_KEYS.includes(key)))
			return false;
		return fields.some(
			([key, field]) =>
				LegacyConfig.KEYS.includes(key) ||
				(!LegacyConfig.isNameMap(key) && LegacyConfig.isMode(field))
		);
	}

	static async find(
		folder: string,
		files: FileReader
	): Promise<readonly Diagnostic[]> {
		const listing = await tryWithAsync(() => files.readDirectory(folder));
		if (listing.isErr()) return [];
		const found: Diagnostic[] = [];
		for (const [name, type] of listing.value) {
			if (!isFileType(type) || !LegacyConfig.FILE_NAME.test(name))
				continue;
			const file = path.join(folder, name);
			const text = await tryWithAsync(() => files.readFile(file));
			if (text.isErr()) continue;
			const value = parse(text.value);
			if (value.isOk())
				found.push(...LegacyConfig.check({ file, value: value.value }));
		}
		return found;
	}

	static check({ file, value }: FailedConfigFile): readonly Diagnostic[] {
		return LegacyConfig.detects(value)
			? [
					errorDiagnostic(
						"legacy.config",
						{ resource: file },
						`this is a Rogen 1 config. Run 'rogen init' to migrate it, as ${LegacyConfig.MIGRATION_URL} says.`
					),
				]
			: [];
	}

	private static isNameMap(key: string): boolean {
		return LegacyConfig.NAME_MAPS.includes(key);
	}

	private static isMode(field: unknown): boolean {
		return (
			typeof field === "object" &&
			field !== null &&
			Object.keys(field).some((key) =>
				LegacyConfig.MODE_KEYS.includes(key)
			)
		);
	}
}
