import type { CSSProperties, ReactNode } from "react";
import {
	Chevron,
	FileIcon,
	hasChildren,
	IndentGuides,
	VsCodeWindow,
} from "../ide";
import { Cards, type Card } from "./cards";
import { WHY } from "./copy";
import { ext, Name, named } from "./inventory";
import type { Lang } from "./lang-script";
import { SectionHead } from "./section-head";

export type Row = [name: string, depth: number, mark?: "sel" | "shut"];

const FEATURE: Row[] = [
	["src/", 0],
	["shop/", 1, "sel"],
	["client/", 2],
	["shop-window.$x", 3],
	["server/", 2],
	["purchase-service.$", 3],
	["trading/", 1],
	["trade-service@server.$", 2],
	["trade-window@client.$x", 2],
	["trade-rules.$", 2],
];

const PLACES: Row[] = [
	["src/", 0],
	["common/", 1],
	["shop/", 2],
	["item-catalog.$", 3],
	["shop-service@server.$", 3],
	["lobby/", 1, "shut"],
	["match/", 1],
	["shop/", 2],
	["item-catalog.$", 3, "sel"],
	["lobby.rogen.json", 0],
	["match.rogen.json", 0],
];

// Each command's own output (rc.3), on the sample game.
const RUNS: [command: string, output: string[]][] = [
	["rogen build -o game.rbxl", ["Built game.rbxl."]],
	["rogen sourcemap -o sourcemap.json", ["Wrote sourcemap.json."]],
	[
		"rogen serve",
		[
			"rogen serve · default.rogen.json",
			"Serving my-game at localhost:34872 · http://localhost:34872/",
			"  In Studio, press Connect in the Rojo plugin.",
		],
	],
];

function Commands() {
	return (
		<VsCodeWindow title="my-game" crop="editor">
			<div className="ide-tabs">
				<span>PROBLEMS</span>
				<span>OUTPUT</span>
				<span className="on">TERMINAL</span>
			</div>
			<div className="ide-term fv-term">
				{RUNS.map(([command, output]) => (
					<div key={command} className="fv-run">
						<span className="ln">
							<span className="ps">my-game %</span> {command}
						</span>
						{output.map((line) => (
							<span key={line} className="ln dim">
								{line}
							</span>
						))}
					</div>
				))}
			</div>
		</VsCodeWindow>
	);
}

const sideOf = (name: string) =>
	/(^|@)server\b/.test(name)
		? "server"
		: /(^|@)client\b/.test(name)
			? "client"
			: undefined;

export function Explorer({ rows, lang }: { rows: Row[]; lang: Lang }) {
	const depths = rows.map(([, depth]) => ({ depth }));
	return (
		<ul className="ide-tree">
			{rows.map(([raw, depth, mark], i) => {
				const name = named(ext(raw, lang), lang).replace(/\/$/, "");
				const folder = raw.endsWith("/");
				return (
					<li
						key={i}
						className={mark === "sel" ? "sel" : undefined}
						style={{ "--d": depth } as CSSProperties}
					>
						<IndentGuides depth={depth} />
						{folder ? (
							<Chevron
								open={mark !== "shut" && hasChildren(depths, i)}
							/>
						) : (
							<FileIcon name={name} />
						)}
						<Name
							name={name}
							colour={sideOf(name)}
							folder={folder}
						/>
					</li>
				);
			})}
		</ul>
	);
}

function Both({
	render,
	crop,
}: {
	render: (lang: Lang) => ReactNode;
	crop: "explorer" | "editor";
}) {
	return (["luau", "ts"] as const).map((lang) => (
		<div key={lang} data-only={lang}>
			<VsCodeWindow title="my-game" crop={crop}>
				{render(lang)}
			</VsCodeWindow>
		</div>
	));
}

const visuals = [
	<Both
		key="feature"
		crop="explorer"
		render={(lang) => <Explorer rows={FEATURE} lang={lang} />}
	/>,
	<Both
		key="places"
		crop="explorer"
		render={(lang) => <Explorer rows={PLACES} lang={lang} />}
	/>,
	<Commands key="commands" />,
];
const cards: Card[] = WHY.items.map((item, i) => ({
	...item,
	visual: visuals[i],
}));

export function Features() {
	return (
		<section className="sec why" aria-labelledby="why-h">
			<div className="wrap">
				<SectionHead
					id="why-h"
					label={WHY.label}
					title={WHY.title}
					muted={WHY.muted}
				/>
				<Cards cards={cards} className="why-cards" />
			</div>
		</section>
	);
}
