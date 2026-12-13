import { llms } from "fumadocs-core/source";
import type * as PageTree from "fumadocs-core/page-tree";
import { HERO, WHY } from "@/components/home/copy";
import { siteDescription, siteUrl } from "@/lib/shared";
import { source } from "@/lib/source";

export const revalidate = false;

// Every docs page has a Markdown twin at the same path plus .md.
const absolute = (index: string) =>
	index.replace(/\]\((\/docs\/[^)#\s]*)\)/g, `](${siteUrl}$1.md)`);

const versionTree = (version: string) =>
	source
		.getPageTree()
		.children.find(
			(node): node is PageTree.Folder =>
				node.type === "folder" && node.$id === version
		);

export function GET() {
	const index = llms(source);
	const section = (version: string) => {
		const tree = versionTree(version);
		return tree ? absolute(index.indexNode(tree)) : "";
	};
	return new Response(`# Rogen

> ${siteDescription}

${HERO.title} ${HERO.text} ${WHY.items.map((item) => `**${item.title}:** ${item.text.replace(/`/g, "")}`).join(" ")}

Rogen 2 is the current version; read its docs. Rogen 1 is legacy.

## Start here

- [Why Rogen](${siteUrl}/index.md): the home page as Markdown, with what Rogen does, why to use it, and its FAQ
- [Every docs page in one file](${siteUrl}/llms-full.txt)

## Docs

${section("v2")}

## Optional

${section("v1")}
`);
}
