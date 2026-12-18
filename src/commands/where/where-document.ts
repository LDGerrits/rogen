import { unescapedGlob } from "../../base/glob.js";
import { configPath } from "../../platform/config/config-path.js";
import { toNative } from "../../base/path.js";
import {
	FileLocation,
	requireExpressionOf,
	requireReasonOf,
} from "../../domain/write/write-service.js";
import {
	OptionalKey,
	OutputShape,
} from "../../platform/output/output-shape.js";
import {
	DiagnosticJson,
	diagnosticShape,
	diagnosticToJson,
	fixShape,
	fixToJson,
} from "../../platform/diagnostics/diagnostic-json.js";
import {
	SkippedPath,
	SkippedPathJson,
	skippedJson,
	skippedPathShape,
} from "../../domain/write/write-service.js";
import { Answer, WhereAnswers, hasError } from "./where-answers.js";

const S = OutputShape;

const instancePathShape = S.array(S.string);

const fileEntryShape = (
	status: OutputShape,
	fields: Readonly<Record<string, OutputShape | OptionalKey>> = {}
) =>
	S.object({
		config: S.string,
		instance: S.optional(S.string),
		line: S.optional(S.integer),
		source: S.string,
		status,
		exists: S.boolean,
		...fields,
		diagnostics: S.array(diagnosticShape),
	});

export const whereDocumentShape = S.object({
	locations: S.array(
		S.union(
			fileEntryShape(S.enum("placed"), {
				instancePath: instancePathShape,
				require: S.optional(S.string),
				requireNote: S.optional(S.string),
				route: S.string,
				routeMatch: S.string,
				hoisted: S.optional(S.boolean),
				synced: S.optional(S.string),
			}),
			fileEntryShape(S.enum("compiled"), {
				instancePath: instancePathShape,
				from: S.string,
			}),
			fileEntryShape(S.enum("replaced"), { by: S.string }),
			fileEntryShape(S.enum("extensionCase"), { rename: S.string }),
			fileEntryShape(S.enum("blocked"), {
				by: S.string,
				code: S.string,
			}),
			fileEntryShape(S.enum("displaced"), {
				instancePath: instancePathShape,
			}),
			fileEntryShape(S.enum("mounted"), {
				instancePath: S.optional(instancePathShape),
				require: S.optional(S.string),
				requireNote: S.optional(S.string),
				mount: instancePathShape,
			}),
			fileEntryShape(S.enum("ignored"), { pattern: S.string }),
			fileEntryShape(S.enum("inProject"), { project: S.string }),
			fileEntryShape(
				S.enum(
					"unrouted",
					"skipped",
					"outside",
					"notInstance",
					"missing",
					"empty"
				)
			),
			S.object({
				config: S.string,
				instance: S.string,
				status: S.enum("noFile"),
				folders: S.optional(S.array(S.string)),
				sameName: S.optional(
					S.array(
						S.object({
							source: S.string,
							instancePath: instancePathShape,
						})
					)
				),
				fixes: S.optional(S.array(fixShape)),
				diagnostics: S.array(diagnosticShape),
			})
		)
	),
	diagnostics: S.array(diagnosticShape),
	notes: S.optional(S.array(S.string)),
	stoppedBy: S.optional(S.array(diagnosticShape)),
	skipped: S.optional(S.array(skippedPathShape)),
});

interface FileEntryBase {
	readonly config: string;
	readonly instance?: string;
	readonly line?: number;
	readonly source: string;
	readonly exists: boolean;
	readonly diagnostics: readonly DiagnosticJson[];
}

type LocationFields =
	| {
			readonly status: "placed";
			readonly instancePath: readonly string[];
			readonly require?: string;
			readonly requireNote?: string;
			readonly route: string;
			readonly routeMatch: string;
			readonly hoisted?: true;
			readonly synced?: string;
	  }
	| {
			readonly status: "compiled";
			readonly instancePath: readonly string[];
			readonly from: string;
	  }
	| { readonly status: "replaced"; readonly by: string }
	| { readonly status: "extensionCase"; readonly rename: string }
	| {
			readonly status: "blocked";
			readonly by: string;
			readonly code: string;
	  }
	| { readonly status: "displaced"; readonly instancePath: readonly string[] }
	| {
			readonly status: "mounted";
			readonly require?: string;
			readonly requireNote?: string;
			readonly instancePath?: readonly string[];
			readonly mount: readonly string[];
	  }
	| { readonly status: "ignored"; readonly pattern: string }
	| { readonly status: "inProject"; readonly project: string }
	| {
			readonly status:
				| "unrouted"
				| "skipped"
				| "outside"
				| "notInstance"
				| "missing"
				| "empty";
	  };

