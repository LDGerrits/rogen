import {
	Node,
	ParseError,
	ParseErrorCode,
	applyEdits,
	findNodeAtLocation,
	modify,
	parseTree,
	printParseErrorCode,
} from "jsonc-parser";
import { markBigInts, unmarkBigInts } from "./json.js";
import { Result, err, ok } from "./result.js";

const BYTE_ORDER_MARK = 0xfeff;

interface JsoncPosition {
	readonly line: number;
	readonly column: number;
}

interface JsoncError extends JsoncPosition {
	readonly message: string;
}

interface JsoncProperty extends JsoncPosition {
	readonly name: string;
	readonly value: JsoncNode;
}

type JsoncScalarKind = "string" | "number" | "boolean" | "null";

export type JsoncNode = JsoncPosition &
	(
		| {
				readonly kind: "object";
				readonly properties: readonly JsoncProperty[];
		  }
		| { readonly kind: "array"; readonly items: readonly JsoncNode[] }
		| {
				readonly kind: JsoncScalarKind;
				readonly value: unknown;
				readonly text: string;
		  }
	);

interface JsoncDocument {
	readonly root: JsoncNode | undefined;
	readonly value: unknown;
	readonly errors: readonly JsoncError[];
}

const SYNTAX_MESSAGES: Record<string, string> = {
	InvalidSymbol: "unexpected character",
	InvalidNumberFormat: "malformed number",
	PropertyNameExpected: "expected a property name",
	ValueExpected: "expected a value",
	ColonExpected: "expected ':'",
	CommaExpected: "expected ','",
	CloseBraceExpected: "expected '}'",
	CloseBracketExpected: "expected ']'",
	EndOfFileExpected: "unexpected content after the end of the document",
	InvalidCommentToken: "unexpected comment",
	UnexpectedEndOfComment: "unterminated comment",
	UnexpectedEndOfString: "unterminated string",
	UnexpectedEndOfNumber: "unterminated number",
	InvalidUnicode: "invalid unicode escape",
	InvalidEscapeCharacter: "invalid escape character",
	InvalidCharacter: "invalid character",
};

export interface JsoncSpan {
	readonly start: number;
	readonly end: number;
	readonly value: unknown;
	readonly properties?: readonly {
		readonly name: string;
		readonly start: number;
		readonly value: JsoncSpan;
	}[];
}

export function parseJsoncSpans(
	text: string
): { text: string; root: JsoncSpan } | undefined {
	const source =
		text.charCodeAt(0) === BYTE_ORDER_MARK ? text.slice(1) : text;
	const errors: ParseError[] = [];
	const tree = parseTree(source, errors, { allowTrailingComma: true });
	return tree && errors.length === 0
		? { text: source, root: toSpan(tree, source) }
		: undefined;
}

function toSpan(node: Node, source: string): JsoncSpan {
	const span = {
		start: node.offset,
		end: node.offset + node.length,
		value: valueOf(node, source),
	};
	if (node.type !== "object") return span;
	return {
		...span,
		properties: node.children!.map((property) => {
			const [key, value] = property.children!;
			return {
				name: String(key.value),
				start: property.offset,
				value: toSpan(value, source),
			};
		}),
	};
}

export function parseJsonc(text: string): JsoncDocument {
	const source =
		text.charCodeAt(0) === BYTE_ORDER_MARK ? text.slice(1) : text;
	const errors: ParseError[] = [];
	const positionAt = positionsIn(source);

	let tree: Node | undefined;
	let value: unknown;
	let root: JsoncNode | undefined;
	try {
		tree = parseTree(source, errors, { allowTrailingComma: true });
		if (tree) {
			value = valueOf(tree, source);
			root = toJsoncNode(tree, positionAt, source);
		}
	} catch {
		return {
			root: undefined,
			value: undefined,
			errors: [
				{
					message: "the document is nested too deeply",
					line: 1,
					column: 1,
				},
			],
		};
	}

	return {
		root,
		value,
		errors: withoutRepeats(
			errors.map((error) => ({
				message: describeSyntaxError(error.error),
				...positionAt(error.offset),
			}))
		),
	};
}

/**
 * The parser reports one close-brace error per object still open at the end of
 * the text, which all stay. At one position it also reports "expected a
 * property name" and "expected a value" for the same stray comma, or after a
 * trailing comma at the end, where the close errors say it better.
 */
