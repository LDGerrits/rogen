import {
	DefaultCommandExitCodes,
	ErrorKinds,
	ExitCodes,
} from "../../base/errors.js";
import { Command } from "../../platform/commands/commands.js";
import {
	GlobalOptions,
	OptionDescriptor,
	flagName,
} from "../../platform/environment/args.js";
import {
	diagnosticUrl,
	failureShape,
} from "../../platform/diagnostics/diagnostic-json.js";
import { OutputNotation } from "../../platform/output/output-notation.js";
import { OutputShape } from "../../platform/output/output-shape.js";
import { helpTexts } from "./help-texts.js";

const S = OutputShape;

const EFFECTS = [
	"writesFiles",
	"runsProcesses",
	"opensBrowser",
	"longRunning",
] as const;

const optionFields = {
	name: S.string,
	short: S.optional(S.string),
	type: S.enum("string", "boolean"),
	multiple: S.optional(S.boolean),
	negatable: S.optional(S.boolean),
	enum: S.optional(S.array(S.string)),
	default: S.optional(S.string),
};

const argFields = {
	name: S.string,
	optional: S.optional(S.boolean),
	variadic: S.optional(S.boolean),
	enum: S.optional(S.array(S.string)),
};

const optionShape = S.named("Option", S.object(optionFields));

const argShape = S.named("Arg", S.object(argFields));

const commandShape = S.named(
	"Command",
	S.object({
		name: S.string,
		summary: S.string,
		args: S.array(argShape),
		options: S.array(optionShape),
		effects: S.array(S.enum(...EFFECTS)),
	})
);

const codeBriefShape = S.named(
	"CodeBrief",
	S.object({
		code: S.string,
		severity: S.enum("error", "warning"),
		severities: S.array(S.enum("error", "warning")),
		summary: S.string,
		url: S.string,
	})
);

const overviewShape = S.object({
	version: S.string,
	commands: S.array(commandShape),
	globalOptions: S.array(optionShape),
	exitCodes: S.record(S.string),
	errorKinds: S.record(S.object({ exitCode: S.integer, meaning: S.string })),
});

const detailShape = S.object({
	name: S.string,
	summary: S.string,
	description: S.string,
	args: S.array(S.object({ ...argFields, description: S.string })),
	options: S.array(S.object({ ...optionFields, description: S.string })),
	effects: S.array(S.enum(...EFFECTS)),
	examples: S.array(S.string),
	exitCodes: S.record(S.string),
	output: S.optional(
		S.object({
			document: S.optional(S.string),
			lines: S.optional(S.string),
		})
	),
	failure: S.optional(S.string),
	shapes: S.optional(S.record(S.string)),
});

const codeShape = S.object({
	code: S.string,
	text: S.string,
	url: S.string,
});

const codesShape = S.object({ codes: S.array(codeBriefShape) });

const topicShape = S.object({ topic: S.string, text: S.string });

const versionShape = S.object({ version: S.string });

export const helpDocumentShape = S.union(
	overviewShape,
	detailShape,
	codeShape,
	codesShape,
	topicShape,
	versionShape
);

const optionBrief = ({
	name,
	short,
	type,
	multiple,
	negation,
	values,
	default: fallback,
}: OptionDescriptor) => ({
	name: flagName({ name, negation }),
	...(short && { short }),
	type,
	...(multiple && { multiple }),
	...(negation === "also" && { negatable: true }),
	...(values && { enum: values }),
	...(fallback !== undefined && { default: fallback }),
});

const argBrief = ({
	name,
	isOptional,
	isVariadic,
	subcommands,
}: NonNullable<Command["metadata"]["args"]>[number]) => ({
	name,
	...(isOptional && { optional: true }),
	...(isVariadic && { variadic: true }),
	...(subcommands && { enum: subcommands.map(({ name }) => name) }),
});

const SECTION_OPENING =
	/^(Error|Warning)(, or (?:error|warning))?[.,]\s+(.*?[.!?])(?:\s|$)/s;

function codeBrief(code: string) {
	const [, paragraph] = helpTexts.diagnostics[code].split("\n\n");
	const [, severity, orOther, summary] = SECTION_OPENING.exec(paragraph)!;
	const first =
		severity === "Error" ? ("error" as const) : ("warning" as const);
	const other = first === "error" ? ("warning" as const) : ("error" as const);
	return {
		code,
		severity: first,
		severities: orOther ? ([first, other] as const) : [first],
		summary: summary.replace(/\s+/g, " "),
		url: diagnosticUrl(code),
	};
}

const effectsOf = ({ metadata }: Command) => [
	...(metadata.effects ?? []),
	...(metadata.longRunning || metadata.longRunningWith !== undefined
		? (["longRunning"] as const)
		: []),
];

export const HelpDocument = {
	overview(commands: ReadonlyMap<string, Command>, version: string) {
		return {
			version,
			commands: [...commands.values()].map((command) => ({
				name: command.id,
				summary: command.metadata.summary,
				args: (command.metadata.args ?? []).map(argBrief),
				options: (command.metadata.options ?? []).map(optionBrief),
				effects: effectsOf(command),
			})),
			globalOptions: GlobalOptions.map(optionBrief),
			exitCodes: ExitCodes,
			errorKinds: ErrorKinds,
		};
	},

	command(command: Command) {
		const { options = [], examples = [], output } = command.metadata;
		const shapes = output
			? OutputNotation.shapesOf(output, failureShape)
			: {};
		return {
			name: command.id,
			summary: command.metadata.summary,
			description: command.metadata.description,
			args: (command.metadata.args ?? []).map((arg) => ({
				...argBrief(arg),
				description: arg.description,
			})),
			options: options.map((option) => ({
				...optionBrief(option),
				description: option.description,
			})),
			effects: effectsOf(command),
			examples,
			exitCodes: {
				...DefaultCommandExitCodes,
				...command.metadata.exitCodes,
			},
			...(output && {
				output: OutputNotation.describe(output),
				failure: OutputNotation.of(failureShape),
			}),
			...(Object.keys(shapes).length > 0 && { shapes }),
		};
	},

	codes(prefix = "") {
		const start = prefix.toLowerCase();
		return {
			codes: Object.keys(helpTexts.diagnostics)
				.filter((code) => code.toLowerCase().startsWith(start))
				.map(codeBrief),
		};
	},

	topic(name: string, text: string) {
		return { topic: name.toLowerCase(), text };
	},

	code(code: string) {
		return {
			code,
			text: helpTexts.diagnostics[code],
			url: diagnosticUrl(code),
		};
	},
} as const;
