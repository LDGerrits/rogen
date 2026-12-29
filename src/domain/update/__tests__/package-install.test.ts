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

	const adviceFor = (
		installDir: string,
		cwd = "/repo/game",
		script = "/home/me/bin/rogen"
	) =>
		instantiationOf([FileSystemService, fs])
			.createInstance(PackageInstall, installDir, script, cwd)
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
				"bunx in Bun's cache",
				"/home/me/.cache/.bun/install/cache/.bunx-1000/@ldgerrits/rogen@2.0.0/node_modules/@ldgerrits/rogen/dist",
				"Run bunx @ldgerrits/rogen@2.0.3 to use it.",
			],
			[
				"yarn dlx",
				"/tmp/xfs-1a2b3c4d/dlx-4242/node_modules/@ldgerrits/rogen/dist",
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
				"a global pnpm 11 install outside pnpm's store",
				"/home/me/.local/share/pnpm/global/v11/2fb8/node_modules/.pnpm/@ldgerrits+rogen@2.0.0/node_modules/@ldgerrits/rogen/dist",
				"Update with: pnpm add -g @ldgerrits/rogen@2.0.3",
			],
			[
				"a global pnpm install in pnpm's store",
				"/home/me/.local/share/pnpm/store/v11/links/@ldgerrits/rogen/2.0.0/ea7b/node_modules/@ldgerrits/rogen/dist",
				"Update with: pnpm add -g @ldgerrits/rogen@2.0.3",
			],
			[
				"a global pnpm install in pnpm's store on Windows",
				"C:\\Users\\me\\AppData\\Local\\pnpm\\store\\v11\\links\\@ldgerrits\\rogen\\2.0.0\\ea7b\\node_modules\\@ldgerrits\\rogen\\dist",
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
					"/home/me/.local/share/pnpm/global/v11/2fb8/package.json",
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

		it("should flag a pnpm workspace root that lists Rogen", async () => {
			await writeManifest("/repo", devDependent);
			await fs.writeFile("/repo/pnpm-workspace.yaml", "");
			await fs.writeFile("/repo/pnpm-lock.yaml", "");
			await writeManifest("/repo/packages/game", {});

			expect(
				await adviceFor(
					"/repo/node_modules/.pnpm/@ldgerrits+rogen@2.0.0/node_modules/@ldgerrits/rogen/dist",
					"/repo/packages/game"
				)
			).toBe("Update with: pnpm add -D -w @ldgerrits/rogen@2.0.3");
		});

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
			await writeManifest("/repo", {});
			await fs.writeFile("/repo/pnpm-workspace.yaml", "");
			await fs.writeFile("/repo/pnpm-lock.yaml", "");
			await writeManifest("/repo/packages/game", devDependent);

			expect(
				await adviceFor(
					"/repo/node_modules/@ldgerrits/rogen/dist",
					"/repo"
				)
			).toBe("Update with: pnpm add @ldgerrits/rogen@2.0.3");
		});

		it("should read a project at the top of the file system", async () => {
			await writeManifest("/", devDependent);
			await writeManifest("/app", {});

			expect(
				await adviceFor("/node_modules/@ldgerrits/rogen/dist", "/app")
			).toBe("Update with: npm i -D @ldgerrits/rogen@2.0.3");
		});

		it("should read the package above node_modules when run from outside it", async () => {
			await writeManifest("/repo/game", devDependent);

			expect(await adviceFor(PROJECT_INSTALL, "/elsewhere")).toBe(
				"Update with: npm i -D @ldgerrits/rogen@2.0.3"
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

		it.each(["bunx-demo", "bunx-2"])(
			"should not take a project folder named %s for a runner's",
			async (name) => {
				await writeManifest(`/home/me/code/${name}`, devDependent);

				expect(
					await adviceFor(
						`/home/me/code/${name}/node_modules/@ldgerrits/rogen/dist`,
						`/home/me/code/${name}`
					)
				).toBe("Update with: npm i -D @ldgerrits/rogen@2.0.3");
			}
		);

		describe("in pnpm's store", () => {
			const STORED =
				"/home/me/.local/share/pnpm/store/v11/links/@ldgerrits/rogen/2.0.0/ea7b/node_modules/@ldgerrits/rogen";

			beforeEach(async () => {
				await fs.writeFile(`${STORED}/dist/bundle.cjs`, "");
				await writeManifest("/repo", {});
				await fs.writeFile("/repo/pnpm-lock.yaml", "");
				await fs.writeFile("/repo/pnpm-workspace.yaml", "");
				await writeManifest("/repo/packages/game", devDependent);
			});

			it("should update the project that links to it", async () => {
				await fs.createSymbolicLink(
					STORED,
					"/repo/packages/game/node_modules/@ldgerrits/rogen"
				);

				expect(
					await adviceFor(`${STORED}/dist`, "/repo/packages/game/src")
				).toBe("Update with: pnpm add -D @ldgerrits/rogen@2.0.3");
			});

			it("should update the global install when the project has another copy", async () => {
				await fs.writeFile(
					"/repo/packages/game/node_modules/@ldgerrits/rogen/package.json",
					"{}"
				);

				expect(
					await adviceFor(`${STORED}/dist`, "/repo/packages/game")
				).toBe("Update with: pnpm add -g @ldgerrits/rogen@2.0.3");
			});

			it.each([
				[
					"pnpm dlx, which runs the store's copy itself",
					`${STORED}/dist/bundle.cjs`,
					"Run pnpm dlx @ldgerrits/rogen@2.0.3 to use it.",
				],
				[
					"a global install, which runs through its link",
					"/home/me/.local/share/pnpm/global/v11/cc52/node_modules/@ldgerrits/rogen/dist/bundle.cjs",
					"Update with: pnpm add -g @ldgerrits/rogen@2.0.3",
				],
			])(
				"should name the command for %s",
				async (_case, script, advice) => {
					expect(
						await adviceFor(
							`${STORED}/dist`,
							"/repo/packages/game",
							script
						)
					).toBe(advice);
				}
			);
		});

		describe("in Yarn's global cache", () => {
			const CACHES = [
				"/home/me/.yarn/berry/cache/@ldgerrits-rogen-npm-2.0.0-abc.zip/node_modules/@ldgerrits/rogen/dist",
				"C:\\Users\\me\\AppData\\Local\\Yarn\\Berry\\cache\\@ldgerrits-rogen-npm-2.0.0-abc.zip\\node_modules\\@ldgerrits\\rogen\\dist",
			];

			it.each(CACHES)(
				"should update the project it was run in, from %s",
				async (cached) => {
					await writeManifest("/repo/game", devDependent);

					expect(await adviceFor(cached, "/repo/game/src")).toBe(
						"Update with: yarn add -D @ldgerrits/rogen@2.0.3"
					);
				}
			);

			it("should leave a run outside any project that lists Rogen to the caller", async () => {
				await writeManifest("/repo/game", {});

				expect(
					await adviceFor(CACHES[0], "/repo/game")
				).toBeUndefined();
			});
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
