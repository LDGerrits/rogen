"use client";

import {
	createContext,
	useContext,
	useEffect,
	useRef,
	useState,
	useSyncExternalStore,
	type CSSProperties,
	type ReactNode,
	type RefObject,
} from "react";
import { flushSync } from "react-dom";
import { FileIcon } from "../ide";
import { L, N, pascal } from "./inventory";
import { LangSwitch } from "./lang-switch";
import { STUDIO_ICONS } from "./studio-icons";

const SUFFIX = "@server";

interface Scene {
	typed: string;
	shown: string;
	rename: "" | "selected" | "editing" | "typing";
	focus: boolean;
	moved: boolean;
	hit: boolean;
}

const START: Scene = {
	typed: "",
	shown: "",
	rename: "",
	focus: true,
	moved: false,
	hit: false,
};
const END: Scene = {
	typed: SUFFIX,
	shown: SUFFIX,
	rename: "",
	focus: false,
	moved: true,
	hit: true,
};

const Stage = createContext<{
	scene: Scene;
	tree: RefObject<HTMLUListElement | null>;
}>({ scene: START, tree: { current: null } });

const noop = () => () => {};

const depth = (d: number) => ({ "--d": d }) as CSSProperties;

type Fold = "open" | "shut" | "";
export type StudioRow = [name: string, depth: number, icon: string, fold: Fold];

export const STUDIO: StudioRow[] = [
	["Workspace", 0, "Workspace", "shut"],
	["Players", 0, "Players", ""],
	["Lighting", 0, "Lighting", "shut"],
	["MaterialService", 0, "MaterialService", ""],
	["PluginGuiService", 0, "PluginGuiService", "shut"],
	["ReplicatedFirst", 0, "ReplicatedFirst", ""],
	["ReplicatedStorage", 0, "ReplicatedStorage", "open"],
	["Shared", 1, "Folder", "open"],
	["inventory", 2, "Folder", "open"],
	["item-catalog", 3, "ModuleScript", ""],
	["item-rarity", 3, "ModuleScript", ""],
	["RobloxPluginGuiService", 0, "RobloxPluginGuiService", "shut"],
	["ServerScriptService", 0, "ServerScriptService", "open"],
	["inventory", 1, "Folder", "open"],
	["inventory-service", 2, "ModuleScript", ""],
	["ServerStorage", 0, "ServerStorage", ""],
	["StarterGui", 0, "StarterGui", ""],
	["StarterPack", 0, "StarterPack", ""],
	["StarterPlayer", 0, "StarterPlayer", "open"],
	["StarterCharacterScripts", 1, "StarterCharacterScripts", ""],
	["StarterPlayerScripts", 1, "StarterCharacterScripts", "open"],
	["inventory", 2, "Folder", "open"],
	["inventory-controller", 3, "ModuleScript", ""],
	["inventory-input", 3, "ModuleScript", ""],
	["item-tooltip", 3, "ModuleScript", ""],
	["Teams", 0, "Teams", ""],
	["SoundService", 0, "SoundService", ""],
	["TextChatService", 0, "TextChatService", "shut"],
	["TestService", 0, "TestService", "shut"],
];
export const STORE: StudioRow = ["inventory-store", 3, "ModuleScript", ""];
const SHARED_AT = STUDIO.findIndex(([name]) => name === "item-catalog");
export const SERVER_AT =
	STUDIO.findIndex(([name]) => name === "inventory-service") + 1;

export function Arrow({ fold }: { fold: Fold }) {
	return (
		<span className="st-tri">
			{fold && (
				<svg viewBox="0 0 8 8" width="8" height="8">
					<path
						d={
							fold === "open"
								? "M.8 2h6.4L4 6.4z"
								: "M2 .8 6.4 4 2 7.2z"
						}
						fill="#d5d7dd"
					/>
				</svg>
			)}
		</span>
	);
}

