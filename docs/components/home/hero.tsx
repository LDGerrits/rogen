import Link from "next/link";
import { preload } from "react-dom";
import { HERO } from "./copy";
import { HeroStage, StudioExplorer } from "./hero-stage";
import { HeroStudio } from "./hero-studio";

export function Hero() {
	preload("/hero/baseplate.webp", { as: "image" });
	return (
		<section className="hero">
			<HeroStage studio={<HeroStudio explorer={<StudioExplorer />} />}>
				<h1 className="in-1">{HERO.title}</h1>
				<p className="in-2">{HERO.text}</p>
				<div className="hero-btns in-3">
					<Link className="hero-btn" href="/docs/v2/installation">
						Install Rogen
					</Link>
					<a className="hero-btn ghost" href="#how">
						See how it works
					</a>
				</div>
			</HeroStage>
		</section>
	);
}
