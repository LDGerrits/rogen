import {
	AGENTS,
	FAQ,
	HERO,
	INSTALLS,
	PLACES,
	QUOTES,
	QUOTES_HEAD,
	ROUTES,
	ROUTING,
	WHY,
	type Head,
	type Item,
} from "@/components/home/copy";
import { siteDescription, siteUrl, socials } from "./shared";

const url = (href: string) => (href.startsWith("/") ? siteUrl + href : href);
const heading = (head: Head) => `## ${head.title}`;
const item = ({ title, text, href }: Item) =>
	`### ${title}\n\n${text} [Learn more](${url(href)})`;

const CONFIG = JSON.stringify(
	{
		name: "my-game",
		routes: Object.fromEntries(ROUTES),
		tree: { $className: "DataModel" },
	},
	null,
	2
);

// One feature laid out by side, then where each file lands under the routes above.
const LAYOUT = `src/
  Inventory/
    client/
      InventoryController.luau
    server/
      InventoryService.luau
    ItemCatalog.luau`;
const TARGETS = `StarterPlayer/StarterPlayerScripts/Inventory/InventoryController
ServerScriptService/Inventory/InventoryService
ReplicatedStorage/Shared/Inventory/ItemCatalog`;

/** The home page as Markdown, for agents and crawlers that read text. */
export function homeMarkdown() {
	return `# Rogen: ${HERO.title}

> ${siteDescription}

${HERO.text} Rogen works with Luau and roblox-ts, on Windows, macOS and Linux, and is free and open source under the MIT license.

${heading(WHY)}

${WHY.items.map(item).join("\n\n")}

${heading(ROUTING)}

${ROUTING.steps.map((step, i) => `${i + 1}. **${step.title}:** ${step.text} [Learn more](${url(step.href)})`).join("\n")}

The routes in \`default.rogen.json\`:

\`\`\`json
${CONFIG}
\`\`\`

A feature on disk:

\`\`\`
${LAYOUT}
\`\`\`

Where its scripts land in Studio:

\`\`\`
${TARGETS}
\`\`\`

${heading(PLACES)}

${PLACES.points.map((point) => `- **${point.title}:** ${point.text}`).join("\n")}

[Learn more](${url("/docs/v2/multi-place")})

${heading(AGENTS)}

${AGENTS.items.map(item).join("\n\n")}

${heading(QUOTES_HEAD)}

${QUOTES.map((q) => `> ${q.quote}\n>\n> ${q.author}, [${q.studio}](${q.url})`).join("\n\n")}

${heading(FAQ)}

${FAQ.items.map(([question, answer]) => `### ${question}\n\n${answer}`).join("\n\n")}

## Get started

\`\`\`bash
${INSTALLS.rokit.command}
rogen init
\`\`\`

With npm: \`${INSTALLS.npm.command}\`, then \`npx rogen init\`. [Installation guide](${url("/docs/v2/installation")})

## Links

- [Documentation](${url("/docs/v2")})
- [Every docs page as one text file](${url("/llms-full.txt")})
- [GitHub](${socials.github})
- [Roblox DevForum thread](${socials.devforum})
- [Discord](${socials.discord}), where Rogen has a [thread](${socials.discordThread})
`;
}
