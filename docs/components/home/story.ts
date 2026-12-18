import { LUAU_ICON, setiOf } from "../ide";
import { ROUTES } from "./copy";
import { named, pascal } from "./inventory";
import type { Lang } from "./lang-script";

type Ease = "io" | "out";
type Track = [state: string, from: number, to: number, ease: Ease];
type State = Record<string, number>;

interface Words {
	lang: Lang;
	ext: string;
	client: string[];
	path: string;
}
type Side = [folder: string, files: string[]];
const FEATURE = "inventory";
const FILE = "inventory-service";
const SERVER = [FILE, "inventory-store"];
const SHARED = ["item-catalog", "item-rarity"];
const CLIENT = ["inventory-controller", "inventory-input", "item-tooltip"];
const ADDRESS = "localhost:34872";
const WORDS: Record<Lang, Words> = {
	luau: {
		lang: "luau",
		ext: ".luau",
		client: CLIENT.map((n) => pascal(n) + ".luau"),
		path: "src/Inventory/server/InventoryService.luau",
	},
	ts: {
		lang: "ts",
		ext: ".ts",
		client: [
			"inventory-controller.ts",
			"inventory-input.ts",
			"item-tooltip.tsx",
		],
		path: "out/inventory/server/inventory-service.luau",
	},
};
let W = WORDS.luau;

// The disk tree under src/inventory: one routing folder per side.
const diskSides = (): Side[] => [
	["client", W.client],
	["server", SERVER.map((n) => named(n, W.lang) + W.ext)],
	["shared", SHARED.map((n) => named(n, W.lang) + W.ext)],
];
// The walk goes from the client folder down to the server folder.
const WALK = 1 + CLIENT.length;

const STEPS: Track[][] = [
	[
		["r0", 0.1, 0.3, "out"],
		["r1", 0.3, 0.5, "out"],
		["r2", 0.5, 0.7, "out"],
		["r3", 0.7, 0.9, "out"],
	],
	[
		["walk", 0, 0.45, "io"],
		["found", 0.4, 0.55, "out"],
		["route", 0.55, 0.75, "out"],
	],
	[
		["cmd", 0, 0.25, "io"],
		["o0", 0.3, 0.36, "out"],
		["proj", 0.34, 0.7, "out"],
		["o1", 0.72, 0.78, "out"],
		["o2", 0.78, 0.84, "out"],
	],
];

const M = {
	tree: 13,
	code: 12.5,
	row: 22,
	line: 22,
	head: 35,
	pad: 14,
	cpad: 14,
	pady: 12,
	tab: 12,
	ind: "  ",
};

type Rect = [x: number, y: number, w: number, h: number];
interface SceneSpec {
	w: number;
	h: number;
	config?: Rect;
	vsc?: Rect;
	serve?: Rect;
	/** Ends at the card's bottom edge, so the terminal at its foot stays in view. */
	keep?: boolean;
}
// How far a window runs past the card's right and bottom edges.
const OVERHANG = 40;
// One scene per step, each showing only the windows that step needs.
const SCENES: SceneSpec[] = [
	{ w: 500, h: 284, config: [0, 0, 500, 284] },
	{ w: 700, h: 372, vsc: [0, 0, 700, 372] },
	{ w: 580, h: 420, serve: [0, 0, 580, 420], keep: true },
];

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const bez = (x1: number, y1: number, x2: number, y2: number) => (t: number) => {
	if (t <= 0) return 0;
	if (t >= 1) return 1;
	let lo = 0;
	let hi = 1;
	let x = t;
	for (let i = 0; i < 24; i++) {
		x = (lo + hi) / 2;
		const bx =
			3 * x1 * x * (1 - x) ** 2 + 3 * x2 * x * x * (1 - x) + x ** 3;
		if (bx < t) lo = x;
		else hi = x;
	}
	return 3 * y1 * x * (1 - x) ** 2 + 3 * y2 * x * x * (1 - x) + x ** 3;
};
const EASE: Record<Ease, (t: number) => number> = {
	io: bez(0.65, 0, 0.35, 1),
	out: bez(0.16, 1, 0.3, 1),
};

const stateAfter = (stepsPlayed: number) => {
	const S: State = {};
	STEPS.forEach((tracks, i) => {
		const t = clamp(stepsPlayed - i);
		tracks.forEach(([k, a, b, e]) => {
			S[k] = EASE[e](clamp((t - a) / (b - a)));
		});
	});
	return S;
};

const px = (r: Rect) =>
	`left:${r[0]}px;top:${r[1]}px;width:${r[2]}px;height:${r[3]}px`;
const line = (html: string, attrs = "") =>
	`<span class="l"${attrs}><span class="tx">${html}</span></span>`;
const k = (s: string) => `<span class="k">"${s}"</span>`;
const s = (v: string) => `<span class="s">"${v}"</span>`;

