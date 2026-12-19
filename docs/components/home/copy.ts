// The home page's words, in one place: the page renders them, and so do its
// Markdown version (/index.md) and its structured data. Text between
// backticks is code.

export interface Head {
	label: string;
	title: string;
}
export interface Item {
	title: string;
	text: string;
	href: string;
}

export const HERO = {
	title: "Organize your game by feature.",
	text: "A Rojo superset that keeps each feature’s client and server code side by side.",
};

export const WHY: Head & { items: Item[] } = {
	label: "Why Rogen",
	title: "What Rogen adds to Rojo.",
	items: [
		{
			title: "Organize by feature",
			text: "Everything a feature needs sits in one folder, from server to client, so you read, change and review it in one place.",
			href: "/docs/v2/routing",
		},
		{
			title: "Better multi-place workflow",
			text: "One shared folder for every place, and any place can override a file of it.",
			href: "/docs/v2/multi-place",
		},
		{
			title: "Still Rojo",
			text: "The same commands and flags, the same Studio plugin and the same CI. Rogen writes a Rojo project file, so the tools that read it keep working.",
			href: "/docs/v2/coming-from-rojo",
		},
	],
};

export const ROUTES: [key: string, target: string][] = [
	["server", "ServerScriptService"],
	["client", "StarterPlayer/StarterPlayerScripts"],
	["shared", "ReplicatedStorage/Shared"],
	["*", "ReplicatedStorage/Shared"],
];

export const ROUTING: Head & { steps: Item[] } = {
	label: "Routing",
	title: "From a folder on disk to a service in Studio.",
	steps: [
		{
			title: "Configure your routes",
			text: "`default.rogen.json` names a place in Studio for each route. Code that no route names goes to `*`.",
			href: "/docs/v2/routing",
		},
		{
			title: "Write a feature",
			text: "Keep a feature's code in one folder. Split it into `client/`, `server/` and `shared/`, or route single files by name, as `@server` does.",
			href: "/docs/v2/routing#routing-folders",
		},
		{
			title: "Serve the project",
			text: "`rogen serve` writes `default.project.json` and starts Rojo, with the same flags as `rojo serve`.",
			href: "/docs/v2/commands",
		},
		{
			title: "Sync to Studio",
			text: "Press Connect in the Rojo plugin, and every script lands in its service, in a folder named after its feature.",
			href: "/docs/v2/new-game#sync-into-studio",
		},
	],
};

const AGENTS_DOCS = "/docs/v2/agents";
export const AGENTS: Head & { items: Item[] } = {
	label: "Agents",
	title: "Made for coding agents.",
	items: [
		{
			title: "One feature, one folder",
			text: "An agent finds everything a feature needs in one folder, so it spends its context on your task, not on searching.",
			href: AGENTS_DOCS,
		},
		{
			title: "Several agents at once",
			text: "Give each agent its own feature. They never edit the same project file, and a lint rule stops one from reaching into another's feature.",
			href: AGENTS_DOCS,
		},
		{
			title: "Rules in AGENTS.md",
			text: "`rogen init` adds a few rules to `AGENTS.md`, so an agent knows how to check its own changes.",
			href: AGENTS_DOCS,
		},
	],
};

export const PLACES: Head & { points: Omit<Item, "href">[] } = {
	label: "Multi-place",
	title: "One codebase for every place in your game.",
	points: [
		{
			title: "Shared by default",
			text: "Every place lists `src/common` in its `sourcePaths`, so shared code goes into each of them.",
		},
		{
			title: "Override a file per place",
			text: "Put a file at the same path in a place's folder, and that place uses it instead of the shared one, as the match does with its item catalog.",
		},
		{
			title: "Same requires everywhere",
			text: "Shared code and a place's own land in the same Studio folders, so a require never changes from place to place.",
		},
	],
};

export const QUOTES_HEAD: Head = {
	label: "In use",
	title: "Studios already build with Rogen.",
};

export const QUOTES = [
	{
		quote: "It has been a game changer for my team and I",
		studio: "Wonder Works Studio",
		url: "https://wonderworks.gg",
		logo: "/studios/wonder-works.png",
		author: "Acecateer, Technical Director",
	},
	{
		quote: "Spent the last couple days refactoring Lua Learning to use Rogen. I love it",
		studio: "Torpedo Software",
		url: "https://www.torpedosoftware.llc",
		logo: "/studios/torpedo-software.svg",
		author: "Zack (boatbomber) Williams, CEO",
	},
];

export const FAQ: Head & { items: [question: string, answer: string][] } = {
	label: "FAQ",
	title: "Questions",
	items: [
		[
			"Can I use Argon or another sync tool?",
			"Yes. `rogen write --watch` keeps `default.project.json` up to date as you work, so any tool that reads Rojo project files can serve it.",
		],
		[
			"Do I have to move my files?",
			"No. In a Rojo project, `rogen init` turns `default.project.json` into `default.rogen.json` and moves no files. Every script lands where Rojo put it, and you can move code into feature folders one feature at a time.",
		],
		[
			"Does it work with roblox-ts?",
			"Yes. `rogen init --language roblox-ts` sets it up. Rogen routes by the files in `src`, and Rojo syncs the compiled files in `out`.",
		],
		[
			"Which Rojo do I need?",
			"7.5.0 or newer. In a new game, `rogen init` pins it for you.",
		],
		[
			"Can I go back to Rojo?",
			"Yes. `rogen serve` writes `default.project.json`, a plain Rojo project file, and so do `rogen write` and every other command that runs Rojo. Keep it and run Rojo as before.",
		],
	],
};

export const INSTALLS = {
	rokit: {
		label: "Rokit",
		command: "rokit add ldgerrits/rogen@2.0.0-rc.3",
	},
	npm: { label: "npm", command: "npm i @ldgerrits/rogen@next" },
};

/** Text without its code marks, for places that take plain text. */
export const plain = (text: string) => text.replace(/`/g, "");
