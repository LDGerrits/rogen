import { getLLMText, source } from "@/lib/source";
import { homeMarkdown } from "@/lib/home-markdown";

export const revalidate = false;

// The home page first, then the current docs, then the legacy v1 docs.
export async function GET() {
	const pages = source.getPages();
	const v1 = (url: string) => url.startsWith("/docs/v1");
	const ordered = [
		...pages.filter((page) => !v1(page.url)),
		...pages.filter((page) => v1(page.url)),
	];
	const scanned = await Promise.all(ordered.map(getLLMText));
	return new Response([homeMarkdown(), ...scanned].join("\n\n"), {
		headers: { "Content-Type": "text/plain; charset=utf-8" },
	});
}
