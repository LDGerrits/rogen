import { FileSystemService } from "../../../platform/file-system/file-system-service.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { instantiationOf } from "../../../platform/instantiation/__tests__/instantiation-of.js";
import { PackageInstall } from "../package-install.js";

const PROJECT_INSTALL = "/repo/game/node_modules/@ldgerrits/rogen/dist";

describe("PackageInstall", () => {
	let fs: MemoryFileSystemService;

	beforeEach(() => {
		fs = new MemoryFileSystemService();
	});

	const adviceFor = (installDir: string) =>
		instantiationOf([FileSystemService, fs])
			.createInstance(PackageInstall, installDir)
			.advice("2.0.3");

	it.each([
		[
			"npx's cache",
			"/home/me/.npm/_npx/0360c9052a89b7f1/node_modules/@ldgerrits/rogen/dist",
			"Run npx @ldgerrits/rogen@latest to use it.",
		],
		[
			"npx's cache on Windows",
			"C:\\Users\\me\\AppData\\Local\\npm-cache\\_npx\\0360c9052a89b7f1\\node_modules\\@ldgerrits\\rogen\\dist",
			"Run npx @ldgerrits/rogen@latest to use it.",
		],
		[
			"a global pnpm install",
			"/home/me/.local/share/pnpm/global/5/node_modules/.pnpm/@ldgerrits+rogen@2.0.0/node_modules/@ldgerrits/rogen/dist",
			"Update with: pnpm add -g @ldgerrits/rogen@2.0.3",
		],
		[
			"a global pnpm install on Windows",
			"C:\\Users\\me\\AppData\\Local\\pnpm\\global\\5\\node_modules\\@ldgerrits\\rogen\\dist",
			"Update with: pnpm add -g @ldgerrits/rogen@2.0.3",
		],
		[
			"a global Yarn install",
			"/home/me/.config/yarn/global/node_modules/@ldgerrits/rogen/dist",
			"Update with: yarn global add @ldgerrits/rogen@2.0.3",
		],
		[
			"a global Yarn install on Windows",
			"C:\\Users\\me\\AppData\\Local\\Yarn\\Data\\global\\node_modules\\@ldgerrits\\rogen\\dist",
			"Update with: yarn global add @ldgerrits/rogen@2.0.3",
		],
		[
			"a global Bun install",
			"/home/me/.bun/install/global/node_modules/@ldgerrits/rogen/dist",
			"Update with: bun add -g @ldgerrits/rogen@2.0.3",
		],
		[
			"a global npm install",
			"/usr/lib/node_modules/@ldgerrits/rogen/dist",
			"Update with: npm i -g @ldgerrits/rogen@2.0.3",
		],
	])("should name the command for %s", async (_case, installDir, advice) => {
		await fs.writeFile(
			"/home/me/.npm/_npx/0360c9052a89b7f1/package.json",
			"{}"
		);
		await fs.writeFile(
			"/home/me/.local/share/pnpm/global/5/package.json",
			"{}"
		);
		await fs.writeFile("/home/me/.config/yarn/global/package.json", "{}");
		await fs.writeFile("/home/me/.bun/install/global/package.json", "{}");

		expect(await adviceFor(installDir)).toBe(advice);
	});

	it.each([
		[undefined, "npm i -D"],
		["pnpm-lock.yaml", "pnpm add -D"],
		["yarn.lock", "yarn add -D"],
		["bun.lock", "bun add --dev"],
		["bun.lockb", "bun add --dev"],
	])(
		"should name the project's package manager for a lockfile of %s",
		async (lockfile, command) => {
			await fs.writeFile(
				"/repo/game/package.json",
				JSON.stringify({
					devDependencies: { "@ldgerrits/rogen": "^2.0.0" },
				})
			);
			if (lockfile) await fs.writeFile(`/repo/game/${lockfile}`, "");

			expect(await adviceFor(PROJECT_INSTALL)).toBe(
				`Update with: ${command} @ldgerrits/rogen@2.0.3`
			);
		}
	);

	it.each([
		["a plain dependency", JSON.stringify({ dependencies: {} })],
		["a package.json it can't read", "{"],
	])("should add no dev flag for %s", async (_case, manifest) => {
		await fs.writeFile("/repo/game/package.json", manifest);

		expect(await adviceFor(PROJECT_INSTALL)).toBe(
			"Update with: npm i @ldgerrits/rogen@2.0.3"
		);
	});

	it("should leave a binary outside node_modules to the caller", async () => {
		expect(
			await adviceFor("/home/me/.rokit/tool-storage/rogen/dist")
		).toBeUndefined();
	});
});
