import Link from "next/link";
import { preload } from "react-dom";
import { HeroStage } from "./hero-stage";
import { HeroStudio } from "./hero-studio";
import { InstallChip } from "./install-command";

export function Hero() {
	preload("/hero/baseplate.webp", { as: "image" });
	return (
		<section className="hero">
			<div className="hs-atmos" aria-hidden="true" />
			<div className="hero-copy wrap">
				<h1 className="in-1">Organize your game by feature.</h1>
				<p className="in-2">
					Server and client code side by side, synced to Studio with
					Rojo.
				</p>
				<div className="hero-acts in-3">
					<Link className="hero-btn" href="/docs/v2/installation">
						Install Rogen
						<svg viewBox="0 0 12 12" aria-hidden="true">
							<path d="M1.5 6h8M6 2.5 9.5 6 6 9.5" />
						</svg>
					</Link>
					<InstallChip />
				</div>
			</div>
			<HeroStage studio={<HeroStudio />} />
		</section>
	);
}
