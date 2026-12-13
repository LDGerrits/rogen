import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/shared";

// Search engines, AI crawlers and the agents that read pages for their users
// are all welcome; naming the AI ones says so to those that look for their name.
const AI_AGENTS = [
	"GPTBot",
	"OAI-SearchBot",
	"ChatGPT-User",
	"ClaudeBot",
	"Claude-SearchBot",
	"Claude-User",
	"anthropic-ai",
	"Google-Extended",
	"Applebot-Extended",
	"PerplexityBot",
	"Perplexity-User",
	"CCBot",
	"meta-externalagent",
	"meta-webindexer",
	"Amazonbot",
	"MistralAI-User",
	"DuckAssistBot",
	"cohere-ai",
];

export default function robots(): MetadataRoute.Robots {
	return {
		rules: [
			{ userAgent: "*", allow: "/" },
			{ userAgent: AI_AGENTS, allow: "/" },
		],
		sitemap: `${siteUrl}/sitemap.xml`,
	};
}
