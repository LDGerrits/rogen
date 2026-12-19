import { siteUrl } from "./shared";

const dedent = (text: string) => {
	const lines = text.replace(/^\n+|\s+$/g, "").split("\n");
	const indents = lines
		.filter((line) => line.trim() !== "")
		.map((line) => /^ */.exec(line)![0].length);
	const cut = Math.min(...indents, Infinity);
	return lines.map((line) => line.slice(cut)).join("\n");
};

const attributes = (tag: string) =>
	Object.fromEntries(
		[...tag.matchAll(/(\w+)="`?([\s\S]*?)`?"(?=\s|\/?>|$)/g)].map(
			([, key, value]) => [key, value]
		)
	);

const tree = (label: string, text: string | undefined) =>
	text === undefined
		? ""
		: `${label}:\n\n\`\`\`text\n${dedent(text)}\n\`\`\`\n`;

/**
 * Turns a page's processed Markdown, which still holds the MDX components the
 * site draws, into plain Markdown, with every docs link absolute and pointing
 * at the page's own Markdown.
 */
export function agentMarkdown(markdown: string): string {
	return markdown
		.replace(
			/^( *)<RouteFigure\s([\s\S]*?)\/>/gm,
			(_, indent: string, tag: string) => {
				const { disk, studio } = attributes(tag);
				return `${tree("On disk", disk)}\n${tree("In Studio", studio)}`
					.split("\n")
					.map((line) => (line ? indent + line : line))
					.join("\n");
			}
		)
		.replace(/<Tabs[^>]*>([\s\S]*?)<\/Tabs>/g, (_, inner: string) =>
			[...inner.matchAll(/<Tab value="([^"]*)">([\s\S]*?)<\/Tab>/g)]
				.map(([, name, body]) => `**${name}:**\n\n${dedent(body)}`)
				.join("\n\n")
		)
		.replace(/<Steps>([\s\S]*?)<\/Steps>/g, (_, inner: string) =>
			[...inner.matchAll(/<Step>([\s\S]*?)<\/Step>/g)]
				.map(([, body]) => dedent(body))
				.join("\n\n")
		)
		.replace(/<Accordions>([\s\S]*?)<\/Accordions>/g, (_, inner: string) =>
			[
				...inner.matchAll(
					/<Accordion title="([^"]*)">([\s\S]*?)<\/Accordion>/g
				),
			]
				.map(([, title, body]) => `**${title}**\n\n${dedent(body)}`)
				.join("\n\n")
		)
		.replace(/<Cards>([\s\S]*?)<\/Cards>/g, (_, inner: string) =>
			[
				...inner.matchAll(
					/<Card\s((?:[^>"]|"[^"]*")*)>([\s\S]*?)<\/Card>/g
				),
			]
				.map(([, tag, body]) => {
					const { title, href } = attributes(tag);
					return `- [${title}](${href}): ${body.trim()}`;
				})
				.join("\n")
		)
		.replace(
			/<Callout((?:[^>"]|"[^"]*")*)>([\s\S]*?)<\/Callout>/g,
			(_, tag: string, body: string) => {
				const { title } = attributes(tag);
				const text = dedent(body);
				return (title ? `**${title}:** ${text}` : text)
					.split("\n")
					.map((line) => `> ${line}`.trimEnd())
					.join("\n");
			}
		)
		.replace(/^( *#{1,6} .*?) \[#[\w-]+\]$/gm, "$1")
		.replace(
			/\]\((\/docs\/[^)#\s]*)(#[^)\s]*)?\)/g,
			(_, page: string, hash = "") => `](${siteUrl}${page}.md${hash})`
		)
		.replace(/\n{3,}/g, "\n\n");
}
