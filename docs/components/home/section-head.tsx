import type { ReactNode } from "react";
import { delay } from "./more-link";

export function SectionHead({
	id,
	label,
	title,
	muted,
	aside,
}: {
	id: string;
	label: string;
	title: string;
	muted?: string;
	aside?: ReactNode;
}) {
	return (
		<div className={`shead${aside ? " wide" : ""}`}>
			<span className="label rv">{label}</span>
			<h2 id={id} className="rv" style={delay(60)}>
				{title}
				{muted && (
					<>
						{" "}
						<span className="mute">{muted}</span>
					</>
				)}
			</h2>
			{aside && (
				<p className="rv" style={delay(120)}>
					{aside}
				</p>
			)}
		</div>
	);
}
