import { isObject } from "./objects.js";

export function safeStringify(obj: unknown): string {
	const seen = new Set<unknown>();
	return JSON.stringify(obj, (_, value) => {
		if (typeof value === "bigint") {
			return `[BigInt ${value.toString()}]`;
		}

		if (isObject(value) || Array.isArray(value)) {
			if (seen.has(value)) {
				return "[Circular]";
			}
			seen.add(value);
		}

		return value;
	});
}

const BIGINT_MARK = "\u{f8ff}bigint:";

export function markBigInts(value: unknown): unknown {
	if (typeof value === "bigint") return `${BIGINT_MARK}${value}`;
	if (Array.isArray(value)) return value.map(markBigInts);
	if (isObject(value))
		return Object.fromEntries(
			Object.entries(value).map(([key, entry]) => [
				key,
				markBigInts(entry),
			])
		);
	return value;
}

export function unmarkBigInts(text: string): string {
	return text.replace(/"\u{f8ff}bigint:(-?\d+)"/gu, "$1");
}

export function stringifyJson(value: unknown, space?: string): string {
	return unmarkBigInts(
		JSON.stringify(
			value,
			(_, entry: unknown) =>
				typeof entry === "bigint" ? `${BIGINT_MARK}${entry}` : entry,
			space
		)
	);
}

export function formatJsonFile(value: unknown): string {
	return `${stringifyJson(value, "\t")}\n`;
}

export function formatJsonDocument(value: unknown): string {
	return stringifyJson(value);
}
