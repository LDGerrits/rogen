"use client";

import Link from "next/link";
import {
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
	type ReactNode,
} from "react";
import { ROUTING, type Item } from "./copy";
import { Inline } from "./inline";
import { named } from "./inventory";
import { useLang, type Lang } from "./lang";
import { SectionHead } from "./section-head";
import { mountCard, type SceneControl } from "./story";
import { SyncScene } from "./sync-scene";

interface Step extends Item {
	caption: string;
	label: string;
}

const stepsFor = (lang: Lang): Step[] => {
	const out = lang === "ts" ? "out" : "src";
	const feature = named("inventory", lang);
	const service = named("inventory-service", lang);
	const extra: [caption: string, label: string][] = [
		[
			"Config",
			"default.rogen.json with four routes: server to ServerScriptService, client to StarterPlayer/StarterPlayerScripts, and shared and * to ReplicatedStorage/Shared.",
		],
		[
			"Feature",
			`VS Code shows src/${feature} split into client, server and shared folders, beside default.rogen.json. Selecting the server folder lights up the server route.`,
		],
		[
			"Serve",
			`The terminal runs rogen serve, which writes default.project.json and serves my-game at localhost:34872. The project file holds an ${service} entry pointing at ${out}/${feature}/server/${service}.luau.`,
		],
		[
			"Sync",
			`In Roblox Studio, the Rojo plugin connects to my-game, and the Explorer fills with an ${feature} folder under ReplicatedStorage/Shared, ServerScriptService and StarterPlayerScripts, each holding that side's scripts.`,
		],
	];
	return ROUTING.steps.map((step, i) => ({
		...step,
		caption: extra[i][0],
		label: extra[i][1],
	}));
};

type Mount = (c: SceneControl) => void;

function Scene({
	lang,
	step,
	onMount,
}: {
	lang: Lang;
	step: number;
	onMount: Mount;
}) {
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const card = mountCard(ref.current!, lang, step);
		onMount(card);
		return () => card.dispose();
	}, [lang, step, onMount]);
	return <div ref={ref} className="sc-scene" />;
}

export function Routing() {
	const lang = useLang();
	const steps = stepsFor(lang);
	const n = steps.length;
	const id = useId();
	const cards = useRef<(HTMLElement | null)[]>([]);
	const scenes = useRef<(SceneControl | null)[]>([]);
	const played = useRef(new Set<number>());
	const [active, setActive] = useState(0);
	// A scene built again for the other language plays again if its card
	// already has, rather than waiting at its first frame.
	const mounts = useMemo(
		() =>
			Array.from({ length: n }, (_, i): Mount => (c) => {
				scenes.current[i] = c;
				if (played.current.has(i)) c.play();
			}),
		[n]
	);

	// The step whose card crosses the middle of the screen opens, and its
	// scene plays the first time it does.
	useEffect(() => {
		const reduce = matchMedia("(prefers-reduced-motion: reduce)");
		const io = new IntersectionObserver(
			(entries) =>
				entries.forEach((e) => {
					if (!e.isIntersecting) return;
					const i = cards.current.indexOf(e.target as HTMLElement);
					setActive(i);
					if (reduce.matches || played.current.has(i)) return;
					played.current.add(i);
					scenes.current[i]?.play();
				}),
			{ rootMargin: "-50% 0px -50% 0px" }
		);
		cards.current.forEach((el) => el && io.observe(el));
		return () => io.disconnect();
	}, []);

	const go = (i: number) => {
		const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
		cards.current[i]?.scrollIntoView({
			block: "center",
			behavior: reduce ? "auto" : "smooth",
		});
	};

	return (
		<section id="how" className="sec story" aria-labelledby="route-h">
			<div className="wrap story-in">
				<div className="story-l">
					<SectionHead
						id="route-h"
						label={ROUTING.label}
						title={ROUTING.title}
						muted={ROUTING.muted}
					/>
					<ol className="story-items">
						{steps.map((step, i) => {
							const open = i === active;
							return (
								<li
									key={i}
									className="sa-item"
									data-open={open || undefined}
								>
									<h3>
										<button
											type="button"
											id={`${id}-b${i}`}
											aria-expanded={open}
											aria-controls={`${id}-r${i}`}
											onClick={() => go(i)}
										>
											{step.title}
										</button>
									</h3>
									<div
										className="sa-body"
										id={`${id}-r${i}`}
										role="region"
										aria-labelledby={`${id}-b${i}`}
										inert={!open}
									>
										<div>
											<p>
												<Inline text={step.text} />
											</p>
											<Link
												className="sa-more"
												href={step.href}
											>
												Learn more
											</Link>
										</div>
									</div>
								</li>
							);
						})}
					</ol>
				</div>
				<div className="story-r">
					{steps.map((step, i) => (
						<article
							key={i}
							ref={(el) => {
								cards.current[i] = el;
							}}
							className="sc"
							data-on={i === active || undefined}
						>
							<div className="sc-cap">
								<h3>{step.title}</h3>
								<p>
									<Inline text={step.text} />
								</p>
							</div>
							<div className="sc-card">
								<div className="sc-top">
									<h4>
										<span className="sc-n">
											{String(i + 1).padStart(2, "0")}
										</span>
										{step.caption}
									</h4>
									<Link className="sc-chip" href={step.href}>
										Learn more{" "}
										<span aria-hidden="true">↳</span>
									</Link>
								</div>
								<div
									className={
										i === n - 1 ? "sc-vis bleed" : "sc-vis"
									}
									role="img"
									aria-label={step.label}
								>
									{i === n - 1 ? (
										<SyncScene onMount={mounts[i]} />
									) : (
										<Scene
											lang={lang}
											step={i}
											onMount={mounts[i]}
										/>
									)}
								</div>
							</div>
						</article>
					))}
				</div>
			</div>
		</section>
	);
}
