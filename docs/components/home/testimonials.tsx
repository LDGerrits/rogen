import type { CSSProperties } from "react";
import { QUOTES, QUOTES_HEAD } from "./copy";
import { delay } from "./more-link";

export function Testimonials() {
	return (
		<section className="qband" aria-labelledby="q-h">
			<div className="wrap">
				<span className="label rv">{QUOTES_HEAD.label}</span>
				<h2 id="q-h" className="rv" style={delay(60)}>
					{QUOTES_HEAD.title}
				</h2>
				<div className="quotes">
					{QUOTES.map((q, i) => (
						<blockquote
							key={q.studio}
							className="rv"
							style={delay(120 + i * 100)}
						>
							<p>“{q.quote}”</p>
							<cite>
								<span
									className="q-logo"
									style={
										{
											"--logo": `url(${q.logo})`,
										} as CSSProperties
									}
									aria-hidden="true"
								/>
								<a
									href={q.url}
									target="_blank"
									rel="noopener noreferrer"
								>
									{q.studio}
								</a>
								<span>{q.author}</span>
							</cite>
						</blockquote>
					))}
				</div>
			</div>
		</section>
	);
}