const trafficLights = '<span class="ide-tl"><i></i><i></i><i></i></span>';
const bar = (title: string) =>
	`<div class="ide-bar">${trafficLights}<b>${title}</b></div>`;
const tabs = (name: string, lights = true) =>
	`<div class="ed-tabs">${lights ? trafficLights : ""}<span class="tab front">${name}</span></div>`;
const chev = (open: boolean) =>
	`<svg class="ide-chev" viewBox="0 0 16 16"><path d="${open ? "M4 6l4 4 4-4" : "M6 4l4 4-4 4"}"/></svg>`;
const fileIcon = (name: string) => {
	const seti = setiOf(name);
	return seti
		? `<span class="ide-fi seti ${seti[1]}">${seti[0]}</span>`
		: `<span class="ide-fi luau"><svg viewBox="0 0 60 60"><path fill-rule="evenodd" d="${LUAU_ICON}"/></svg></span>`;
};
const folderRow = (name: string, depth: number) =>
	`<li style="--d:${depth}">${chev(true)}<span class="nm">${name}</span></li>`;
const diskHTML = () =>
	`<div class="ide-section">${chev(true)}MY-GAME</div><ul class="tree dt"><span class="band"></span>${folderRow("src", 0)}${folderRow(`<span class="feat">${named(FEATURE, W.lang)}</span>`, 1)}${diskSides()
		.map(
			([side, files]) =>
				folderRow(
					side === "server"
						? `<span class="feat">${side}</span>`
						: side,
					2
				) +
				files
					.map(
						(f) =>
							`<li style="--d:3">${fileIcon(f)}<span class="nm">${f}</span></li>`
					)
					.join("")
		)
		.join("")}</ul>`;
const routeLines = (i: string) =>
	ROUTES.map(([key, v], n) =>
		line(
			`${i}${k(key)}: ${s(v)}${n < ROUTES.length - 1 ? "," : ""}`,
			` data-r="${n}"${n ? "" : " data-hit"}`
		)
	).join("");
