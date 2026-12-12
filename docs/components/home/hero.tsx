import Link from "next/link";
import { HeroDemo } from "./hero-demo";
import { InstallCommand } from "./install-command";
import { LangSwitch } from "./lang-switch";

export function Hero() {
	return (
		<section className="hero">
			<div className="wrap">
				<div className="cols hero-row">
					<div className="hero-h">
						<span className="eyebrow in-1">A Rojo superset</span>
						<h1 className="in-2">
							Each feature in <span>one folder</span>
						</h1>
					</div>
					<p className="lede hero-lede in-3">
						Rogen generates the Rojo project file from your file
						system. Keep a feature&apos;s server and client code
						together, and Rogen sends each file to the right place
						in Studio.
					</p>
					<div className="hero-copy">
						<InstallCommand className="in-4" />
						<Link className="link in-4" href="/docs/v2">
							Read the docs <span aria-hidden="true">→</span>
						</Link>
					</div>
				</div>
				<LangSwitch className="in-5" />
				<HeroDemo />
			</div>
		</section>
	);
}
