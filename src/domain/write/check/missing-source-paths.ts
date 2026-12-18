import path from "path";
import {
	Diagnostic,
	errorDiagnostic,
	warningDiagnostic,
} from "../../../platform/diagnostics/diagnostic.js";

interface CheckedSourcePath {
	readonly sourcePath: string;
	readonly exists: boolean;
}

export class MissingSourcePaths {
	constructor(
		private readonly sourcePaths: readonly CheckedSourcePath[],
		private readonly projectFile: string,
		private readonly isDefault: boolean
	) {}

	get stopsWrite(): boolean {
		return (
			this.sourcePaths.length > 0 &&
			this.sourcePaths.every(({ exists }) => !exists)
		);
	}

	warnings(): Diagnostic[] {
		return this.missing().map(({ sourcePath }) =>
			warningDiagnostic(
				"scan.missingSourcePath",
				{ resource: sourcePath },
				"this source path does not exist or is not a folder, so it contributes nothing."
			)
		);
	}

	errors(files: ReadonlySet<string>): Diagnostic[] {
		const left = path.basename(this.projectFile);
		return this.missing().map(({ sourcePath }) =>
			errorDiagnostic(
				"scan.missingSourcePath",
				{ resource: sourcePath },
				files.has(sourcePath)
					? `this source path is a file, and a source path must be a folder, so ${left} was left as it was. Name the folder that holds your code in "sourcePaths".`
					: `no source path exists, so ${left} was left as it was. ${this.isDefault ? `Create ${path.basename(sourcePath)}, or set "sourcePaths" to where your code is.` : 'Check the spelling in "sourcePaths", and that each is a folder.'}`
			)
		);
	}

	private missing(): CheckedSourcePath[] {
		return this.sourcePaths.filter(({ exists }) => !exists);
	}
}
