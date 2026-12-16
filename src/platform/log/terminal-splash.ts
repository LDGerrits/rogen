type Rgb = readonly [number, number, number];

/**
 * The brand teal, from green at the top left to blue at the bottom right,
 * each about 4:1 or better on black and on white.
 */
const FROM: Rgb = [24, 148, 120];
const TO: Rgb = [18, 128, 152];

/** The levels of each channel in xterm's 256-colour cube. */
const CUBE = [0, 95, 135, 175, 215, 255];

const HIGHLIGHT: Rgb = [255, 255, 255];
const BAND_HALF_WIDTH = 8;
const RESET = "\u001b[0m";

function mixed(from: Rgb, to: Rgb, amount: number): Rgb {
	const at = (i: number) => Math.round(from[i] + (to[i] - from[i]) * amount);
	return [at(0), at(1), at(2)];
}

function foreground([r, g, b]: Rgb, colorDepth: number): string {
	if (colorDepth >= 24) return `38;2;${r};${g};${b}`;
	const level = (value: number) =>
		CUBE.reduce(
			(nearest, step, i) =>
				Math.abs(step - value) < Math.abs(CUBE[nearest] - value)
					? i
					: nearest,
			0
		);
	return `38;5;${16 + 36 * level(r) + 6 * level(g) + level(b)}`;
}

/**
 * Art in text, shaded in the brand teal along its diagonal, with a band of
 * light that sweeps across it.
 */
export class TerminalSplash {
	private readonly lines: readonly string[];
	private readonly width: number;

	constructor(art: string) {
		this.lines = art.split("\n");
		this.width = Math.max(...this.lines.map((line) => line.length));
	}

	get height(): number {
		return this.lines.length;
	}

	/** Whether the art fits: a frame that wraps leaves lines behind. */
	fits(columns: number, rows: number): boolean {
		return columns > this.width && rows > this.height;
	}

	/**
	 * The art at `progress` (0 to 1) of the sweep, or at rest without it. A
	 * colour depth of 24 draws in true colour, and below it in xterm's 256.
	 */
	frame(colorDepth: number, progress?: number): string {
		// A terminal cell is about twice as tall as it is wide, so rows count
		// double.
		const extent = this.width + this.height * 2;
		const length = extent + BAND_HALF_WIDTH * 2;
		const front =
			progress === undefined
				? Infinity
				: progress * length - BAND_HALF_WIDTH;
		return this.lines
			.map((line, row) => {
				let drawn = "";
				for (let column = 0; column < line.length; column++) {
					const character = line[column];
					if (character === " ") {
						drawn += character;
						continue;
					}
					const position = column + row * 2;
					const strength = Math.max(
						0,
						1 - Math.abs(position - front) / BAND_HALF_WIDTH
					);
					const weight =
						strength > 0.5 ? 1 : position > front ? 2 : 22;
					// xterm's 256 colours split the gradient into bands.
					const shade =
						colorDepth >= 24
							? mixed(FROM, TO, position / extent)
							: FROM;
					const color = foreground(
						mixed(shade, HIGHLIGHT, strength),
						colorDepth
					);
					drawn += `\u001b[${weight};${color}m${character}`;
				}
				return `${drawn}${RESET}`;
			})
			.join("\n");
	}
}
