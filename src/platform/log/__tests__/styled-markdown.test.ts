import { Styler } from "../../../base/style.js";
import { styledMarkdown } from "../styled-markdown.js";

const tagged: Styler = (format, text) => `<${String(format)}>${text}</>`;

describe("styledMarkdown", () => {
	it("should make a heading bold without its hashes", () => {
		expect(styledMarkdown("# Routing\n\n## Routes", tagged)).toBe(
			"<bold>Routing</>\n\n<bold>Routes</>"
		);
	});

	it("should colour a code span without its backticks, on any line", () => {
		expect(
			styledMarkdown(
				"`routes` maps a key.\n  - `build` adds `rojo`.",
				tagged
			)
		).toBe(
			"<cyan>routes</> maps a key.\n  - <cyan>build</> adds <cyan>rojo</>."
		);
	});

	it("should make strong text bold without its stars", () => {
		expect(styledMarkdown("A **must**, not a may.", tagged)).toBe(
			"A <bold>must</>, not a may."
		);
	});

	it("should leave the words, the spacing and example lines as they are", () => {
		const text =
			"Route with folders:\n\n  src/Inventory/server/Save.luau   -> ServerScriptService/Inventory/Save\n- Suffix: one file.";

		expect(styledMarkdown(text, tagged)).toBe(text);
	});
});
