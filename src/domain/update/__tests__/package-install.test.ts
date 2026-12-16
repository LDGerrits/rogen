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

	const adviceFor = (installDir: string, cwd = "/repo/game") =>
		instantiationOf([FileSystemService, fs])
			.createInstance(PackageInstall, installDir, cwd)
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
			"pnpm dlx",
			"/home/me/.cache/pnpm/dlx/3f2a/193-9c1/node_modules/.pnpm/@ldgerrits+rogen@2.0.0/node_modules/@ldgerrits/rogen/dist",
			"Run pnpm dlx @ldgerrits/rogen@latest to use it.",
		],
		[
			"bunx",
			"/tmp/bunx-1000-@ldgerrits/rogen@latest/node_modules/@ldgerrits/rogen/dist",
			"Run bunx @ldgerrits/rogen@latest to use it.",
		],
		[
			"yarn dlx",
			"/tmp/xfs-1a2b3c4d/dlx-4242/node_modules/@ldgerrits/rogen/dist",
			"Run yarn dlx @ldgerrits/rogen@latest to use it.",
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
		["a package.json that holds no object", "null"],
	])("should add no dev flag for %s", async (_case, manifest) => {
		await fs.writeFile("/repo/game/package.json", manifest);

		expect(await adviceFor(PROJECT_INSTALL)).toBe(
			"Update with: npm i @ldgerrits/rogen@2.0.3"
		);
	});

	it("should read the workspace package that lists Rogen, and the lockfile above it", async () => {
		await fs.writeFile("/repo/package.json", "{}");
		await fs.writeFile("/repo/pnpm-lock.yaml", "");
		await fs.writeFile(
			"/repo/packages/game/package.json",
			JSON.stringify({
				devDependencies: { "@ldgerrits/rogen": "^2.0.0" },
			})
		);

		expect(
			await adviceFor(
				"/repo/node_modules/.pnpm/@ldgerrits+rogen@2.0.0/node_modules/@ldgerrits/rogen/dist",
				"/repo/packages/game/src"
			)
		).toBe("Update with: pnpm add -D @ldgerrits/rogen@2.0.3");
	});

	it("should read the package above node_modules when run from outside it", async () => {
		await fs.writeFile(
			"/repo/game/package.json",
			JSON.stringify({
				devDependencies: { "@ldgerrits/rogen": "^2.0.0" },
			})
		);

		expect(await adviceFor(PROJECT_INSTALL, "/elsewhere")).toBe(
			"Update with: npm i -D @ldgerrits/rogen@2.0.3"
		);
	});

	it("should read a Yarn Plug'n'Play project above its .yarn folder", async () => {
		await fs.writeFile(
			"/repo/game/package.json",
			JSON.stringify({
				devDependencies: { "@ldgerrits/rogen": "^2.0.0" },
			})
		);
		await fs.writeFile("/repo/game/yarn.lock", "");

		expect(
			await adviceFor(
				"/repo/game/.yarn/unplugged/@ldgerrits-rogen-npm-2.0.0-abc/node_modules/@ldgerrits/rogen/dist"
			)
		).toBe("Update with: yarn add -D @ldgerrits/rogen@2.0.3");
	});

	it.each([
		[
			"the manager package.json names",
			{ packageManager: "pnpm@9.1.0+sha512.abc" },
			["yarn.lock"],
			"pnpm add",
		],
		[
			"npm's lockfile beside a stale one",
			{},
			["yarn.lock", "package-lock.json"],
			"npm i",
		],
		[
			"npm for a manager it doesn't know",
			{ packageManager: "deno@2.0.0" },
			[],
			"npm i",
		],
	])("should take %s", async (_case, fields, lockfiles, add) => {
		await fs.writeFile("/repo/game/package.json", JSON.stringify(fields));
		for (const lockfile of lockfiles)
			await fs.writeFile(`/repo/game/${lockfile}`, "");

		expect(await adviceFor(PROJECT_INSTALL)).toBe(
			`Update with: ${add} @ldgerrits/rogen@2.0.3`
		);
	});

	it("should leave a binary outside node_modules to the caller", async () => {
		expect(
			await adviceFor("/home/me/.rokit/tool-storage/rogen/dist")
		).toBeUndefined();
	});
});