function StudioItem({
	row: [name, d, icon, fold],
	store,
}: {
	row: StudioRow;
	store?: { moved: boolean; hit: boolean };
}) {
	return (
		<li
			className={store?.hit ? "hit" : undefined}
			data-store={store ? "" : undefined}
			style={depth(store?.moved ? 2 : d)}
		>
			<Arrow fold={fold} />
			<span className="st-ic">{STUDIO_ICONS[icon]}</span>
			<span className="st-nm">
				<N name={name} />
			</span>
		</li>
	);
}

export function StudioExplorer() {
	const { scene, tree } = useContext(Stage);
	const at = scene.moved ? SERVER_AT : SHARED_AT;
	const store = <StudioItem key="store" row={STORE} store={scene} />;
	return (
		<ul className="st-tree" ref={tree} data-fade="">
			{STUDIO.slice(0, at).map((row, i) => (
				<StudioItem key={i} row={row} />
			))}
			{store}
			{STUDIO.slice(at).map((row, i) => (
				<StudioItem key={at + i} row={row} />
			))}
		</ul>
	);
}

function Chev() {
	return (
		<span className="vs-chev">
			<svg viewBox="0 0 10 10">
				<path
					d="M2 3.5l3 3 3-3"
					fill="none"
					stroke="currentColor"
					strokeWidth="1.2"
				/>
			</svg>
		</span>
	);
}

const ext = (tsx?: boolean) => ({ luau: ".luau", ts: tsx ? ".tsx" : ".ts" });

function Ext({ tsx }: { tsx?: boolean }) {
	return <L {...ext(tsx)} />;
}

function Icon({ tsx }: { tsx?: boolean }) {
	const { luau, ts } = ext(tsx);
	return (
		<L
			luau={<FileIcon name={`x${luau}`} />}
			ts={<FileIcon name={`x${ts}`} />}
		/>
	);
}

type FileRow = [name: string, depth: number, kind?: "dir" | "tsx"];

const FILES_BEFORE: FileRow[] = [
	["src", 1, "dir"],
	["inventory", 2, "dir"],
	["client", 3, "dir"],
	["inventory-controller", 4],
	["inventory-input", 4],
	["item-tooltip", 4, "tsx"],
	["inventory-service@server", 3],
];
const FILES_AFTER: FileRow[] = [
	["item-catalog", 3],
	["item-rarity", 3],
];
const AROUND: [name: string, only?: "luau" | "ts"][] = [
	["default.rogen.json"],
	["rokit.toml", "luau"],
	["package.json", "ts"],
];

function Script({ name }: { name: string }) {
	const at = name.indexOf("@");
	if (at < 0) return name;
	return (
		<>
			{name.slice(0, at)}
			<span className="sfx">{name.slice(at)}</span>
		</>
	);
}

function FileItem({ row: [name, d, kind] }: { row: FileRow }) {
	return (
		<li style={depth(d)}>
			{kind === "dir" ? (
				<Chev />
			) : (
				<>
					<span className="vs-chev" />
					<Icon tsx={kind === "tsx"} />
				</>
			)}
			<span className="nm">
				{pascal(name) === name ? (
					<Script name={name} />
				) : (
					<L
						luau={<Script name={pascal(name)} />}
						ts={<Script name={name} />}
					/>
				)}
				{kind !== "dir" && <Ext tsx={kind === "tsx"} />}
			</span>
		</li>
	);
}

const LUAU = [
	'«k|local» «v|Stores» = «v|game»:«f|GetService»(«s|"DataStoreService"»)',
	'«k|local» «v|store» = «v|Stores»:«f|GetDataStore»(«s|"inventory"»)',
	"",
	"«k|local» «v|InventoryStore» = {}",
	"",
	"«k|function» «v|InventoryStore».«f|load»(«v|userId»: «t|number»)",
	"\t«k|local» «v|items» = «v|store»:«f|GetAsync»(«s|`player-»{«v|userId»}«s|`»)",
	"\t«c|return» «v|items» «k|or» {}",
	"«k|end»",
	"",
	"«k|function» «v|InventoryStore».«f|save»(«v|userId», «v|items»)",
	"\t«v|store»:«f|SetAsync»(«s|`player-»{«v|userId»}«s|`», «v|items»)",
	"«k|end»",
	"",
	"«c|return» «v|InventoryStore»",
];
const TS = [
	'«c|import» { «v|DataStoreService» } «c|from» «s|"@rbxts/services"»;',
	"",
	"«k|const» «v|store» =",
	'\t«v|DataStoreService».«f|GetDataStore»(«s|"inventory"»);',
	"",
	"«c|export» «k|function» «f|load»(«v|id»: «t|number») {",
	"\t«k|const» [«v|items»] = «v|store».«f|GetAsync»(«s|`player-»«k|${»«v|id»«k|}»«s|`»);",
	"\t«c|return» («v|items» «c|as» «t|string»[] | «t|undefined») ?? [];",
	"}",
	"",
	"«c|export» «k|function» «f|save»(«v|id»: «t|number», «v|items»: «t|string»[]) {",
	"\t«v|store».«f|SetAsync»(«s|`player-»«k|${»«v|id»«k|}»«s|`», «v|items»);",
	"}",
];

