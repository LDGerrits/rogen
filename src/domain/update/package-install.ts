import path from "path";
import { isObject } from "../../base/objects.js";
import { FileSystemService } from "../../platform/file-system/file-system-service.js";
import { PACKAGE_NAME } from "../../platform/product/product-service.js";

// Each of these folders holds a package.json, as a project does. A runner
// keeps the copy it cached unless it is asked for the latest.
const RUNNERS: readonly (readonly [RegExp, string])[] = [
	[/[\\/]_npx[\\/]/, "npx"],
	[/[\\/]pnpm(?:-cache)?[\\/]dlx[\\/]/i, "pnpm dlx"],
	[/[\\/]bunx-[^\\/]*[\\/]/, "bunx"],
	[/[\\/]dlx-\d+[\\/]/, "yarn dlx"],
];

const GLOBAL_INSTALLS: readonly (readonly [RegExp, string])[] = [
	[/[\\/]pnpm[\\/]global[\\/]\d+[\\/]/i, "pnpm add -g"],
	[/[\\/]yarn[\\/](?:data[\\/])?global[\\/]/i, "yarn global add"],
	[/[\\/]\.bun[\\/]install[\\/]global[\\/]/, "bun add -g"],
];

// Yarn Plug'n'Play runs packages from .yarn instead of node_modules.
const PROJECT_ROOT =
	/^(.*?)[\\/](?:node_modules|\.yarn[\\/](?:cache|unplugged|__virtual__))[\\/]/;

type ManagerName = "npm" | "pnpm" | "yarn" | "bun";

const ADD: Readonly<Record<ManagerName, readonly [string, string]>> = {
	npm: ["npm i", "-D"],
	pnpm: ["pnpm add", "-D"],
	yarn: ["yarn add", "-D"],
	bun: ["bun add", "--dev"],
};

const LOCKFILES: readonly (readonly [string, ManagerName])[] = [
	["package-lock.json", "npm"],
	["npm-shrinkwrap.json", "npm"],
	["pnpm-lock.yaml", "pnpm"],
	["yarn.lock", "yarn"],
	["bun.lock", "bun"],
	["bun.lockb", "bun"],
];

interface Manifest {
	readonly folder: string;
	readonly fields: Readonly<Record<string, unknown>>;
}

export class PackageInstall {
	constructor(
		private readonly installDir: string,
		private readonly cwd: string,
		@FileSystemService
		private readonly fileSystemService: FileSystemService
	) {}

	async advice(version: string): Promise<string | undefined> {
		const spec = `${PACKAGE_NAME}@${version}`;
		const runner = RUNNERS.find(([folder]) => folder.test(this.installDir));
		if (runner) return `Run ${runner[1]} ${PACKAGE_NAME}@latest to use it.`;
		const global = GLOBAL_INSTALLS.find(([folder]) =>
			folder.test(this.installDir)
		);
		if (global) return `Update with: ${global[1]} ${spec}`;
		const match = PROJECT_ROOT.exec(this.installDir);
		if (!match) return undefined;
		const root = match[1];
		const rootManifest = await this.manifestIn(root);
		if (!rootManifest) return `Update with: npm i -g ${spec}`;
		const dependent = (await this.dependentWithin(root)) ?? rootManifest;
		const [add, dev] =
			ADD[
				managerOf(dependent) ??
					managerOf(rootManifest) ??
					(await this.lockedManager(dependent.folder, root))
			];
		return `Update with: ${add}${dependsAsDev(dependent) ? ` ${dev}` : ""} ${spec}`;
	}

	private async dependentWithin(root: string): Promise<Manifest | undefined> {
		for (const folder of foldersUpTo(this.cwd, root)) {
			const manifest = await this.manifestIn(folder);
			if (manifest && dependsOn(manifest)) return manifest;
		}
		return undefined;
	}

	private async lockedManager(
		from: string,
		root: string
	): Promise<ManagerName> {
		for (const folder of foldersUpTo(from, root))
			for (const [lockfile, manager] of LOCKFILES)
				if (
					await this.fileSystemService.exists(
						path.join(folder, lockfile)
					)
				)
					return manager;
		return "npm";
	}

	private async manifestIn(folder: string): Promise<Manifest | undefined> {
		const file = path.join(folder, "package.json");
		if (!(await this.fileSystemService.exists(file))) return undefined;
		try {
			const fields: unknown = JSON.parse(
				await this.fileSystemService.readFile(file)
			);
			return { folder, fields: isObject(fields) ? fields : {} };
		} catch {
			return { folder, fields: {} };
		}
	}
}

function foldersUpTo(from: string, root: string): string[] {
	const folders: string[] = [];
	for (let folder = from; ; folder = path.dirname(folder)) {
		folders.push(folder);
		if (folder === root) return folders;
		if (path.dirname(folder) === folder) return [];
	}
}

function listed(manifest: Manifest, field: string): boolean {
	const dependencies = manifest.fields[field];
	return isObject(dependencies) && Object.hasOwn(dependencies, PACKAGE_NAME);
}

function dependsOn(manifest: Manifest): boolean {
	return (
		listed(manifest, "dependencies") || listed(manifest, "devDependencies")
	);
}

function dependsAsDev(manifest: Manifest): boolean {
	return listed(manifest, "devDependencies");
}

function managerOf({ fields }: Manifest): ManagerName | undefined {
	const named = fields.packageManager;
	if (typeof named !== "string") return undefined;
	const name = named.split("@")[0];
	return Object.hasOwn(ADD, name) ? (name as ManagerName) : undefined;
}
