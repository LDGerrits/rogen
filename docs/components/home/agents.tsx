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

type Row = [name: string, depth: number, open?: boolean, git?: "M" | "A"];

const FOLDER: Row[] = [
	["src", 0, true],
	["combat", 1],
	["inventory", 1, true],
	["inventory-hud@client.$", 2],
	["inventory-service@server.$", 2],
	["inventory-store@server.$", 2],
	["item-catalog.$", 2],
	["shop", 1],
];

// What an agent changed for one task: every file in one feature's folder.
const CHANGED: Row[] = [
	["src", 0, true],
	["combat", 1],
	["inventory", 1, true],
	["inventory-hud@client.$", 2, false, "M"],
	["inventory-service@server.$", 2, false, "M"],
	["inventory-store@server.$", 2],
	["item-catalog.$", 2, false, "M"],
	["item-sorting.$", 2, false, "A"],
	["shop", 1],
];

function TreeVisual({ rows, agent }: { rows: Row[]; agent?: boolean }) {
	const depths = rows.map(([, depth]) => ({ depth }));
	const changed = new Set(
		rows.flatMap(([, depth, , git], i) =>
			git
				? rows
						.slice(0, i)
						.filter(([, d]) => d < depth)
						.map(([n]) => n)
				: []
		)
	);
	return (
		<VsCodeWindow title="my-game" crop="explorer">
			<ul className="ide-tree">
				{rows.map(([name, depth, open, git], i) => {
					const file = name.includes(".");
					const both = (ext: string) => name.replace("$", ext);
					const luau = pascal(both("luau"));
					const side = name.includes("@client") ? "client" : "server";
					return (
						<li
							key={name}
							className={
								agent && name === "inventory"
									? "ag-feat"
									: undefined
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
							{agent && name === "inventory" && (
								<b className="ag-cursor">Agent</b>
							)}
							{git && (
								<b className={`ag-git ag-git-${git}`}>{git}</b>
							)}
							{!file && changed.has(name) && (
								<b className="ag-git ag-git-dot" />
							)}
						</li>
					);
				})}
			</ul>
		</VsCodeWindow>
	);
}

const visuals = [
	<TreeVisual key="folder" rows={FOLDER} agent />,
	<AgentStack key="stack" />,
	<TreeVisual key="changes" rows={CHANGED} />,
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
				/>
				<Cards cards={cards} className="ag-cards" />
			</div>
		</section>
	);
}