const configHTML = () => {
	const i = M.ind;
	return `<div class="routes">${line("{")}${line(`${i}${k("name")}: ${s("my-game")},`)}${line(`${i}${k("routes")}: {`)}${routeLines(i + i)}${line(`${i}},`)}${line(`${i}${k("tree")}: { ${k("$className")}: ${s("DataModel")} }`)}${line("}")}</div>`;
};
const routesHTML = () =>
	`<div class="routes">${line(`${k("routes")}: {`)}${routeLines(M.ind)}${line("}")}</div>`;
const projHTML = () => {
	const i = M.ind;
	const rows = [
		'<span class="crumb">tree › ServerScriptService</span>',
		`<span class="q">"</span><span class="feat">${named(FEATURE, W.lang)}</span><span class="q">"</span>: {`,
		`${i}${k("$className")}: ${s("Folder")},`,
		`${i}<span class="key">"${named(FILE, W.lang)}"</span>: {`,
		`${i}${i}${k("$path")}: {`,
		`${i}${i}${i}${k("optional")}: <span class="val">"${W.path}"</span>`,
		`${i}${i}}`,
		`${i}},`,
		`${i}…`,
		"}",
	];
	return `<div class="proj">${rows.map((r, n) => line(r, ` data-p="${n}"`)).join("")}</div>`;
};
const OUTPUT = [
	"rogen serve · default.rogen.json",
	`Serving my-game at ${ADDRESS} · http://${ADDRESS}/`,
	"  In Studio, press Connect in the Rojo plugin.",
];
const serveHTML = () =>
	`${tabs("default.project.json")}<div class="code">${projHTML()}</div><div class="ide-panel"><div class="ide-tabs"><span>PROBLEMS</span><span>OUTPUT</span><span class="on">TERMINAL</span></div><div class="ide-term"><span class="ln"><span class="ps">my-game %</span> <span class="typed"></span></span>${OUTPUT.map((o, n) => `<span class="ln" data-o="${n}">${o}</span>`).join("")}</div></div>`;
interface Scene {
	spec: SceneSpec;
	el: HTMLDivElement;
	paint: (S: State) => void;
}

function makeScene(C: SceneSpec): Scene {
	const el = document.createElement("div");
	el.className = "stage ide";
	el.style.cssText = `width:${C.w}px;height:${C.h}px;--tree:${M.tree}px;--code:${M.code}px;--row:${M.row}px;--line:${M.line}px;--head:${M.head}px;--pad:${M.pad}px;--cpad:${M.cpad}px;--pady:${M.pady}px;--tab:${M.tab}px`;
	let h = "";
	if (C.config)
		h += `<div class="pane p-config ide-win ide-ed" style="${px(C.config)}">${tabs("default.rogen.json")}<div class="code">${configHTML()}</div></div>`;
	if (C.vsc)
		h += `<div class="pane p-vsc ide-win ide-vs" style="${px(C.vsc)}">${bar("my-game")}<div class="vsc-body"><div class="p-disk">${diskHTML()}</div><div class="p-routes ide-ed">${tabs("default.rogen.json", false)}<div class="code">${routesHTML()}</div></div></div></div>`;
	if (C.serve)
		h += `<div class="pane p-serve ide-win ide-ed" style="${px(C.serve)}">${serveHTML()}</div>`;
	el.innerHTML = h;

	const q = <T extends Element = HTMLElement>(sel: string) =>
		el.querySelector<T>(sel);
	const qa = <T extends Element = HTMLElement>(sel: string) => [
		...el.querySelectorAll<T>(sel),
	];
	const lights: [HTMLElement[], string][] = (
		[
			[".p-disk .feat", "found"],
			[".p-routes [data-hit]", "route"],
		] as const
	).map(([sel, key]) => [qa(sel), key]);
	const codeLines = qa(".routes .l");
	const projLines = qa(".proj .l");
	const outLines = qa("[data-o]");
	const typed = q(".typed");
	const paint = (S: State) => {
		const v = (n: number) => n.toFixed(3);
		lights.forEach(([els, key]) =>
			els.forEach((e) => e.style.setProperty("--v", v(S[key])))
		);
		const band = q(".p-disk .band");
		if (band)
			band.style.transform = `translateY(${(S.walk * WALK * M.row).toFixed(1)}px)`;
		// Routes type in one by one, pushing the lines below them down.
		let y = 0;
		codeLines.forEach((l) => {
			const r = l.dataset.r;
			const grow = r === undefined || !C.config ? 1 : S[`r${r}`];
			l.style.top = `calc(var(--line) * ${y.toFixed(3)})`;
			l.style.opacity = v(grow);
			y += grow;
		});
		projLines.forEach((l, n) => {
			const p = clamp(S.proj * projLines.length - n);
			l.style.top = `calc(var(--line) * ${n})`;
			l.style.opacity = v(p);
		});
		if (typed)
			typed.textContent = "rogen serve".slice(0, Math.round(S.cmd * 11));
		outLines.forEach((l, n) => (l.style.opacity = v(S[`o${n}`])));
	};

	return { spec: C, el, paint };
}

// A scene waits at its first frame until its card first opens, then plays
// once; with reduced motion it shows its last frame and never plays.
export const restingFrame = () =>
	matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : 0;

export interface SceneControl {
	/** Plays the step from its start. */
	play(): void;
	dispose(): void;
}

// Plays t from 0 to 1 over two seconds, calling show on each frame.
export function player(show: (t: number) => void) {
	let loop = 0;
	return {
		play() {
			cancelAnimationFrame(loop);
			const start = performance.now();
			const tick = (now: number) => {
				const t = clamp((now - start) / 2000);
				show(t);
				loop = t < 1 ? requestAnimationFrame(tick) : 0;
			};
			loop = requestAnimationFrame(tick);
		},
		stop: () => cancelAnimationFrame(loop),
	};
}

export function mountCard(
	field: HTMLElement,
	lang: Lang,
	step: number
): SceneControl {
	W = WORDS[lang];
	const sc = makeScene(SCENES[step]);
	field.appendChild(sc.el);
	let shown = restingFrame();
	const show = (t: number) => {
		shown = t;
		sc.paint(stateAfter(step + t));
	};
	const clock = player(show);
	const narrow = matchMedia("(max-width: 999px)");
	const box = field.parentElement!;
	const panes = [...sc.el.querySelectorAll<HTMLElement>(".pane")];
	const grow = (h: number) => {
		sc.el.style.height = `${h}px`;
		panes.forEach((pane) => (pane.style.height = `${h}px`));
	};
	// On a phone the window fits the card. On a desktop it runs off the
	// card's right and bottom edges, as Studio does in the last card.
	const fit = () => {
		if (!field.clientWidth) return;
		const bleed = !narrow.matches;
		field.classList.toggle("bleed", bleed);
		if (!bleed) {
			const scale = Math.min(1.25, (field.clientWidth - 16) / sc.spec.w);
			box.style.minHeight = `${Math.ceil(sc.spec.h * scale + 24)}px`;
			grow(sc.spec.h);
			sc.el.style.transform = `scale(${scale.toFixed(4)})`;
		} else {
			box.style.minHeight = "";
			const card = box.parentElement!;
			const right = card.clientWidth - box.offsetLeft;
			const bottom = card.clientHeight - box.offsetTop;
			const scale = Math.min(1.4, (right + OVERHANG) / sc.spec.w);
			const end = sc.spec.keep ? bottom : bottom + OVERHANG;
			grow(Math.max(sc.spec.h, end / scale));
			sc.el.style.transform = `scale(${scale.toFixed(4)})`;
		}
		show(shown);
	};
	const ro = new ResizeObserver(fit);
	ro.observe(field);
	document.fonts?.ready.then(fit);

	return {
		play: clock.play,
		dispose() {
			ro.disconnect();
			clock.stop();
			sc.el.remove();
		},
	};
}
