import type { ReactNode } from "react";
import type { Service } from "./explorer";
import type { Lang } from "./lang-script";

// "$" is the script extension and "$x" the JSX one, so one list serves both languages.
export const ext = (name: string, lang: Lang) =>
	name
		.replaceAll("$x", lang === "ts" ? "tsx" : "luau")
		.replaceAll("$", lang === "ts" ? "ts" : "luau");

const KEEP = new Set([
	"src",
	"client",
	"server",
	"shared",
	"common",
	"lobby",
	"match",
	"my-game",
]);

/** Luau spells a feature or file in PascalCase, where roblox-ts uses kebab-case. */
export const pascal = (name: string) => {
	const [, base, rest] = /^([^@./]*)(.*)$/.exec(name)!;
	if (!base || KEEP.has(base) || /\.(json|toml)$/.test(name)) return name;
	return (
		base
			.split("-")
			.map((word) => word.charAt(0).toUpperCase() + word.slice(1))
			.join("") + rest
	);
};

export const named = (name: string, lang: Lang) =>
	lang === "ts" ? name : pascal(name);

/** A kebab-case name, shown in PascalCase while Luau is picked. */
export function N({ name }: { name: string }) {
	const luau = pascal(name);
	return luau === name ? name : <L luau={luau} ts={name} />;
}

export function L({ luau, ts }: { luau: ReactNode; ts: ReactNode }) {
	return (
		<>
			<span data-only="luau">{luau}</span>
			<span data-only="ts">{ts}</span>
		</>
	);
}

export function Name({
	name,
	colour,
	folder,
}: {
	name: string;
	colour?: Service;
	folder?: boolean;
}) {
	if (folder && (colour === "server" || colour === "client"))
		return <span className={`nm c-${colour}`}>{name}</span>;
	const at = name.indexOf("@");
	if (at < 0) return <span className="nm">{name}</span>;
	const dot = name.lastIndexOf(".");
	return (
		<span className="nm">
			{name.slice(0, at)}
			<span className={`c-${colour}`}>{name.slice(at, dot)}</span>
			{name.slice(dot)}
		</span>
	);
}