function Code({ lines, cursor }: { lines: string[]; cursor: number }) {
	return (
		<pre>
			{lines.map((line, i) => {
				const parts = line.split(/«(\w)\|(.*?)»/);
				return (
					<span key={i} className={i === cursor ? "l cur" : "l"}>
						{line
							? parts.map((part, j) =>
									j % 3 === 0 ? (
										part
									) : j % 3 === 2 ? (
										<span key={j} className={parts[j - 1]}>
											{part}
										</span>
									) : null
								)
							: " "}
					</span>
				);
			})}
		</pre>
	);
}

function CodeWindow({ scene }: { scene: Scene }) {
	const storeClass = [
		"sel",
		scene.focus && "focus",
		scene.rename && "renaming",
		scene.rename === "typing" && "typing",
	]
		.filter(Boolean)
		.join(" ");
	return (
		<div className="hs-win hs-code">
			<div className="vs-bar">
				<span className="hs-dots">
					<i />
					<i />
					<i />
				</span>
				<span className="vs-nav">
					<svg viewBox="0 0 16 16" width="16" height="16">
						<path
							d="M10 3 5 8l5 5"
							fill="none"
							stroke="#9d9d9d"
							strokeWidth="1.3"
						/>
					</svg>
					<svg viewBox="0 0 16 16" width="16" height="16">
						<path
							d="M6 3l5 5-5 5"
							fill="none"
							stroke="#5a5a5a"
							strokeWidth="1.3"
						/>
					</svg>
				</span>
				<span className="vs-cc">
					<svg viewBox="0 0 16 16" width="13" height="13">
						<circle
							cx="7"
							cy="7"
							r="4.3"
							fill="none"
							stroke="#9d9d9d"
							strokeWidth="1.3"
						/>
						<path
							d="m10.2 10.2 3.3 3.3"
							stroke="#9d9d9d"
							strokeWidth="1.3"
						/>
					</svg>
					my-game
				</span>
				<span className="vs-lay">
					<svg viewBox="0 0 16 16" width="16" height="16">
						<rect x="2" y="3" width="12" height="10" rx="1" />
						<path d="M6 3v10" />
						<path d="M2.5 3.5h3v9h-3z" fill="#9d9d9d" />
					</svg>
					<svg viewBox="0 0 16 16" width="16" height="16">
						<rect x="2" y="3" width="12" height="10" rx="1" />
						<path d="M2 9.5h12" />
					</svg>
					<svg viewBox="0 0 16 16" width="16" height="16">
						<rect x="2" y="3" width="12" height="10" rx="1" />
						<path d="M10 3v10" />
					</svg>
				</span>
			</div>
			<div className="vs-ed">
				<div className="vs-act">
					<span className="on">
						<svg viewBox="0 0 24 24">
							<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
							<path d="M14 3v5h5" />
						</svg>
					</span>
					<span>
						<svg viewBox="0 0 24 24">
							<circle cx="11" cy="11" r="6" />
							<path d="m20 20-4.2-4.2" />
						</svg>
					</span>
					<span>
						<svg viewBox="0 0 24 24">
							<circle cx="6" cy="6" r="2" />
							<circle cx="6" cy="18" r="2" />
							<circle cx="18" cy="8" r="2" />
							<path d="M6 8v8M18 10c0 4-8 3-11 7" />
						</svg>
					</span>
					<span>
						<svg viewBox="0 0 24 24">
							<rect x="4" y="4" width="7" height="7" />
							<rect x="13" y="13" width="7" height="7" />
							<rect x="4" y="13" width="7" height="7" />
							<path d="M16.5 4v6M13.5 7h6" />
						</svg>
					</span>
				</div>
				<div className="vs-side">
					<div className="vs-side-head">EXPLORER</div>
					<div className="vs-root">
						<Chev />
						MY-GAME
					</div>
					<ul className="vs-tree">
						{FILES_BEFORE.map((row, i) => (
							<FileItem key={i} row={row} />
						))}
						<li className={storeClass} style={depth(3)}>
							<span className="vs-chev" />
							<Icon />
							<span className="nm" data-fade="">
								<span
									className={
										scene.rename === "selected"
											? "base selected"
											: "base"
									}
								>
									<N name="inventory-store" />
								</span>
								<span className="sfx">{scene.typed}</span>
								<span className="caret" />
								<Ext />
							</span>
						</li>
						{FILES_AFTER.map((row, i) => (
							<FileItem key={i} row={row} />
						))}
						{AROUND.map(([name, only]) => (
							<li key={name} style={depth(1)} data-only={only}>
								<span className="vs-chev" />
								<FileIcon name={name} />
								<span className="nm dim">{name}</span>
							</li>
						))}
					</ul>
				</div>
				<div className="vs-main">
					<div className="vs-tabs">
						<span className="vs-tab on" data-fade="">
							<Icon />
							<span>
								<N name="inventory-store" />
								<span className="sfx">{scene.shown}</span>
								<Ext />
							</span>
							<span className="x">×</span>
						</span>
						<span className="vs-tab">
							<Icon />
							<span>
								<N name="inventory-service" />
								<span className="sfx">@server</span>
								<Ext />
							</span>
						</span>
					</div>
					<div className="vs-crumbs" data-fade="">
						src<i>›</i>
						<N name="inventory" />
						<i>›</i>
						<span>
							<N name="inventory-store" />
							{scene.shown}
							<Ext />
						</span>
					</div>
					<div className="vs-code">
						<div data-only="luau">
							<Code lines={LUAU} cursor={6} />
						</div>
						<div data-only="ts">
							<Code lines={TS} cursor={6} />
						</div>
					</div>
				</div>
			</div>
			<div className="vs-status">
				<div>
					<span className="remote">
						<svg
							width="12"
							height="12"
							viewBox="0 0 16 16"
							fill="none"
							stroke="currentColor"
							strokeWidth="1.6"
						>
							<path d="M2 6l4 4-4 4M14 2l-4 4 4 4" />
						</svg>
					</span>
					main
				</div>
				<div className="r">
					<span>Ln 7, Col 22</span>
					<span>Tab Size: 4</span>
					<span>UTF-8</span>
					<L luau="Luau" ts="TypeScript" />
				</div>
			</div>
		</div>
	);
}

