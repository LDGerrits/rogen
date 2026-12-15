"use client";

import { useId, useState } from "react";
import { FAQ } from "./copy";
import { Inline } from "./inline";
import { SectionHead } from "./section-head";
import { socials } from "@/lib/shared";

export function Faq() {
	const id = useId();
	const [open, setOpen] = useState<number | null>(null);
	return (
		<section className="sec faq" aria-labelledby="faq-h">
			<div className="wrap faq-in">
				<div>
					<SectionHead
						id="faq-h"
						label={FAQ.label}
						title={FAQ.title}
					/>
					<p className="faq-ask">
						Something else? Ask in the{" "}
						<a
							href={socials.discordThread}
							target="_blank"
							rel="noopener noreferrer"
						>
							Rogen thread
						</a>{" "}
						on the{" "}
						<a
							href={socials.discord}
							target="_blank"
							rel="noopener noreferrer"
						>
							Roblox OSS Discord
						</a>
						.
					</p>
				</div>
				<ul className="faq-list">
					{FAQ.items.map(([question, answer], i) => {
						const on = open === i;
						return (
							<li
								key={i}
								className="sa-item faq-item"
								data-open={on || undefined}
							>
								<h3>
									<button
										type="button"
										id={`${id}-q${i}`}
										aria-expanded={on}
										aria-controls={`${id}-a${i}`}
										onClick={() => setOpen(on ? null : i)}
									>
										{question}
										<span
											className="faq-mark"
											aria-hidden="true"
										/>
									</button>
								</h3>
								<div
									className="sa-body"
									id={`${id}-a${i}`}
									role="region"
									aria-labelledby={`${id}-q${i}`}
									inert={!on}
								>
									<div>
										<p>
											<Inline text={answer} />
										</p>
									</div>
								</div>
							</li>
						);
					})}
				</ul>
			</div>
		</section>
	);
}
