"use client";

import { useEffect, useRef, type CSSProperties } from "react";
import { Arrow, SERVER_AT, STORE, STUDIO, type StudioRow } from "./hero-stage";
import { HeroStudio } from "./hero-studio";
import { N } from "./inventory";
import { player, restingFrame, type SceneControl } from "./story";
import { STUDIO_ICONS } from "./studio-icons";

const SYNCED: StudioRow[] = [
	...STUDIO.slice(0, SERVER_AT),
	[STORE[0], 2, STORE[2], STORE[3]],
	...STUDIO.slice(SERVER_AT),
];
// Rows Rojo adds on connect, in the order they arrive.
const ARRIVE = new Set([
	"Shared",
	"inventory",
	"item-catalog",
	"item-rarity",
	"inventory-service",
	"inventory-store",
	"inventory-controller",
	"inventory-input",
	"item-tooltip",
]);

function SyncExplorer() {
	let n = 0;
	return (
		<ul className="st-tree sy-tree">
			{SYNCED.map(([name, d, icon, fold], i) => {
				const arrives = ARRIVE.has(name);
				const style = {
					"--d": d,
					"--at": arrives ? (0.3 + 0.05 * n++).toFixed(2) : undefined,
				} as CSSProperties;
				return (
					<li
						key={i}
						className={arrives ? "sy-in" : undefined}
						style={style}
					>
						<Arrow fold={fold} />
						<span className="st-ic">{STUDIO_ICONS[icon]}</span>
						<span className="st-nm">
							<N name={name} />
						</span>
					</li>
				);
			})}
		</ul>
	);
}

function Rojo() {
	return (
		<div className="sy-rojo">
			<div className="sy-wbar">
				Rojo 7.8.0
				<svg viewBox="0 0 10 10" width="9" height="9">
					<path
						d="M1.5 1.5l7 7M8.5 1.5l-7 7"
						stroke="#cfcfcf"
						strokeWidth="1.3"
						strokeLinecap="round"
					/>
				</svg>
			</div>
			<div className="sy-body">
				<div className="sy-head">
					<span className="sy-logo" />
					<span className="sy-ver">7.8.0</span>
					<span className="sy-ago sy-on">
						just now
						<svg viewBox="0 0 16 16" width="16" height="16">
							<g
								fill="none"
								stroke="#bdbdbd"
								strokeWidth="1.3"
								strokeLinecap="round"
								strokeLinejoin="round"
							>
								<path d="M13.5 8A5.5 5.5 0 0 1 3.6 11.3M2.5 8a5.5 5.5 0 0 1 9.9-3.3" />
								<path d="M12.6 2.2v2.6H10M3.4 13.8v-2.6H6M5.6 8.2l1.6 1.6 3.2-3.4" />
							</g>
						</svg>
					</span>
				</div>
				<div className="sy-box">
					<div className="sy-off">
						<span className="sy-field">localhost</span>
						<span className="sy-field sy-port">34872</span>
					</div>
					<div className="sy-on">
						<span className="sy-name">my-game</span>
						<span className="sy-addr">localhost:34872</span>
					</div>
				</div>
				<div className="sy-btns">
					<span className="sy-btn sy-set">Settings</span>
					<span className="sy-btn sy-go">
						<span className="sy-off">Connect</span>
						<span className="sy-on">Disconnect</span>
					</span>
				</div>
			</div>
		</div>
	);
}

// Studio with the Rojo plugin floating over it: Connect, then the feature's
// folders fill the Explorer. --t runs from 0 to 1 and drives it all in CSS.
export function SyncScene({ onMount }: { onMount: (c: SceneControl) => void }) {
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const el = ref.current!;
		const show = (t: number) => el.style.setProperty("--t", t.toFixed(3));
		const clock = player(show);
		show(restingFrame());
		onMount({
			play: clock.play,
			dispose: clock.stop,
		});
		return clock.stop;
	}, [onMount]);
	return (
		<div className="sy-pos">
			<div ref={ref} className="sy">
				<HeroStudio explorer={<SyncExplorer />} />
				<Rojo />
			</div>
		</div>
	);
}
