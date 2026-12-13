"use client";

import { useTheme } from "fumadocs-ui/provider/base";
import { useEffect } from "react";

const LOCK = 'meta[name="darkreader-lock"]';

// Dark Reader re-colours any page it takes for light, and steps aside for the
// rest of the visit once a darkreader-lock meta appears. Its readers get the
// site's own dark theme instead of its filter, and a switch to dark while it
// runs no longer stacks its colours on top.
export function DarkReaderSync() {
	const { theme, resolvedTheme, setTheme } = useTheme();

	useEffect(() => {
		const root = document.documentElement;
		const check = () => {
			if (theme === "system" && root.hasAttribute("data-darkreader-mode"))
				setTheme("dark");
		};
		check();
		const watch = new MutationObserver(check);
		watch.observe(root, {
			attributes: true,
			attributeFilter: ["data-darkreader-mode"],
		});
		return () => watch.disconnect();
	}, [theme, setTheme]);

	useEffect(() => {
		const lock = document.head.querySelector(LOCK);
		if (resolvedTheme === "dark" && !lock) {
			const meta = document.createElement("meta");
			meta.name = "darkreader-lock";
			document.head.append(meta);
		} else if (resolvedTheme === "light") lock?.remove();
	}, [resolvedTheme]);

	return null;
}
