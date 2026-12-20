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
	text: "A Rojo superset where each feature’s code lives in one folder, from server to client.",
};

export const WHY: Head & { items: Item[] } = {
	label: "Why Rogen",
	title: "What Rogen adds to Rojo.",
	items: [
		{
			title: "Organize by feature",
			text: "Everything a feature needs sits in one folder, so your game stays easy to update as it grows.",
			href: "/docs/v2/routing",
		},
		{
			title: "Better multi-place workflow",
			text: "Every place uses one shared folder, and can override any file in it.",
			href: "/docs/v2/multi-place",
		},
		{
			title: "Built on Rojo",
			text: "Rojo's commands and Studio plugin work as before, and so does every tool that reads project files.",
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
			text: "The `routes` in `default.rogen.json` say where each kind of code goes in Studio. Code that no route names goes to `*`.",
			href: "/docs/v2/routing",
		},
		{
			title: "Write a feature",
			text: "Give each feature its own folder, and inside it put server code in `server/` and client code in `client/`. A single file can also pick its side by name, like `Save@server.luau`.",
			href: "/docs/v2/routing#routing-folders",
		},
		{
			title: "Serve the project",
			text: "`rogen serve` writes `default.project.json` and starts Rojo.",
			href: "/docs/v2/commands",
		},
		{
			title: "Sync to Studio",
			text: "Connect from the Rojo plugin, and your `Inventory` feature shows up as an `Inventory` folder in each service it uses.",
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
			text: "An agent finds everything a feature needs in one folder, so it spends less context searching.",
			href: AGENTS_DOCS,
		},
		{
			title: "Several agents at once",
			text: "Give each agent its own feature folder, and their changes rarely collide.",
			href: AGENTS_DOCS,
		},
		{
			title: "Stay in the loop",
			text: "You always know where everything is, and a change outside an agent's feature stands out.",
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
			text: "Code in `src/common` goes into every place, since each one lists it in its `sourcePaths`.",
		},
		{
			title: "Override a file per place",
			text: "Put a file at the same path in a place's folder, and that place uses it instead of the shared one. Here the match brings its own item catalog.",
		},
		{
			title: "Same requires everywhere",
			text: "Shared code and a place's own code land in the same Studio folders, so a require reads the same in every place.",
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
			"Yes. `rogen write --watch` keeps `default.project.json` up to date as you work, so any tool that reads project files can serve it.",
		],
		[
			"Do I have to move my files?",
			"No. In a Rojo project, `rogen init` turns `default.project.json` into `default.rogen.json`, and every script stays where Rojo put it. From there you can move code into feature folders one feature at a time, whenever it suits you.",
		],
		[
			"Does it work with roblox-ts?",
			"Yes. `rogen init --language roblox-ts` sets it up. Rogen looks at your files in `src` to decide where each one goes, and Rojo syncs the compiled ones in `out`.",
		],
		[
			"Which Rojo do I need?",
			"7.5.0 or newer. In a new game, `rogen init` pins it for you.",
		],
		[
			"Can I go back to Rojo?",
			"Yes. Rogen keeps `default.project.json` up to date as a plain Rojo project file, so you can keep that file and run Rojo as before.",
		],
	],
};

export const INSTALLS = {
	rokit: {
		label: "Rokit",
		command: "rokit add ldgerrits/rogen@2.0.0",
	},
	npm: { label: "npm", command: "npm i @ldgerrits/rogen" },
};

/** Text without its code marks, for places that take plain text. */
export const plain = (text: string) => text.replace(/`/g, "");