class Stopped extends Error {}

export function HeroStage({
	children,
	studio,
}: {
	children: ReactNode;
	studio: ReactNode;
}) {
	const [scene, setScene] = useState(START);
	const reduced = useSyncExternalStore(
		noop,
		() => matchMedia("(prefers-reduced-motion: reduce)").matches,
		() => false
	);
	const hydrated = useSyncExternalStore(
		noop,
		() => true,
		() => false
	);
	const [paused, setPaused] = useState(false);
	const tree = useRef<HTMLUListElement>(null);
	const stage = useRef<HTMLDivElement>(null);
	const hold = useRef({ paused: false, hidden: false });

	useEffect(() => {
		hold.current.paused = paused;
	}, [paused]);

	useEffect(() => {
		const root = stage.current!;
		if (reduced) return;
		let stopped = false;
		const io = new IntersectionObserver(([e]) => {
			hold.current.hidden = !e.isIntersecting;
		});
		io.observe(root);

		const sleep = (ms: number) =>
			new Promise<void>((resolve, reject) =>
				setTimeout(
					() => (stopped ? reject(new Stopped()) : resolve()),
					ms
				)
			);
		const wait = async (ms: number) => {
			for (let t = 0; t < ms; t += 50) {
				while (hold.current.paused || hold.current.hidden)
					await sleep(100);
				await sleep(50);
			}
		};
		const set = (next: Partial<Scene>) =>
			setScene((s) => ({ ...s, ...next }));

		const move = () => {
			const ul = tree.current!;
			const rows = [...ul.children] as HTMLElement[];
			const scale = ul.getBoundingClientRect().width / ul.offsetWidth;
			const before = new Map(
				rows.map((r) => [r, r.getBoundingClientRect().top])
			);
			flushSync(() => set({ moved: true }));
			for (const r of rows) {
				const dy =
					(before.get(r)! - r.getBoundingClientRect().top) / scale;
				if (!dy) continue;
				r.animate(
					[
						{ transform: `translateY(${dy}px)` },
						{ transform: "none" },
					],
					{
						duration: "store" in r.dataset ? 1100 : 800,
						easing: "cubic-bezier(.45,.05,.2,1)",
					}
				);
			}
		};

		const reset = async () => {
			const parts = [
				...root.querySelectorAll<HTMLElement>("[data-fade]"),
			];
			const out = parts.map((p) =>
				p.animate([{ opacity: 1 }, { opacity: 0 }], {
					duration: 300,
					fill: "forwards",
				})
			);
			await sleep(320);
			flushSync(() => setScene(START));
			out.forEach((a) => a.cancel());
			parts.forEach((p) =>
				p.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 400 })
			);
			await sleep(400);
		};

		const play = async () => {
			for (;;) {
				await wait(2200);
				set({ rename: "selected" });
				await wait(700);
				set({ rename: "editing" });
				await wait(380);
				set({ rename: "typing" });
				for (let i = 1; i <= SUFFIX.length; i++) {
					set({ typed: SUFFIX.slice(0, i) });
					await wait(i === 1 ? 160 : 95 + Math.random() * 50);
				}
				set({ rename: "editing" });
				await wait(520);
				set({ rename: "", shown: SUFFIX });
				await wait(380);
				set({ hit: true });
				await wait(420);
				move();
				await wait(1500);
				set({ hit: false });
				await wait(2800);
				await reset();
			}
		};
		play().catch((e) => {
			if (!(e instanceof Stopped)) throw e;
		});

		return () => {
			stopped = true;
			io.disconnect();
		};
	}, [reduced]);

	const shown = reduced ? END : scene;

	return (
		<Stage.Provider value={{ scene: shown, tree }}>
			<div className="hero-in">
				<div className="hero-copy">
					{children}
					<div className="hs-ctl in-3">
						<LangSwitch className="langs-hero" />
						{hydrated && !reduced && (
							<button
								type="button"
								className="hs-pause"
								aria-label={
									paused
										? "Play the animation"
										: "Pause the animation"
								}
								onClick={() => setPaused((p) => !p)}
							>
								<svg viewBox="0 0 10 10" aria-hidden="true">
									{paused ? (
										<path d="M2 1l7 4-7 4z" />
									) : (
										<>
											<rect
												x="1.5"
												y="1"
												width="2.4"
												height="8"
												rx=".6"
											/>
											<rect
												x="6.1"
												y="1"
												width="2.4"
												height="8"
												rx=".6"
											/>
										</>
									)}
								</svg>
								{paused ? "Play" : "Pause"}
							</button>
						)}
					</div>
				</div>
				<div className="hs">
					<div className="hs-frame">
						<div className="hs-fit">
							<div
								ref={stage}
								className="hs-stage"
								role="img"
								aria-label="VS Code renames inventory-store to inventory-store@server, and Roblox Studio's Explorer moves it from ReplicatedStorage to ServerScriptService."
							>
								<div aria-hidden="true">
									{studio}
									<CodeWindow scene={shown} />
								</div>
							</div>
						</div>
					</div>
				</div>
			</div>
		</Stage.Provider>
	);
}
