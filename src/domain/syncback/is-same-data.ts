import path from "path";
import { tryWith } from "../../base/result.js";
import { sameAsLuau } from "./luau-table.js";

const KEY = /^(?:[A-Za-z0-9_-]+|"[^"\\]*")$/;

const NUMBER = /^[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

const ESCAPES: Readonly<Record<string, string>> = {
	n: "\n",
	t: "\t",
	r: "\r",
	"\\": "\\",
	'"': '"',
};

/** A TOML string, boolean, number or array of them on one line; undefined for the rest. */
function tomlValue(text: string): { readonly value: unknown } | undefined {
	const single = /^'([^']*)'$/.exec(text);
	if (single) return { value: single[1] };
	if (/^"(?:[^"\\]|\\.)*"$/.test(text)) {
		const unknown = [...text.slice(1, -1).matchAll(/\\(.)/g)].some(
			([, escaped]) => ESCAPES[escaped] === undefined
		);
		return unknown
			? undefined
			: {
					value: text
						.slice(1, -1)
						.replace(
							/\\(.)/g,
							(_, escaped: string) => ESCAPES[escaped]
						),
				};
	}
	if (text === "true" || text === "false") return { value: text === "true" };
	if (NUMBER.test(text.replaceAll("_", "")) && !text.includes("__"))
		return { value: Number(text.replaceAll("_", "")) };
	if (!text.startsWith("[") || !text.endsWith("]")) return undefined;
	const inner = text.slice(1, -1).trim().replace(/,$/, "");
	if (inner === "") return { value: [] };
	const items = inner.split(/,(?=(?:[^"']|"[^"]*"|'[^']*')*$)/);
	const values = items.map((item) => tomlValue(item.trim()));
	return values.every((item) => item !== undefined)
		? { value: values.map((item) => item.value) }
		: undefined;
}

const keysOf = (text: string): string[] | undefined => {
	const keys = text.split(".").map((key) => key.trim());
	return keys.every((key) => KEY.test(key))
		? keys.map((key) => key.replace(/^"|"$/g, ""))
		: undefined;
};

/** The plain data of a TOML file of tables, keys and one-line values; undefined if it has more. */
export function tomlData(
	text: string
): { readonly value: unknown } | undefined {
	const root: Record<string, unknown> = {};
	let table = root;
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.replace(/\s+#[^"']*$/, "").trim();
		if (line === "" || line.startsWith("#")) continue;
		const header = /^\[([^[\]]+)\]$/.exec(line);
		const keys = header ? keysOf(header[1]) : undefined;
		if (header) {
			if (!keys) return undefined;
			table = root;
			for (const key of keys) {
				const next = table[key] ?? (table[key] = {});
				if (typeof next !== "object" || next === null) return undefined;
				table = next as Record<string, unknown>;
			}
			continue;
		}
		const assignment = /^([^=]+?)\s*=\s*(.+)$/.exec(line);
		const key = assignment && keysOf(assignment[1]);
		const value = assignment && tomlValue(assignment[2].trim());
		if (!key || key.length !== 1 || !value) return undefined;
		table[key[0]] = value.value;
	}
	return { value: root };
}

/**
 * Whether the data a JSON or TOML file holds is the data a Luau module
 * returns, as Rojo builds a data file into a module; null when either isn't
 * plain data that is read here.
 */
export function isSameData(
	file: string,
	text: string,
	source: string
): boolean | null {
	const extension = path.posix.extname(file);
	const data =
		extension === ".json"
			? tryWith(() => ({ value: JSON.parse(text) as unknown })).unwrapOr(
					undefined
				)
			: extension === ".toml"
				? tomlData(text)
				: undefined;
	return data ? sameAsLuau(data.value, source) : null;
}
