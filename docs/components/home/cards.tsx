import Link from "next/link";
import type { ReactNode } from "react";
import { Inline } from "./inline";
import { delay } from "./more-link";

export interface Card {
	title: string;
	text: string;
	href: string;
	visual: ReactNode;
}

export function Cards({
	cards,
	className,
}: {
	cards: Card[];
	className: string;
}) {
	return (
		<div className={`cards ${className}`}>
			{cards.map((card, i) => (
				<article
					key={card.title}
					className="card rv"
					style={delay(i * 80)}
				>
					<div className="card-art ide" aria-hidden="true">
						{card.visual}
					</div>
					<h3>{card.title}</h3>
					<p>
						<Inline text={card.text} />
					</p>
					<Link className="card-more" href={card.href}>
						Learn more
						<span className="sr"> about {card.title}</span>{" "}
						<span aria-hidden="true">→</span>
					</Link>
				</article>
			))}
		</div>
	);
}
