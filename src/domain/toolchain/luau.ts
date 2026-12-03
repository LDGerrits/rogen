import {
	Language,
	LanguageCopy,
	LanguageDetector,
	Mount,
	PackageManager,
} from "./toolchain.js";

export class Luau implements Language, LanguageDetector {
	readonly id = "luau";
	readonly copy: LanguageCopy = { label: "Luau" };
	readonly extension = "luau";
	readonly defaultPackageManager = PackageManager.WALLY;
	readonly present = false;
	readonly reservedFolders: readonly string[] = [];
	readonly sharedName = "Shared";

	async detect(): Promise<Language> {
		return this;
	}

	featureName(word: string): string {
		return word.charAt(0).toUpperCase() + word.slice(1);
	}

	routeKey(id: string): string {
		return id;
	}

	configuredSourcePath(): undefined {
		return undefined;
	}

	mounts(): readonly Mount[] {
		return [];
	}
}
