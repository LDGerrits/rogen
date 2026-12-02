import { execFile } from "child_process";

// `attrib` prints a file's flags in its first columns and the path after them.
const FLAGS_WIDTH = 21;

const MARKS = [
	{ flag: "H", set: "+h" },
	{ flag: "S", set: "+s" },
] as const;

function attrib(args: readonly string[]): Promise<string> {
	return new Promise((resolve) =>
		execFile(
			"attrib.exe",
			[...args],
			{ windowsHide: true, encoding: "utf8" },
			(error, stdout) => resolve(error ? "" : stdout)
		)
	);
}

/**
 * Windows keeps the hidden and system marks on the file, which a replacement
 * starts without. They are the marks of a file the user chose, so a failure to
 * carry them over leaves the file as a new one.
 */
export async function copyWindowsAttributes(
	from: string,
	to: string
): Promise<void> {
	const flags = (await attrib([from])).slice(0, FLAGS_WIDTH);
	const set = MARKS.filter(({ flag }) => flags.includes(flag)).map(
		({ set }) => set
	);
	if (set.length > 0) await attrib([...set, to]);
}
