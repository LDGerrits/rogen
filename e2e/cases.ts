import fs from "fs";
import path from "path";

export const CASES_DIR = path.resolve("e2e/cases");

export function discoverCases(root = CASES_DIR): string[] {
	const found: string[] = [];
	const visit = (dir: string) => {
		if (fs.existsSync(path.join(dir, "project"))) {
			found.push(path.relative(root, dir).split(path.sep).join("/"));
			return;
		}
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			if (entry.isDirectory()) visit(path.join(dir, entry.name));
		}
	};
	visit(root);
	return found.sort();
}
