import { homeMarkdown } from "@/lib/home-markdown";

export const revalidate = false;

export function GET() {
	return new Response(homeMarkdown(), {
		headers: { "Content-Type": "text/markdown; charset=utf-8" },
	});
}
