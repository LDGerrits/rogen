import { Styler } from "../../base/style.js";

export function styledMarkdown(markdown: string, style: Styler): string {
	return markdown
		.split("\n")
		.map((line) => {
			const heading = /^#{1,6} (.*)$/.exec(line);
			if (heading) return style("bold", heading[1]);
			return line
				.replace(/`([^`]+)`/g, (_, code: string) => style("cyan", code))
				.replace(/\*\*([^*]+)\*\*/g, (_, strong: string) =>
					style("bold", strong)
				);
		})
		.join("\n");
}
