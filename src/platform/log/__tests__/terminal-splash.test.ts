import { stripVTControlCharacters } from "util";
import { TerminalSplash } from "../terminal-splash.js";

describe("TerminalSplash", () => {
	const art = ["-=+*", "#%@ x"].join("\n");

	const cells = (drawn: string) =>
		drawn
			.split("\u001b[")
			.map((part) => /^(\d+);([\d;]+)m(.)/.exec(part))
			.filter((match) => match !== null)
			.map(([, weight, color, character]) => ({
				weight,
				color,
				character,
			}));

	it("should fit only a terminal wider and taller than the art", () => {
		const splash = new TerminalSplash(art);

		expect(splash.height).toBe(2);
		expect(splash.fits(6, 3)).toBe(true);
		expect(splash.fits(5, 3)).toBe(false);
		expect(splash.fits(6, 2)).toBe(false);
	});

	it("should draw each character at rest in its shade, darkest to lightest, and leave the others as they are", () => {
		const drawn = new TerminalSplash(art).frame(24);

		expect(stripVTControlCharacters(drawn)).toBe(art);
		expect(cells(drawn)).toEqual([
			{ weight: "22", color: "38;2;8;96;79", character: "-" },
			{ weight: "22", color: "38;2;10;105;86", character: "=" },
			{ weight: "22", color: "38;2;13;114;94", character: "+" },
			{ weight: "22", color: "38;2;15;122;101", character: "*" },
			{ weight: "22", color: "38;2;18;129;107", character: "#" },
			{ weight: "22", color: "38;2;23;139;116", character: "%" },
			{ weight: "22", color: "38;2;26;148;124", character: "@" },
		]);
		expect(
			drawn.split("\n").every((row) => row.endsWith("\u001b[0m"))
		).toBe(true);
	});

	it("should light the cells under the band, and dim the cells it hasn't reached", () => {
		const splash = new TerminalSplash("@".repeat(40));

		const drawn = cells(splash.frame(24, 0.5));

		expect(drawn[0].weight).toBe("22");
		expect(drawn[0].color).toBe("38;2;26;148;124");
		const front = drawn.findIndex((cell) => cell.weight === "1");
		expect(drawn[front + 3].color).not.toBe("38;2;26;148;124");
		expect(drawn.at(-1)!.weight).toBe("2");
		expect(drawn.at(-1)!.color).toBe("38;2;26;148;124");
	});

	it("should draw in xterm's 256 colours below true colour", () => {
		const drawn = cells(new TerminalSplash("-@").frame(8));

		expect(drawn.map((cell) => cell.color)).toEqual(["38;5;30", "38;5;72"]);
	});
});
