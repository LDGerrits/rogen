#!/usr/bin/env node
const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
if (major < 20 || (major === 20 && minor < 12)) {
	console.error(
		`Rogen needs Node 20.12 or newer; this is Node ${process.versions.node}.`
	);
	process.exit(1);
} else {
	import("../src/main.js")
		.then(({ default: run }) => run())
		.catch((error: unknown) => {
			console.error(error instanceof Error ? error.message : error);
			process.exit(1);
		});
}
