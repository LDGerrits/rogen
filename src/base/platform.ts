export const isWindows = process.platform === "win32";

export const isLinux = process.platform === "linux";

export const ignoresPathCase = isWindows || process.platform === "darwin";
