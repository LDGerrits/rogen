import type { CSSProperties } from "react";
import {
	Chevron,
	FileIcon,
	hasChildren,
	IndentGuides,
	VsCodeWindow,
} from "../ide";
import { AgentStack } from "./agent-windows";
import { L, N, Name, pascal } from "./inventory";
import { Cards, type Card } from "./cards";
import { AGENTS } from "./copy";
import { SectionHead } from "./section-head";

const FOLDER: [name: string, depth: number, open?: boolean][] = [
	["src", 0, true],
	["combat", 1],
	["inventory", 1, true],
	["inventory-hud@client.$", 2],
	["inventory-service@server.$", 2],
	["inventory-store@server.$", 2],
	["item-catalog.$", 2],
	["shop", 1],
];

function FolderVisual() {
	const depths = FOLDER.map(([, depth]) => ({ depth }));
	return (
		<VsCodeWindow title="my-game" crop="explorer">
			<ul className="ide-tree">
				{FOLDER.map(([name, depth, open], i) => {
					const file = name.includes(".");
					const both = (ext: string) => name.replace("$", ext);
					const luau = pascal(both("luau"));
					const side = name.includes("@client") ? "client" : "server";
					return (
						<li
							key={name}
							className={
								name === "inventory" ? "ag-feat" : undefined
							}
							style={{ "--d": depth } as CSSProperties}
						>
							<IndentGuides depth={depth} />
							{file ? (
								<L
									luau={
										<>
											<FileIcon name={luau} />
											<Name name={luau} colour={side} />
										</>
									}
									ts={
										<>
											<FileIcon name={both("ts")} />
											<Name
												name={both("ts")}
												colour={side}
											/>
										</>
									}
								/>
							) : (
								<>
									<Chevron
										open={!!open && hasChildren(depths, i)}
									/>
									<span className="nm">
										<N name={name} />
									</span>
								</>
							)}
							{name === "inventory" && (
								<b className="ag-cursor">Agent</b>
							)}
						</li>
					);
				})}
			</ul>
		</VsCodeWindow>
	);
}

const RULES = [
	["c", "<!-- rogen -->"],
	["h", "## Rogen"],
	["", ""],
	[
		"",
		"- Run `rogen where <path>` to see where a file lands and how to require it.",
	],
	[
		"",
		"- After you add, move or delete files, run `rogen check <paths>` and fix what it prints.",
	],
	["c", "<!-- /rogen -->"],
];

function RulesVisual() {
	return (
		<VsCodeWindow title="my-game" crop="editor">
			<div className="ide-tabbar">
				<span className="ide-tab">
					<FileIcon name="AGENTS.md" />
					AGENTS.md
				</span>
			</div>
			<ol className="ide-code ag-md">
				{RULES.map(([kind, text], i) => (
					<li key={i}>
						<i>{i + 1}</i>
						<span className={kind ? `md-${kind}` : undefined}>
							{text.split(/(`[^`]+`)/).map((part, j) =>
								part.startsWith("`") ? (
									<span key={j} className="md-code">
										{part}
									</span>
								) : (
									part
								)
							)}
						</span>
					</li>
				))}
			</ol>
		</VsCodeWindow>
	);
}

const visuals = [
	<FolderVisual key="folder" />,
	<AgentStack key="stack" />,
	<RulesVisual key="rules" />,
];
const cards: Card[] = AGENTS.items.map((item, i) => ({
	...item,
	visual: visuals[i],
}));

export function Agents() {
	return (
		<section className="sec agents" aria-labelledby="ag-h">
			<div className="wrap">
				<SectionHead
					id="ag-h"
					label={AGENTS.label}
					title={AGENTS.title}
					muted={AGENTS.muted}
				/>
				<Cards cards={cards} className="ag-cards" />
			</div>
		</section>
	);
}
