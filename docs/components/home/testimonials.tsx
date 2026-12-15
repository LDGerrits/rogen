import { QUOTES } from "./copy";
import { delay } from "./more-link";

export function Testimonials() {
	return (
		<section className="qband" aria-labelledby="q-h">
			<div className="wrap">
				<span className="label rv">In use</span>
				<h2 id="q-h" className="rv" style={delay(60)}>
					Trusted by studios.{" "}
					<span className="mute">In their own words.</span>
				</h2>
				<div className="quotes">
					{QUOTES.map((q, i) => (
						<blockquote
							key={q.author}
							className="rv"
							style={delay(120 + i * 100)}
						>
							<p>“{q.quote}”</p>
							<cite>
								<a
									href={q.url}
									target="_blank"
									rel="noopener noreferrer"
								>
									{q.author}
								</a>
								<span>{q.role}</span>
							</cite>
						</blockquote>
					))}
				</div>
			</div>
		</section>
	);
}
