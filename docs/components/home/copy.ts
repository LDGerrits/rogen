// The home page's words, in one place: the page renders them, and so do its
// Markdown version (/index.md) and its structured data. Text between
// backticks is code.

export interface Head {
	label: string;
	title: string;
	muted: string;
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
	title: "A better codebase.",
	muted: "The same tools.",
	items: [
		{
			title: "Organize by feature",
			text: "Everything a feature needs sits in one folder, from server to client, so you read, change and review it in one place.",
			href: "/docs/v2/architectures",
		},
		{
			title: "Multi-place games",
			text: "Shared code goes to every place, and a place can replace any shared file with its own.",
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
	["shared", "ReplicatedStorage/shared"],
	["*", "ReplicatedStorage/shared"],
];

export const ROUTING: Head & { steps: Item[] } = {
	label: "Routing",
	title: "How routing works.",
	muted: "From folder to Studio.",
	steps: [
		{
			title: "Configure your routes",
			text: "`default.rogen.json` names a place in Studio for each route. Code that no route names goes to `*`.",
			href: "/docs/v2/routing",
		},
		{
			title: "Write a feature",
			text: "Keep a feature's code in one folder. Split it into `client/`, `server/` and `shared/`, or route single files by name, as `@server` does.",
			href: "/docs/v2/routing/folders",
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
	title: "Built for agents.",
	muted: "One feature per agent.",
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
	title: "Several places, one codebase.",
	muted: "Shared code in every place.",
	points: [
		{
			title: "One line per place",
			text: "List the shared folder and the place's own in `sourcePaths`. That's the whole setup.",
		},
		{
			title: "The same requires everywhere",
			text: "Shared code lands in the same Studio folders as the place's own, so a require never has to know where a file came from.",
		},
		{
			title: "Swap a file per place",
			text: "Put a file at the same path in a place's folder, and that place uses it instead.",
		},
	],
};

export const QUOTES = [
	{
		quote: "It has been a game changer for my team and I",
		author: "Acecateer",
		role: "Technical Director, Wonder Works Studio",
		url: "https://wonderworks.gg",
	},
	{
		quote: "Spent the last couple days refactoring Lua Learning to use Rogen. I love it",
		author: "Zack (boatbomber) Williams",
		role: "CEO, Torpedo Software",
		url: "https://www.torpedosoftware.llc",
	},
];

export const FAQ: Head & { items: [question: string, answer: string][] } = {
	label: "FAQ",
	title: "Questions,",
	muted: "answered.",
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
			"Yes. `rogen write` writes `default.project.json`, a Rojo project file. Keep it and run Rojo as before.",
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
