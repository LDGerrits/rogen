import path from "path";
import { isObject } from "../../base/objects.js";
import { FileSystemService } from "../../platform/file-system/file-system-service.js";
import { PACKAGE_NAME } from "../../platform/product/product-service.js";

// Each of these folders holds a package.json, as a project does. A runner
// keeps the copy it cached unless it is asked for a version.
const RUNNERS: readonly (readonly [RegExp, string])[] = [
	[/[\\/]_npx[\\/]/, "npx"],
	[/[\\/]pnpm(?:-cache)?[\\/]dlx[\\/]/i, "pnpm dlx"],
	[/[\\/](?:bunx-\d+-|\.bunx-\d+[\\/])/, "bunx"],
	[/[\\/]xfs-[^\\/]+[\\/]dlx-\d+[\\/]/, "yarn dlx"],
];

const GLOBAL_INSTALLS: readonly (readonly [RegExp, string])[] = [
	[/[\\/]pnpm[\\/]global[\\/]v?\d+[\\/]/i, "pnpm add -g"],
	[/[\\/]yarn[\\/](?:data[\\/])?global[\\/]/i, "yarn global add"],
	[/[\\/]\.bun[\\/]install[\\/]global[\\/]/, "bun add -g"],
];

// Since pnpm 11 a global install is a link into the store, and with
// enableGlobalVirtualStore a project's is too. Only pnpm 11's dlx runs the
// script in the store itself.
const PNPM_STORE = /[\\/]v\d+[\\/]links[\\/]@ldgerrits[\\/]rogen[\\/]/i;

// Yarn Plug'n'Play runs packages from the archives in this cache, which every
// project shares, unless enableGlobalCache is off.
const YARN_CACHE = /[\\/]\.?yarn[\\/]berry[\\/]cache[\\/]/i;

// Yarn Plug'n'Play runs packages from .yarn instead of node_modules.
const PROJECT_ROOT =
	/^(.*?[\\/])(?:node_modules|\.yarn[\\/](?:cache|unplugged|__virtual__))[\\/]/;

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
		private readonly script: string,
		private readonly cwd: string,
		@FileSystemService
		private readonly fileSystemService: FileSystemService
	) {}

	async advice(version: string): Promise<string | undefined> {
		const spec = `${PACKAGE_NAME}@${version}`;
		const runner = RUNNERS.find(([folder]) => folder.test(this.installDir));
		if (runner) return runningWith(runner[1], spec);
		const global = GLOBAL_INSTALLS.find(([folder]) =>
			folder.test(this.installDir)
		);
		if (global) return `Update with: ${global[1]} ${spec}`;
		const above = foldersUpTo(this.cwd, path.parse(this.cwd).root);
		if (PNPM_STORE.test(this.installDir)) {
			const project = await this.linkingFrom(above);
			if (project) return this.addingTo(project, "pnpm", spec);
			return PNPM_STORE.test(this.script)
				? runningWith("pnpm dlx", spec)
				: `Update with: pnpm add -g ${spec}`;
		}
		if (YARN_CACHE.test(this.installDir)) {
			const project = await this.dependentIn(above);
			return project && this.addingTo(project, "yarn", spec);
		}
		const match = PROJECT_ROOT.exec(this.installDir);
		if (!match) return undefined;
		const root = path.dirname(path.join(match[1], "package.json"));
		const rootManifest = await this.manifestIn(root);
		if (!rootManifest) return `Update with: npm i -g ${spec}`;
		const dependent =
			(await this.dependentIn(foldersUpTo(this.cwd, root))) ??
			rootManifest;
		return this.addingTo(
			dependent,
			await this.managerWithin(dependent.folder, root),
			spec
		);
	}

	private async addingTo(
		dependent: Manifest,
		manager: ManagerName,
		spec: string
	): Promise<string> {
		const [add, dev] = ADD[manager];
		const command = [
			add,
			dependsAsDev(dependent) ? dev : undefined,
			(await this.isPnpmWorkspaceRoot(dependent, manager))
				? "-w"
				: undefined,
			spec,
		]
			.filter((part) => part !== undefined)
			.join(" ");
		return `Update with: ${command}`;
	}

	private async linkingFrom(
		folders: readonly string[]
	): Promise<Manifest | undefined> {
		for (const folder of folders) {
			const manifest = await this.manifestIn(folder);
			if (manifest && (await this.linksHere(folder))) return manifest;
		}
		return undefined;
	}

	private async linksHere(folder: string): Promise<boolean> {
		const link = path.join(folder, "node_modules", PACKAGE_NAME);
		return (
			(await this.fileSystemService.exists(link)) &&
			samePath(
				await this.fileSystemService.realPath(link),
				path.dirname(this.installDir)
			)
		);
	}

	private async dependentIn(
		folders: readonly string[]
	): Promise<Manifest | undefined> {
		for (const folder of folders) {
			const manifest = await this.manifestIn(folder);
			if (manifest && dependsOn(manifest)) return manifest;
		}
		return undefined;
	}

	private async managerWithin(
		from: string,
		root: string
	): Promise<ManagerName> {
		const folders = foldersUpTo(from, root);
		for (const folder of folders) {
			const named = managerOf(await this.manifestIn(folder));
			if (named) return named;
		}
		for (const folder of folders)
			for (const [lockfile, manager] of LOCKFILES)
				if (await this.has(folder, lockfile)) return manager;
		return "npm";
	}

	// pnpm refuses to add to a workspace root unless told to.
	private async isPnpmWorkspaceRoot(
		manifest: Manifest,
		manager: ManagerName
	): Promise<boolean> {
		return (
			manager === "pnpm" &&
			dependsOn(manifest) &&
			(await this.has(manifest.folder, "pnpm-workspace.yaml"))
		);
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

function runningWith(runner: string, spec: string): string {
	return `Run ${runner} ${spec} to use it.`;
}

function samePath(a: string, b: string): boolean {
	return path.relative(a, b) === "";
}

function isWithin(folder: string, root: string): boolean {
	const relative = path.relative(root, folder);
	return relative.split(/[\\/]/)[0] !== ".." && !path.isAbsolute(relative);
}

function foldersUpTo(from: string, root: string): string[] {
	if (!isWithin(from, root)) return [];
	const folders: string[] = [];
	for (let folder = from; ; folder = path.dirname(folder)) {
		folders.push(folder);
		if (samePath(folder, root) || path.dirname(folder) === folder)
			return folders;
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