export type WhereFileEntry = FileEntryBase & LocationFields;

interface WhereInstanceEntry {
	readonly config: string;
	readonly instance: string;
	readonly status: "noFile";
	readonly folders?: readonly string[];
	readonly sameName?: readonly {
		readonly source: string;
		readonly instancePath: readonly string[];
	}[];
	readonly fixes?: readonly ReturnType<typeof fixToJson>[];
	readonly diagnostics: readonly [];
}

type WhereEntry = WhereFileEntry | WhereInstanceEntry;

interface WhereDocument {
	readonly locations: readonly WhereEntry[];
	readonly diagnostics: readonly DiagnosticJson[];
	readonly notes?: readonly string[];
	readonly stoppedBy?: readonly DiagnosticJson[];
	readonly skipped?: readonly SkippedPathJson[];
}

function requireFieldsOf(
	location: FileLocation,
	requiring: boolean
): { require?: string; requireNote?: string } {
	const require = requiring ? requireExpressionOf(location) : undefined;
	const requireNote = requiring ? requireReasonOf(location) : undefined;
	return {
		...(require && { require }),
		...(requireNote && { requireNote }),
	};
}

function fieldsOf(location: FileLocation, requiring: boolean): LocationFields {
	switch (location.status) {
		case "placed":
			return {
				status: "placed",
				instancePath: location.instancePath,
				...requireFieldsOf(location, requiring),
				route: location.route,
				routeMatch: location.routeMatch,
				...(location.hoisted && { hoisted: true as const }),
				...(location.synced && { synced: toNative(location.synced) }),
			};
		case "compiled":
			return {
				status: "compiled",
				instancePath: location.instancePath,
				from: toNative(location.from),
			};
		case "replaced":
			return { status: "replaced", by: toNative(location.by) };
		case "extensionCase":
			return { status: "extensionCase", rename: location.rename };
		case "blocked":
			return {
				status: "blocked",
				by: toNative(location.by.resource),
				code: location.by.code,
			};
		case "displaced":
			return { status: "displaced", instancePath: location.node };
		case "mounted":
			return {
				status: "mounted",
				...(location.instancePath && {
					instancePath: location.instancePath,
				}),
				...requireFieldsOf(location, requiring),
				mount: location.node,
			};
		case "inProject":
			return { status: "inProject", project: toNative(location.project) };
		case "ignored":
			return {
				status: "ignored",
				pattern: unescapedGlob(location.pattern),
			};
		case "unrouted":
		case "skipped":
		case "outside":
		case "notInstance":
		case "missing":
		case "empty":
			return { status: location.status };
	}
}

function entryOf(answer: Answer, cwd: string): WhereEntry {
	if (answer.kind === "file") {
		const { location } = answer;
		const { status, ...fields } = fieldsOf(location, !hasError(answer));

		return {
			config: configPath(cwd, answer.config),
			...(answer.instance !== undefined && { instance: answer.instance }),
			...(answer.line !== undefined && { line: answer.line }),
			source: toNative(location.source),
			status,
			exists: location.exists,
			...fields,
			diagnostics: answer.diagnostics.map((diagnostic) =>
				diagnosticToJson(diagnostic, cwd)
			),
		} as WhereFileEntry;
	}
	return {
		config: configPath(cwd, answer.config),
		instance: answer.instance,
		status: "noFile",
		...(answer.folders.length > 0 && {
			folders: answer.folders.map((folder) => toNative(folder)),
		}),
		...(answer.sameName.length > 0 && {
			sameName: answer.sameName.map(({ source, instancePath }) => ({
				source: toNative(source),
				instancePath,
			})),
		}),
		...(answer.fixes.length > 0 && {
			fixes: answer.fixes.map(({ rename }) => fixToJson({ rename })),
		}),
		diagnostics: [],
	};
}

export function whereDocument(
	answers: WhereAnswers,
	cwd: string,
	skipped: readonly SkippedPath[] = []
): WhereDocument {
	const notes = answers.notes(cwd);
	return {
		locations: answers
			.bySource()
			.flat()
			.map((answer) => entryOf(answer, cwd)),
		diagnostics: [
			...answers.errors.filter(
				(error) => !answers.elsewhere.includes(error)
			),
			...answers.whyEmpty,
			...answers.configWarnings,
		].map((diagnostic) => diagnosticToJson(diagnostic, cwd)),
		...(notes.length > 0 && { notes }),
		...(answers.elsewhere.length > 0 && {
			stoppedBy: answers.elsewhere.map((diagnostic) =>
				diagnosticToJson(diagnostic, cwd)
			),
		}),
		...skippedJson(skipped, cwd),
	};
}
