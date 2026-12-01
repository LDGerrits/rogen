import { failureReason } from "../../base/errors.js";
import { JsonStructure } from "../../base/json-structure.js";
import { JsoncNode, parse } from "../../base/jsonc.js";
import { Result, err, ok, tryWithAsync } from "../../base/result.js";
import { utf8TextOf } from "../../base/strings.js";
import {
	Diagnostic,
	DiagnosticLocation,
	DiagnosticPosition,
	errorDiagnostic,
} from "../diagnostics/diagnostic.js";
import {
	FileSystemService,
	isMissingPath,
} from "../file-system/file-system-service.js";
import { JsoncDocumentReader } from "../jsonc/jsonc-document-reader.js";
import { ConfigModel, ConfigSection, sectionPath } from "./config-models.js";

export interface ConfigFile {
	readonly file: string;
	readonly text: string;
	readonly model: ConfigModel;
	positionOf(section: ConfigSection): DiagnosticPosition | undefined;
	positionOfKey(key: string): DiagnosticPosition | undefined;
	overriddenKeys(section: ConfigSection): readonly {
		readonly name: string;
		readonly position: DiagnosticPosition;
	}[];
}

export type ConfigFileFailure =
	| {
			readonly kind: "unreadable";
			readonly diagnostics: readonly Diagnostic[];
			readonly missing: boolean;
			readonly reason: string;
	  }
	| {
			readonly kind: "invalid";
			readonly diagnostics: readonly Diagnostic[];
			readonly value: unknown;
	  };

export class ConfigFileReader {
	private readonly documents: JsoncDocumentReader;

	constructor(
		private readonly structure: JsonStructure,
		@FileSystemService private readonly fileReader: FileSystemService
	) {
		this.documents = new JsoncDocumentReader({
			codePrefix: "config",
			noun: "a config",
		});
	}

	async read(file: string): Promise<Result<ConfigFile, ConfigFileFailure>> {
		const bytes = await tryWithAsync(() =>
			this.fileReader.readFileBytes(file)
		);
		if (bytes.isErr()) {
			return err(
				unreadableFile(
					file,
					isMissingPath(bytes.error),
					failureReason(bytes.error)
				)
			);
		}
		const text = utf8TextOf(bytes.value);
		if (text === undefined)
			return err(unreadableFile(file, false, NOT_UTF8));
		return this.parse(text, file);
	}

	parse(text: string, file: string): Result<ConfigFile, ConfigFileFailure> {
		const document = this.documents.read(text, file, this.structure);
		if (document.isErr()) {
			const parsed = parse(text);
			return err({
				kind: "invalid",
				diagnostics: document.error,
				value: parsed.isOk() ? parsed.value : undefined,
			});
		}

		const { root, value } = document.value;
		return ok({
			file,
			text,
			model: new ConfigModel(value),
			positionOf: (section) => positionIn(root, section),
			positionOfKey: (key) => {
				const property = [...root.properties]
					.reverse()
					.find(({ name }) => name === key);
				return (
					property && { line: property.line, column: property.column }
				);
			},
			overriddenKeys: (section) => {
				const node = nodeAt(root, section);
				if (node?.kind !== "object") return [];
				return node.properties
					.filter(({ name }, index) =>
						node.properties
							.slice(index + 1)
							.some((later) => later.name === name)
					)
					.map(({ name, line, column }) => ({
						name,
						position: { line, column },
					}));
			},
		});
	}
}

function positionIn(
	root: JsoncNode,
	section: ConfigSection
): DiagnosticPosition | undefined {
	const node = nodeAt(root, section);
	return node && { line: node.line, column: node.column };
}

function nodeAt(
	root: JsoncNode,
	section: ConfigSection
): JsoncNode | undefined {
	let node: JsoncNode | undefined = root;

	for (const segment of sectionPath(section)) {
		if (node?.kind === "object") {
			node = [...node.properties]
				.reverse()
				.find((property) => property.name === segment)?.value;
		} else if (node?.kind === "array") {
			node = node.items[Number(segment)];
		} else {
			return undefined;
		}
	}

	return node;
}

const NOT_UTF8 =
	"the file is not UTF-8 (Windows PowerShell's > writes UTF-16). Save it as UTF-8";

function unreadableFile(
	file: string,
	missing: boolean,
	reason: string
): ConfigFileFailure {
	return {
		kind: "unreadable",
		missing,
		reason,
		diagnostics: [
			unreadable(
				{ resource: file, position: { line: 1, column: 1 } },
				missing ? undefined : reason
			),
		],
	};
}

const unreadable = (location: DiagnosticLocation, reason?: string) =>
	errorDiagnostic(
		"config.unreadable",
		location,
		reason === undefined
			? `the config does not exist (looked for ${location.resource}).`
			: `the config could not be read: ${reason}.`
	);
