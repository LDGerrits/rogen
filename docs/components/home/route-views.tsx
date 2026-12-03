"use client";

import {
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	type CSSProperties,
	type KeyboardEvent,
	type ReactNode,
} from "react";
import {
	Chevron,
	ClassIcon,
	FileIcon,
	hasChildren,
	IndentGuides,
	StudioWindow,
	Triangle,
	VsCodeWindow,
} from "../ide";
import type { Service } from "./explorer";
import { disk, Name, studio, studioClass, type DiskRow } from "./inventory";
import { useLang, type Lang } from "./lang";
import { delay } from "./more-link";

type ViewId = "mixed" | "folder" | "name";
type Row = DiskRow;

const sided = (colour?: Service) => colour === "server" || colour === "client";
const bare = (name: string) => name.replace(/@\w+/, "");
const marked = (name: string, colour: Service) => {
	const dot = name.lastIndexOf(".");
	return `${name.slice(0, dot)}@${colour}${name.slice(dot)}`;
};

function viewsOf(lang: Lang) {
	const rows = disk[lang];
	const head = rows.slice(0, 2);
	const files = rows.filter(
		([name, depth]) => depth > 1 && !name.endsWith("/")
	);
	const shared = files.filter(([, , , colour]) => !sided(colour));
	const folder = (colour: Service): Row[] => [
		[`${colour}/`, 2, "", colour],
		...files
			.filter((row) => row[3] === colour)
			.map(([name, , key]): Row => [bare(name), 3, key, colour]),
	];
	const named = files
		.map(([name, , key, colour]): Row => [
			sided(colour) ? marked(bare(name), colour!) : name,
			2,
			key,
			colour,
		])
		.sort((a, b) => a[0].localeCompare(b[0]));
	const views: Record<ViewId, { label: string; desc: string; rows: Row[] }> =
		{
			mixed: {
				label: "Folder and name",
				desc: "The client scripts share a client folder, and the two server scripts carry @server. Everything else goes to ReplicatedStorage through the * route.",
				rows,
			},
			folder: {
				label: "Folders",
				desc: "Each side gets a folder. In Studio, that folder disappears and its files sit directly in the feature's folder.",
				rows: [
					...head,
					...folder("client"),
					...folder("server"),
					...shared,
				],
			},
			name: {
				label: "Names",
				desc: "Each file that belongs on one side says so in its name.",
				rows: [...head, ...named],
			},
		};
	return views;
}
const ids: ViewId[] = ["mixed", "folder", "name"];
const MAX_ROWS = Math.max(...ids.map((id) => viewsOf("luau")[id].rows.length));

function DiskRows({ rows }: { rows: Row[] }) {
	const depths = rows.map((row) => ({ depth: row[1] }));
	return rows.map(([name, depth, key, colour], i) => {
		const folder = name.endsWith("/");
		return (
			<li
				key={`${name}${depth}`}
				style={
					{
						"--d": depth,
						transitionDelay: `${Math.min(i, 8) * 25}ms`,
					} as CSSProperties
				}
			>
				<IndentGuides depth={depth} />
				{folder && <Chevron open={hasChildren(depths, i)} />}
				{!folder && <FileIcon name={name} />}
				<Name
					name={name.replace(/\/$/, "")}
					colour={folder || key ? colour : undefined}
					folder={folder}
				/>
			</li>
		);
	});
}

export function RouteViews({ guide }: { guide: ReactNode }) {
	const lang = useLang();
	const views = viewsOf(lang);
	const [view, setView] = useState<ViewId>("mixed");
	const [shown, setShown] = useState<ViewId>("mixed");
	const [entering, setEntering] = useState(false);
	const toggle = useRef<HTMLDivElement>(null);
	const knob = useRef<HTMLSpanElement>(null);
	const buttons = useRef<(HTMLButtonElement | null)[]>([]);
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

	useLayoutEffect(() => {
		const measure = () => {
			const b = buttons.current[ids.indexOf(view)];
			if (!b || !knob.current || !toggle.current) return;
			knob.current.style.width = `${b.offsetWidth}px`;
			knob.current.style.transform = `translateX(${b.offsetLeft}px)`;
			toggle.current.dataset.ready = "";
		};
		measure();
		addEventListener("resize", measure);
		document.fonts?.ready.then(measure);
		return () => removeEventListener("resize", measure);
	}, [view]);

	useEffect(() => {
		if (!entering) return;
		let raf = requestAnimationFrame(() => {
			raf = requestAnimationFrame(() => setEntering(false));
		});
		return () => cancelAnimationFrame(raf);
	}, [entering]);

	useEffect(() => () => clearTimeout(timer.current), []);

	const select = (next: ViewId) => {
		setView(next);
		clearTimeout(timer.current);
		timer.current = setTimeout(() => {
			setShown(next);
			setEntering(true);
		}, 220);
	};

	const onKeyDown = (e: KeyboardEvent, i: number) => {
		if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
		const n =
			(i + (e.key === "ArrowRight" ? 1 : ids.length - 1)) % ids.length;
		buttons.current[n]?.focus();
		select(ids[n]);
	};

	const swapping = shown !== view || entering;

	return (
		<div className="routes-demo">
			<div className="rt-top rv" style={delay(120)}>
				<div
					ref={toggle}
					className="toggle"
					role="tablist"
					aria-label="Routing style"
				>
					<span ref={knob} className="knob" aria-hidden="true" />
					{ids.map((id, i) => (
						<button
							key={id}
							ref={(el) => {
								buttons.current[i] = el;
							}}
							type="button"
							role="tab"
							aria-selected={view === id}
							tabIndex={view === id ? 0 : -1}
							onClick={() => select(id)}
							onKeyDown={(e) => onKeyDown(e, i)}
						>
							{views[id].label}
						</button>
					))}
				</div>
			</div>
			<div className="rt-panes ide">
				<div className="rt-pane rv" style={delay(160)}>
					<VsCodeWindow title="my-game">
						<div className="ide-section">
							<Chevron open />
							MY-GAME
						</div>
						<ul
							className={`ide-tree${swapping ? " swap" : ""}`}
							style={{ "--rows": MAX_ROWS } as CSSProperties}
						>
							<DiskRows rows={views[shown].rows} />
						</ul>
					</VsCodeWindow>
					<p className="vdesc" aria-live="polite">
						{ids.map((id) => (
							<span
								key={id}
								aria-hidden={id !== view}
								data-on={id === view || undefined}
							>
								{views[id].desc}
							</span>
						))}
					</p>
				</div>
				<div className="rt-pane rv" style={delay(220)}>
					<StudioWindow>
						<ul className="ide-tree">
							{studio[lang].map(
								([, name, depth, icon], i, rows) => (
									<li
										key={i}
										style={
											{ "--d": depth } as CSSProperties
										}
									>
										<Triangle
											open={
												hasChildren(
													rows.map((row) => ({
														depth: row[2],
													})),
													i
												) || undefined
											}
										/>
										<ClassIcon
											name={studioClass(icon, name)}
										/>
										<span className="nm">{name}</span>
									</li>
								)
							)}
						</ul>
					</StudioWindow>
					<p className="vdesc">
						<span data-on>
							Studio shows the same result for each.
						</span>
					</p>
				</div>
			</div>
			<div className="rt-foot rv" style={delay(260)}>
				{guide}
			</div>
		</div>
	);
}