function withoutRepeats(errors: readonly JsoncError[]): JsoncError[] {
	const at = ({ line, column }: JsoncError) => `${line}:${column}`;
	const isClose = ({ message }: JsoncError) =>
		message.startsWith("expected '");
	const unfinished = new Set(errors.filter(isClose).map(at));
	const seen = new Set<string>();
	return errors.filter((error) => {
		const key = isClose(error)
			? `${at(error)}:${error.message}`
			: at(error);
		if (!isClose(error) && unfinished.has(at(error))) return false;
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

function toJsoncNode(
	node: Node,
	positionAt: PositionAt,
	source: string
): JsoncNode {
	const position = positionAt(node.offset);
	switch (node.type) {
		case "object":
			return {
				...position,
				kind: "object",
				properties: node.children!.flatMap((property) => {
					const [key, value] = property.children!;
					if (!value) return [];
					return {
						name: String(key.value),
						...positionAt(key.offset),
						value: toJsoncNode(value, positionAt, source),
					};
				}),
			};
		case "array":
			return {
				...position,
				kind: "array",
				items: node.children!.map((item) =>
					toJsoncNode(item, positionAt, source)
				),
			};
		default:
			return {
				...position,
				kind: node.type as JsoncScalarKind,
				value: node.value,
				text: source.slice(node.offset, node.offset + node.length),
			};
	}
}

const WHOLE = /^-?\d+$/;

function valueOf(node: Node, source: string): unknown {
	switch (node.type) {
		case "array":
			return node.children!.map((item) => valueOf(item, source));
		case "object": {
			const object: Record<string, unknown> = Object.create(null);
			for (const [key, value] of node.children!.map(
				(property) => property.children!
			))
				if (value) object[key.value as string] = valueOf(value, source);
			return object;
		}
		case "number": {
			const number = node.value as number;
			const text = source.slice(node.offset, node.offset + node.length);
			return Number.isSafeInteger(number) || !WHOLE.test(text)
				? number
				: BigInt(text);
		}
		default:
			return node.value;
	}
}

function describeSyntaxError(code: ParseErrorCode): string {
	return SYNTAX_MESSAGES[printParseErrorCode(code)];
}

type PositionAt = (offset: number) => JsoncPosition;

function positionsIn(text: string): PositionAt {
	const lineStarts = [0];
	for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1))
		lineStarts.push(i + 1);
	return (offset) => {
		let low = 0;
		let high = lineStarts.length - 1;
		while (low < high) {
			const middle = (low + high + 1) >> 1;
			if (lineStarts[middle] <= offset) low = middle;
			else high = middle - 1;
		}
		return { line: low + 1, column: offset - lineStarts[low] + 1 };
	};
}

export function parse(text: string): Result<unknown, Error> {
	const { value, errors } = parseJsonc(text);
	const [first] = errors;
	if (first) {
		return err(
			new Error(
				`invalid JSONC at ${first.line}:${first.column}: ${first.message}.`
			)
		);
	}
	return ok(value);
}

function formattingOf(text: string) {
	const indent = /^([ \t]+)["}\]]/m.exec(text)?.[1] ?? "  ";
	return {
		insertSpaces: !indent.startsWith("\t"),
		tabSize: indent.startsWith("\t") ? 1 : indent.length,
		eol: text.includes("\r\n") ? "\r\n" : "\n",
	};
}

export function setJsoncValue(
	text: string,
	at: readonly string[],
	value: unknown
): string {
	const edits = modify(text, [...at], markBigInts(value), {
		formattingOptions: formattingOf(text),
	}).map((edit) => ({ ...edit, content: unmarkBigInts(edit.content) }));
	const tree = parseTree(text, [], { allowTrailingComma: true });
	const replaced = tree && findNodeAtLocation(tree, [...at]);
	const oneLine =
		(tree !== undefined && writtenOnOneLine(text, tree, at.slice(0, -1))) ||
		((replaced?.type === "object" || replaced?.type === "array") &&
			onOneLineIn(text, replaced));
	return applyEdits(
		text,
		oneLine
			? edits.map((edit) => ({
					...edit,
					content: onOneLine(edit.content),
				}))
			: edits
	);
}

const onOneLineIn = (text: string, node: Node): boolean =>
	!text.slice(node.offset, node.offset + node.length).includes("\n");

function writtenOnOneLine(
	text: string,
	tree: Node,
	at: readonly string[]
): boolean {
	for (let path = [...at]; ; path = path.slice(0, -1)) {
		const node = findNodeAtLocation(tree, path);
		if (node) return onOneLineIn(text, node);
	}
}

const onOneLine = (text: string) =>
	text
		.replace(/\[\s*\n\s*/g, "[")
		.replace(/\s*\n\s*\]/g, "]")
		.replace(/\s*\n\s*/g, " ");
