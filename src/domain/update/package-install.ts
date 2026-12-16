import path from "path";
import { isObject } from "../../base/objects.js";
import { FileSystemService } from "../../platform/file-system/file-system-service.js";
import { PACKAGE_NAME } from "../../platform/product/product-service.js";

// Each of these folders holds a package.json, as a project does. A runner
// keeps the copy it cached unless it is asked for a version.
const RUNNERS: readonly (readonly [RegExp, string])[] = [
	[/[\\/]_npx[\\/]/, "npx"],
	[/[\\/]pnpm(?:-cache)?[\\/]dlx[\\/]/i, "pnpm dlx"],
	[/[\\/]bunx-\d+-/, "bunx"],
	[/[\\/]xfs-[^\\/]+[\\/]dlx-\d+[\\/]/, "yarn dlx"],
];

const GLOBAL_INSTALLS: readonly (readonly [RegExp, string])[] = [
	[/[\\/]pnpm[\\/]global[\\/]\d+[\\/]/i, "pnpm add -g"],
	[/[\\/]yarn[\\/](?:data[\\/])?global[\\/]/i, "yarn global add"],
	[/[\\/]\.bun[\\/]install[\\/]global[\\/]/, "bun add -g"],
];

// Yarn Plug'n'Play runs packages from .yarn instead of node_modules, or from
// zip files in its global cache, outside any project.
const PROJECT_ROOT =
	/^(.*?[\\/])(?:node_modules|\.yarn[\\/](?:cache|unplugged|__virtual__))[\\/]/;
const YARN_ARCHIVE = /\.zip$/i;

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
		if (runner) return `Run ${runner[1]} ${spec} to use it.`;
		const global = GLOBAL_INSTALLS.find(([folder]) =>
			folder.test(this.installDir)
		);
		if (global) return `Update with: ${global[1]} ${spec}`;
		const match = PROJECT_ROOT.exec(this.installDir);
		if (!match) return undefined;
		const root = path.dirname(path.join(match[1], "package.json"));
		if (YARN_ARCHIVE.test(root)) {
			const dependent = await this.dependentWithin();
			if (dependent) {
				const top = await this.workspaceOf(dependent.folder);
				const manager = await this.managerWithin(dependent.folder, top);
				if (manager === "yarn")
					return this.update(dependent, manager, spec);
			}
			return `Run yarn dlx ${spec} to use it.`;
		}
		const rootManifest = await this.manifestIn(root);
		if (!rootManifest) return `Update with: npm i -g ${spec}`;
		const dependent = (await this.dependentWithin(root)) ?? rootManifest;
		const top = await this.workspaceOf(root);
		const manager = await this.managerWithin(dependent.folder, top);
		return this.update(dependent, manager, spec);
	}

	private async update(
		dependent: Manifest,
		manager: ManagerName,
		spec: string
	): Promise<string> {
		const [add, dev] = ADD[manager];
		const command = [
			add,
			dependsAsDev(dependent) ? dev : undefined,
			await this.workspaceRootFlag(dependent, manager),
			spec,
		]
			.filter((part) => part !== undefined)
			.join(" ");
		const there = (await this.runsIn(dependent.folder))
			? ""
			: ` in ${path.relative(this.cwd, dependent.folder)}`;
		return `Update${there} with: ${command}`;
	}

	private async dependentWithin(
		root?: string
	): Promise<Manifest | undefined> {
		for (const folder of foldersUpTo(this.cwd, root)) {
			const manifest = await this.manifestIn(folder);
			if (manifest && dependsOn(manifest)) return manifest;
		}
		return undefined;
	}

	private async runsIn(folder: string): Promise<boolean> {
		for (const candidate of foldersUpTo(this.cwd))
			if (await this.has(candidate, "package.json"))
				return samePath(candidate, folder);
		return false;
	}

	private async workspaceOf(folder: string): Promise<string> {
		for (const candidate of foldersUpTo(folder)) {
			const manifest = await this.manifestIn(candidate);
			if (
				(manifest && Object.hasOwn(manifest.fields, "workspaces")) ||
				(await this.has(candidate, "pnpm-workspace.yaml"))
			)
				return candidate;
		}
		return folder;
	}

	private async managerWithin(
		from: string,
		top: string
	): Promise<ManagerName> {
		const folders = foldersUpTo(from, top);
		for (const folder of folders) {
			const named = managerOf(await this.manifestIn(folder));
			if (named) return named;
		}
		for (const folder of folders)
			for (const [lockfile, manager] of LOCKFILES)
				if (await this.has(folder, lockfile)) return manager;
		return "npm";
	}

	// pnpm and Yarn 1 refuse to add to a workspace root unless told to.
	private async workspaceRootFlag(
		manifest: Manifest,
		manager: ManagerName
	): Promise<string | undefined> {
		if (!dependsOn(manifest)) return undefined;
		const { folder, fields } = manifest;
		if (manager === "pnpm")
			return (await this.has(folder, "pnpm-workspace.yaml"))
				? "-w"
				: undefined;
		if (manager !== "yarn" || !Object.hasOwn(fields, "workspaces"))
			return undefined;
		const named = fields.packageManager;
		const classic =
			typeof named === "string"
				? named.startsWith("yarn@1.")
				: !(await this.has(folder, ".yarnrc.yml"));
		return classic ? "-W" : undefined;
	}

	private has(folder: string, file: string): Promise<boolean> {
		return this.fileSystemService.exists(path.join(folder, file));
	}

	private async manifestIn(folder: string): Promise<Manifest | undefined> {
		if (!(await this.has(folder, "package.json"))) return undefined;
		try {
			const fields: unknown = JSON.parse(
				await this.fileSystemService.readFile(
					path.join(folder, "package.json")
				)
			);
			return { folder, fields: isObject(fields) ? fields : {} };
		} catch {
			return { folder, fields: {} };
		}
	}
}

function samePath(a: string, b: string): boolean {
	return path.relative(a, b) === "";
}

function isWithin(folder: string, root: string): boolean {
	const relative = path.relative(root, folder);
	return relative.split(/[\\/]/)[0] !== ".." && !path.isAbsolute(relative);
}

function foldersUpTo(from: string, root?: string): string[] {
	if (root !== undefined && !isWithin(from, root)) return [];
	const folders: string[] = [];
	for (let folder = from; ; folder = path.dirname(folder)) {
		folders.push(folder);
		if (root !== undefined && samePath(folder, root)) return folders;
		if (path.dirname(folder) === folder) return folders;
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

function managerOf(manifest: Manifest | undefined): ManagerName | undefined {
	const named = manifest?.fields.packageManager;
	if (typeof named !== "string") return undefined;
	const name = named.split("@")[0];
	return Object.hasOwn(ADD, name) ? (name as ManagerName) : undefined;
}
