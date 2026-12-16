import path from "path";
import { FileSystemService } from "../../../platform/file-system/file-system-service.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { instantiationOf } from "../../../platform/instantiation/__tests__/instantiation-of.js";
import { PackageInstall } from "../package-install.js";

const PROJECT_INSTALL = "/repo/game/node_modules/@ldgerrits/rogen/dist";
const YARN_GLOBAL_CACHE =
	"/home/me/.yarn/berry/cache/@ldgerrits-rogen-npm-2.0.0-abc-10c0.zip/node_modules/@ldgerrits/rogen/dist";

describe("PackageInstall", () => {
	let fs: MemoryFileSystemService;

	beforeEach(() => {
		fs = new MemoryFileSystemService();
	});

	const adviceFor = (installDir: string, cwd = "/repo/game") =>
		instantiationOf([FileSystemService, fs])
			.createInstance(PackageInstall, installDir, cwd)
			.advice("2.0.3");

	const writeManifest = (folder: string, fields: object) =>
		fs.writeFile(`${folder}/package.json`, JSON.stringify(fields));

	const devDependent = { devDependencies: { "@ldgerrits/rogen": "^2.0.0" } };

	describe("advice", () => {
		it.each([
			[
				"npx's cache",
				"/home/me/.npm/_npx/0360c9052a89b7f1/node_modules/@ldgerrits/rogen/dist",
				"Run npx @ldgerrits/rogen@2.0.3 to use it.",
			],
			[
				"npx's cache on Windows",
				"C:\\Users\\me\\AppData\\Local\\npm-cache\\_npx\\0360c9052a89b7f1\\node_modules\\@ldgerrits\\rogen\\dist",
				"Run npx @ldgerrits/rogen@2.0.3 to use it.",
			],
			[
				"pnpm dlx",
				"/home/me/.cache/pnpm/dlx/3f2a/193-9c1/node_modules/.pnpm/@ldgerrits+rogen@2.0.0/node_modules/@ldgerrits/rogen/dist",
				"Run pnpm dlx @ldgerrits/rogen@2.0.3 to use it.",
			],
			[
				"bunx",
				"/tmp/bunx-1000-@ldgerrits/rogen@latest/node_modules/@ldgerrits/rogen/dist",
				"Run bunx @ldgerrits/rogen@2.0.3 to use it.",
			],
			[
				"yarn dlx",
				"/tmp/xfs-1a2b3c4d/dlx-4242/node_modules/@ldgerrits/rogen/dist",
				"Run yarn dlx @ldgerrits/rogen@2.0.3 to use it.",
			],
			[
				"yarn dlx from Yarn's global cache",
				YARN_GLOBAL_CACHE,
				"Run yarn dlx @ldgerrits/rogen@2.0.3 to use it.",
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
		])(
			"should name the command for %s",
			async (_case, installDir, advice) => {
				await fs.writeFile(
					"/home/me/.npm/_npx/0360c9052a89b7f1/package.json",
					"{}"
				);
				await fs.writeFile(
					"/home/me/.local/share/pnpm/global/5/package.json",
					"{}"
				);
				await fs.writeFile(
					"/home/me/.config/yarn/global/package.json",
					"{}"
				);
				await fs.writeFile(
					"/home/me/.bun/install/global/package.json",
					"{}"
				);

				expect(await adviceFor(installDir)).toBe(advice);
			}
		);

		it.each([
			[undefined, "npm i -D"],
			["pnpm-lock.yaml", "pnpm add -D"],
			["yarn.lock", "yarn add -D"],
			["bun.lock", "bun add --dev"],
			["bun.lockb", "bun add --dev"],
		])(
			"should name the project's package manager for a lockfile of %s",
			async (lockfile, command) => {
				await writeManifest("/repo/game", devDependent);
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
			await writeManifest("/repo", {});
			await fs.writeFile("/repo/pnpm-lock.yaml", "");
			await writeManifest("/repo/packages/game", devDependent);

			expect(
				await adviceFor(
					"/repo/node_modules/.pnpm/@ldgerrits+rogen@2.0.0/node_modules/@ldgerrits/rogen/dist",
					"/repo/packages/game/src"
				)
			).toBe("Update with: pnpm add -D @ldgerrits/rogen@2.0.3");
		});

		it("should look past a workspace package's own node_modules for the manager", async () => {
			await writeManifest("/repo", {
				packageManager: "yarn@4.5.0",
				workspaces: ["packages/*"],
			});
			await fs.writeFile("/repo/yarn.lock", "");
			await writeManifest("/repo/packages/game", devDependent);

			expect(
				await adviceFor(
					"/repo/packages/game/node_modules/@ldgerrits/rogen/dist",
					"/repo/packages/game"
				)
			).toBe("Update with: yarn add -D @ldgerrits/rogen@2.0.3");
		});

		it("should name the workspace root to update from another package", async () => {
			await writeManifest("/repo", devDependent);
			await fs.writeFile("/repo/pnpm-workspace.yaml", "");
			await fs.writeFile("/repo/pnpm-lock.yaml", "");
			await writeManifest("/repo/packages/game", {});

			expect(
				await adviceFor(
					"/repo/node_modules/.pnpm/@ldgerrits+rogen@2.0.0/node_modules/@ldgerrits/rogen/dist",
					"/repo/packages/game"
				)
			).toBe(
				`Update in ${path.join("..", "..")} with: pnpm add -D -w @ldgerrits/rogen@2.0.3`
			);
		});

		it.each([
			[
				"Yarn 1 by its packageManager",
				{ packageManager: "yarn@1.22.22" },
				[],
				"-D -W",
			],
			["Yarn 1 with no .yarnrc.yml", {}, [], "-D -W"],
			[
				"Yarn 4 by its packageManager",
				{ packageManager: "yarn@4.5.0" },
				[],
				"-D",
			],
			["Yarn 4 by its .yarnrc.yml", {}, [".yarnrc.yml"], "-D"],
		])(
			"should flag a Yarn workspace root for %s",
			async (_case, fields, files, flags) => {
				await writeManifest("/repo", {
					...devDependent,
					...fields,
					workspaces: ["packages/*"],
				});
				await fs.writeFile("/repo/yarn.lock", "");
				for (const file of files)
					await fs.writeFile(`/repo/${file}`, "");

				expect(
					await adviceFor(
						"/repo/node_modules/@ldgerrits/rogen/dist",
						"/repo"
					)
				).toBe(`Update with: yarn add ${flags} @ldgerrits/rogen@2.0.3`);
			}
		);

		it("should take the workspace's packageManager over a stray lockfile in a package", async () => {
			await writeManifest("/repo", {
				packageManager: "pnpm@9.1.0",
				workspaces: ["packages/*"],
			});
			await writeManifest("/repo/packages/game", devDependent);
			await fs.writeFile("/repo/packages/game/package-lock.json", "");

			expect(
				await adviceFor(
					"/repo/node_modules/.pnpm/@ldgerrits+rogen@2.0.0/node_modules/@ldgerrits/rogen/dist",
					"/repo/packages/game"
				)
			).toBe("Update with: pnpm add -D @ldgerrits/rogen@2.0.3");
		});

		it("should not read a manager from above the project", async () => {
			await writeManifest("/home/me", { packageManager: "yarn@4.5.0" });
			await fs.writeFile("/home/me/yarn.lock", "");
			await writeManifest("/home/me/game", devDependent);

			expect(
				await adviceFor(
					"/home/me/game/node_modules/@ldgerrits/rogen/dist",
					"/home/me/game"
				)
			).toBe("Update with: npm i -D @ldgerrits/rogen@2.0.3");
		});

		it("should not flag a workspace root that doesn't list Rogen", async () => {
			await writeManifest("/repo", { workspaces: ["packages/*"] });
			await fs.writeFile("/repo/yarn.lock", "");
			await writeManifest("/repo/packages/game", devDependent);

			expect(
				await adviceFor(
					"/repo/node_modules/@ldgerrits/rogen/dist",
					"/repo"
				)
			).toBe("Update with: yarn add @ldgerrits/rogen@2.0.3");
		});

		it("should read a project at the top of the file system", async () => {
			await writeManifest("/", devDependent);
			await writeManifest("/app", {});

			expect(
				await adviceFor("/node_modules/@ldgerrits/rogen/dist", "/app")
			).toBe(`Update in .. with: npm i -D @ldgerrits/rogen@2.0.3`);
		});

		it("should name the project to update when run from outside it", async () => {
			await writeManifest("/repo/game", devDependent);

			expect(await adviceFor(PROJECT_INSTALL, "/elsewhere")).toBe(
				`Update in ${path.join("..", "repo", "game")} with: npm i -D @ldgerrits/rogen@2.0.3`
			);
		});

		it("should read a Yarn Plug'n'Play project above its .yarn folder", async () => {
			await writeManifest("/repo/game", devDependent);
			await fs.writeFile("/repo/game/yarn.lock", "");

			expect(
				await adviceFor(
					"/repo/game/.yarn/unplugged/@ldgerrits-rogen-npm-2.0.0-abc/node_modules/@ldgerrits/rogen/dist"
				)
			).toBe("Update with: yarn add -D @ldgerrits/rogen@2.0.3");
		});

		it("should find the project from where it runs when Yarn runs Rogen from its global cache", async () => {
			await writeManifest("/repo/game", devDependent);
			await fs.writeFile("/repo/game/yarn.lock", "");

			expect(await adviceFor(YARN_GLOBAL_CACHE, "/repo/game/src")).toBe(
				"Update with: yarn add -D @ldgerrits/rogen@2.0.3"
			);
		});

		it("should take Yarn's global cache under a project that doesn't use Yarn for yarn dlx", async () => {
			await writeManifest("/repo/game", devDependent);
			await fs.writeFile("/repo/game/package-lock.json", "");

			expect(await adviceFor(YARN_GLOBAL_CACHE)).toBe(
				"Run yarn dlx @ldgerrits/rogen@2.0.3 to use it."
			);
		});

		it("should not take a project folder named like a runner's for one", async () => {
			await writeManifest("/home/me/code/bunx-demo", devDependent);

			expect(
				await adviceFor(
					"/home/me/code/bunx-demo/node_modules/@ldgerrits/rogen/dist",
					"/home/me/code/bunx-demo"
				)
			).toBe("Update with: npm i -D @ldgerrits/rogen@2.0.3");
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
			await writeManifest("/repo/game", fields);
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
});
