import path from "path";
import { isObject } from "../../base/objects.js";
import { FileSystemService } from "../../platform/file-system/file-system-service.js";
import { PACKAGE_NAME } from "../../platform/product/product-service.js";

interface GlobalInstall {
	readonly folder: RegExp;
	readonly advice: (version: string) => string;
}

// Each of these folders holds a package.json, as a project does. npx keeps
// running the copy it cached unless it is asked for the latest.
const GLOBAL_INSTALLS: readonly GlobalInstall[] = [
	{
		folder: /[\\/]_npx[\\/]/,
		advice: () => `Run npx ${PACKAGE_NAME}@latest to use it.`,
	},
	{
		folder: /[\\/]pnpm[\\/]global[\\/]\d+[\\/]/i,
		advice: (version) =>
			`Update with: pnpm add -g ${PACKAGE_NAME}@${version}`,
	},
	{
		folder: /[\\/]yarn[\\/](?:data[\\/])?global[\\/]/i,
		advice: (version) =>
			`Update with: yarn global add ${PACKAGE_NAME}@${version}`,
	},
	{
		folder: /[\\/]\.bun[\\/]install[\\/]global[\\/]/,
		advice: (version) =>
			`Update with: bun add -g ${PACKAGE_NAME}@${version}`,
	},
];

interface ProjectManager {
	readonly lockfiles: readonly string[];
	readonly add: string;
	readonly dev: string;
}

const PROJECT_MANAGERS: readonly ProjectManager[] = [
	{ lockfiles: ["pnpm-lock.yaml"], add: "pnpm add", dev: "-D" },
	{ lockfiles: ["yarn.lock"], add: "yarn add", dev: "-D" },
	{ lockfiles: ["bun.lock", "bun.lockb"], add: "bun add", dev: "--dev" },
];

const NPM: ProjectManager = { lockfiles: [], add: "npm i", dev: "-D" };

export class PackageInstall {
	constructor(
		private readonly installDir: string,
		@FileSystemService
		private readonly fileSystemService: FileSystemService
	) {}

	async advice(version: string): Promise<string | undefined> {
		const global = GLOBAL_INSTALLS.find(({ folder }) =>
			folder.test(this.installDir)
		);
		if (global) return global.advice(version);
		const project = /^(.*?)[\\/]node_modules[\\/]/.exec(
			this.installDir
		)?.[1];
		if (project === undefined) return undefined;
		const spec = `${PACKAGE_NAME}@${version}`;
		const manifest = await this.manifest(project);
		if (!manifest) return `Update with: npm i -g ${spec}`;
		const manager = await this.managerOf(project);
		const dev = this.isDevDependency(manifest) ? ` ${manager.dev}` : "";
		return `Update with: ${manager.add}${dev} ${spec}`;
	}

	private async manifest(project: string): Promise<unknown> {
		const file = path.join(project, "package.json");
		if (!(await this.fileSystemService.exists(file))) return undefined;
		try {
			return JSON.parse(await this.fileSystemService.readFile(file));
		} catch {
			return {};
		}
	}

	private async managerOf(project: string): Promise<ProjectManager> {
		for (const manager of PROJECT_MANAGERS)
			for (const lockfile of manager.lockfiles)
				if (
					await this.fileSystemService.exists(
						path.join(project, lockfile)
					)
				)
					return manager;
		return NPM;
	}

	private isDevDependency(manifest: unknown): boolean {
		return (
			isObject(manifest) &&
			isObject(manifest.devDependencies) &&
			Object.hasOwn(manifest.devDependencies, PACKAGE_NAME)
		);
	}
}
