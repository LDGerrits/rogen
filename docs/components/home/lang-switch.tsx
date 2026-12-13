"use client";

import { useEffect } from "react";
import { setLang, syncLang, useLang, type Lang } from "./lang";

const LABELS: [Lang, string][] = [
	["luau", "Luau"],
	["ts", "roblox-ts"],
];

export function LangSwitch({ className }: { className?: string }) {
	const lang = useLang();
	useEffect(syncLang, []);
	return (
		<div className={`pick langs ${className ?? ""}`}>
			<div
				className="seg"
				role="radiogroup"
				aria-label="Code examples in"
			>
				{LABELS.map(([id, label]) => (
					<button
						key={id}
						type="button"
						role="radio"
						aria-checked={lang === id}
						data-v={id}
						onClick={() => setLang(id)}
					>
						{label}
					</button>
				))}
			</div>
		</div>
	);
}
