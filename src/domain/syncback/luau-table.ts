import { isSameJson } from "../../base/objects.js";

const ESCAPES: Readonly<Record<string, string>> = {
	n: "\n",
	t: "\t",
	r: "\r",
	"\\": "\\",
	'"': '"',
	"'": "'",
};

const NUMBER = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/;

const IDENTIFIER = /^[A-Za-z_]\w*/;

/** A Luau table constructor that holds only plain data, as Rojo writes a data file. */
class TableReader {
	private at = 0;

	constructor(private readonly text: string) {}

	read(): { readonly value: unknown } | undefined {
		this.space();
		if (!this.text.startsWith("return", this.at)) return undefined;
		this.at += "return".length;
		const value = this.value();
		this.space();
		return value !== undefined && this.at === this.text.length
			? { value: value.read }
			: undefined;
	}

	private space(): void {
		while (/\s/.test(this.text[this.at] ?? "")) this.at++;
	}

	private take(token: string): boolean {
		this.space();
		if (!this.text.startsWith(token, this.at)) return false;
		this.at += token.length;
		return true;
	}

	private value(): { read: unknown } | undefined {
		this.space();
		const rest = this.text.slice(this.at);
		if (rest.startsWith("{")) return this.table();
		if (rest.startsWith('"')) return this.string();
		for (const [word, read] of [
			["true", true],
			["false", false],
			["nil", undefined],
		] as const)
			if (rest.startsWith(word) && !/^\w/.test(rest.slice(word.length))) {
				this.at += word.length;
				return { read };
			}
		const number = NUMBER.exec(rest);
		if (!number) return undefined;
		this.at += number[0].length;
		return { read: Number(number[0]) };
	}

	private string(): { read: unknown } | undefined {
		let out = "";
		for (let at = this.at + 1; at < this.text.length; at++) {
			const char = this.text[at];
			if (char === '"') {
				this.at = at + 1;
				return { read: out };
			}
			if (char !== "\\") {
				out += char;
				continue;
			}
			const escaped = ESCAPES[this.text[++at]];
			if (escaped === undefined) return undefined;
			out += escaped;
		}
		return undefined;
	}

	private table(): { read: unknown } | undefined {
		this.take("{");
		const list: unknown[] = [];
		const map: Record<string, unknown> = {};
		let keyed = false;
		while (!this.take("}")) {
			const key = this.key();
			if (key === null) return undefined;
			const value = this.value();
			if (value === undefined) return undefined;
			if (key === undefined) list.push(value.read);
			else {
				keyed = true;
				if (value.read !== undefined) map[key] = value.read;
			}
			if (
				!this.take(",") &&
				!this.take(";") &&
				!this.text.startsWith("}", this.at)
			)
				return undefined;
		}
		return keyed && list.length > 0
			? undefined
			: { read: keyed ? map : list };
	}

	/** The key of an entry, undefined for a positional one, null if malformed. */
	private key(): string | undefined | null {
		this.space();
		const named = IDENTIFIER.exec(this.text.slice(this.at));
		const after = this.at + (named?.[0].length ?? 0);
		if (named && /^\s*=(?!=)/.test(this.text.slice(after))) {
			this.at = after;
			this.take("=");
			return named[0];
		}
		if (this.text.startsWith("[", this.at)) {
			this.at++;
			const quoted = this.string();
			if (typeof quoted?.read !== "string" || !this.take("]"))
				return null;
			return this.take("=") ? quoted.read : null;
		}
		return undefined;
	}
}

function plain(value: unknown): unknown {
	if (Array.isArray(value)) return value.length === 0 ? {} : value.map(plain);
	if (typeof value !== "object" || value === null) return value ?? undefined;
	return Object.fromEntries(
		Object.entries(value)
			.filter(([, held]) => held !== null && held !== undefined)
			.map(([key, held]) => [key, plain(held)])
	);
}

/**
 * Whether the data a JSON file holds is the data a Luau source returns, as
 * Rojo builds a data file into a module; null when the source isn't plain data.
 */
export function sameAsLuau(json: unknown, source: string): boolean | null {
	const read = luauTable(source);
	return read ? isSameJson(plain(json), plain(read.value)) : null;
}

/**
 * The plain data a Luau source returns, when it is a table of strings,
 * numbers, booleans and tables; undefined when it is anything else.
 */
export function luauTable(
	source: string
): { readonly value: unknown } | undefined {
	return new TableReader(source).read();
}
