import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import { pathToFileURL } from "url";
import { withRelease } from "./changelog.js";

export interface VersionedFile {
	readonly path: string;
	readonly pattern: RegExp;
	readonly keepsStableOverPrereleases: boolean;
	readonly stableOnly?: readonly (readonly [RegExp, string])[];
}

const NPM_NEXT = [/(npm i @ldgerrits\/rogen)@next/g, "$1"] as const;

export const VERSIONED_FILES: readonly VersionedFile[] = [
	{
		path: "docs/content/docs/v2/installation.mdx",
		pattern: /(ldgerrits\/rogen@)(\d[^"]*)(")/g,
		keepsStableOverPrereleases: true,
		stableOnly: [NPM_NEXT],
	},
	{
		path: "docs/components/home/install-command.tsx",
		pattern: /(ldgerrits\/rogen@)(\d[^"]*)(")/g,
		keepsStableOverPrereleases: true,
		stableOnly: [NPM_NEXT],
	},
	{
		path: "README.md",
		pattern: /(ldgerrits\/rogen@)(\d[^\s`"]*)()/g,
		keepsStableOverPrereleases: true,
		stableOnly: [
			NPM_NEXT,
			[
				/<img alt="Release candidate" src="(https:\/\/img\.shields\.io\/npm\/v\/@ldgerrits\/rogen)\/next\?style=flat-square&label=rc"/,
				'<img alt="npm version" src="$1/latest?style=flat-square&label=npm"',
			],
		],
	},
];

export function syncVersion(root: string, version: string): string[] {
	const prerelease = version.includes("-");
	const changed: string[] = [];
	for (const file of VERSIONED_FILES) {
		const target = path.join(root, file.path);
		const text = fs.readFileSync(target, "utf8");
		if (!text.match(file.pattern))
			throw new Error(`${file.path} no longer names a version.`);
		const pinsStable = [...text.matchAll(file.pattern)].every(
			(match) => !match[2].includes("-")
		);
		if (prerelease && file.keepsStableOverPrereleases && pinsStable)
			continue;

		let next = text.replace(file.pattern, `$1${version}$3`);
		if (!prerelease)
			for (const [from, to] of file.stableOnly ?? [])
				next = next.replace(from, to);
		if (next === text) continue;
		fs.writeFileSync(target, next);
		changed.push(file.path);
	}
	return changed;
}

// `npm version` runs this between the bump and its commit, which takes what is
// staged.
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
	const { version } = JSON.parse(fs.readFileSync("package.json", "utf8")) as {
		version: string;
	};
	const changelog = fs.readFileSync("CHANGELOG.md", "utf8");
	const released = withRelease(
		changelog,
		version,
		new Date().toISOString().slice(0, 10)
	);
	const changed = syncVersion(".", version);
	if (released !== changelog) {
		fs.writeFileSync("CHANGELOG.md", released);
		changed.push("CHANGELOG.md");
	}
	if (changed.length > 0) execFileSync("git", ["add", ...changed]);
	for (const file of changed) console.log(`Updated ${file} to ${version}`);
}
