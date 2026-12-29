import { toNative } from "../../../base/path.js";
import { MockEnvironmentService } from "../../../platform/environment/__tests__/mock-environment-service.js";
import { EnvironmentService } from "../../../platform/environment/environment-service.js";
import { FileSystemService } from "../../../platform/file-system/file-system-service.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { instantiationOf } from "../../../platform/instantiation/__tests__/instantiation-of.js";
import { LogLevel } from "../../../platform/log/log-service.js";
import { MockProductService } from "../../../platform/product/__tests__/mock-product-service.js";
import {
	DOCS_URL,
	ProductService,
} from "../../../platform/product/product-service.js";
import { MockRequestService } from "../../../platform/request/__tests__/mock-request-service.js";
import { RequestService } from "../../../platform/request/request-service.js";
import { ToolchainService } from "../../toolchain/toolchain-service.js";
import { toolchainOf } from "../../toolchain/__tests__/toolchain-of.js";
import { CoreUpdateService } from "../core-update-service.js";

const CACHE_FILE = "/mock/cache/rogen/update-check.json";
const RELEASES_URL =
	"https://api.github.com/repos/LDGerrits/rogen/releases?per_page=30";
const DAY = 24 * 60 * 60 * 1000;

describe("CoreUpdateService", () => {
	let fs: MemoryFileSystemService;
	let requests: MockRequestService;
	let clock: number;

	const serviceOf = (
		options: {
			version?: string;
			checks?: boolean;
			installDir?: string;
			cwd?: string;
			quiet?: boolean;
			plain?: boolean;
			variables?: Record<string, string>;
		} = {}
	) => {
		const {
			version = "2.0.0",
			checks = true,
			cwd = "/repo/game",
		} = options;
		return instantiationOf(
			[FileSystemService, fs],
			[RequestService, requests],
			[ProductService, new MockProductService(version)],
			[
				EnvironmentService,
				new MockEnvironmentService(
					cwd,
					options.quiet ? LogLevel.Error : LogLevel.Info,
					checks,
					undefined,
					undefined,
					undefined,
					undefined,
					undefined,
					undefined,
					undefined,
					options.variables,
					options.plain ?? !checks
				),
			],
			[ToolchainService, toolchainOf(fs)]
		).createInstance(
			CoreUpdateService,
			options.installDir ?? "/home/me/.rokit/tool-storage/rogen/dist",
			"/home/me/.rokit/bin/rogen",
			() => clock
		);
	};

	const shown = async (service: CoreUpdateService) => {
		const news = await service.check();
		await news?.markShown();
		return news?.text;
	};

	const check = (options: Parameters<typeof serviceOf>[0] = {}) =>
		shown(serviceOf(options));

	const publish = async (versions: readonly string[]) => {
		let known: Record<string, unknown> = {};
		try {
			known = JSON.parse(await fs.readFile(CACHE_FILE)) as typeof known;
		} catch {
			known = {};
		}
		await fs.writeFile(
			CACHE_FILE,
			JSON.stringify({ ...known, checkedAt: clock, versions })
		);
	};

	const answer = (...tags: string[]) =>
		requests.responses.set(RELEASES_URL, {
			status: 200,
			contentType: "application/json",
			body: new TextEncoder().encode(
				JSON.stringify(tags.map((tag_name) => ({ tag_name })))
			),
		});

	const answerWith = (status: number, body: unknown) =>
		requests.responses.set(RELEASES_URL, {
			status,
			contentType: "application/json",
			body: new TextEncoder().encode(JSON.stringify(body)),
		});

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		requests = new MockRequestService();
		clock = 1_000 * DAY;
		await fs.createDirectory("/repo/game");
	});

	describe("the listing", () => {
		it("should answer from the cache while a check beside it asks, then from what it found", async () => {
			answer("v2.0.3", "v2.0.0");
			const service = serviceOf();

			expect(await shown(service)).toBeUndefined();
			await service.whenRefreshed();

			expect(requests.requested).toEqual([RELEASES_URL]);
			expect(await shown(service)).toContain("Rogen 2.0.3 is out");
		});

		it("should not ask again within a day, and ask once after it", async () => {
			answer("v2.0.1");
			const service = serviceOf();
			await shown(service);
			await service.whenRefreshed();

			clock += DAY - 1;
			await shown(service);
			await service.whenRefreshed();
			expect(requests.requested).toHaveLength(1);

			clock += 1;
			await shown(service);
			await service.whenRefreshed();
			expect(requests.requested).toHaveLength(2);
		});

		it("should not ask at all while it can't keep the time of its check", async () => {
			await fs.writeFile("/mock/cache/rogen", "");
			answer("v2.0.3");
			const service = serviceOf();

			await shown(service);
			await service.whenRefreshed();

			expect(requests.requested).toEqual([]);
		});

		it("should ask again once the last check lies in the future", async () => {
			answer("v2.0.3");
			await fs.writeFile(
				CACHE_FILE,
				JSON.stringify({ checkedAt: clock + 30 * DAY, versions: [] })
			);
			const service = serviceOf();

			await shown(service);
			await service.whenRefreshed();

			expect(requests.requested).toHaveLength(1);
		});

		it("should ask once for checks that overlap", async () => {
			answer("v2.0.1");
			const service = serviceOf();

			await Promise.all([shown(service), shown(service)]);
			await service.whenRefreshed();

			expect(requests.requested).toHaveLength(1);
		});

		it("should still announce what the check found, and say it once", async () => {
			answer("v2.1.0-rc-1");
			const service = serviceOf({ version: "2.0.0-beta.1" });
			await shown(service);
			await service.whenRefreshed();

			expect(await shown(service)).toContain("Rogen 2.1.0-rc-1 is out");
			expect(await shown(service)).toBeUndefined();
		});

		it.each([
			["a listing that is no list", 200, { message: "rate limited" }],
			["a failed request", 500, [{ tag_name: "v2.0.3" }]],
			["drafts", 200, [{ tag_name: "v2.0.3", draft: true }]],
			["tags that are no version", 200, [{ tag_name: "nightly" }]],
			["releases with no tag", 200, [{}, null, { tag_name: 3 }]],
		])("should say nothing for %s", async (_, status, body) => {
			answerWith(status, body);
			const service = serviceOf();
			await shown(service);
			await service.whenRefreshed();

			expect(await shown(service)).toBeUndefined();
		});

		it("should keep what it knew when a check finds nothing", async () => {
			await publish(["2.0.3"]);
			clock += DAY;
			answerWith(200, []);
			const service = serviceOf();
			const first = await shown(service);
			await service.whenRefreshed();

			expect(first).toContain("Rogen 2.0.3 is out");
			expect(JSON.parse(await fs.readFile(CACHE_FILE)).versions).toEqual([
				"2.0.3",
			]);
		});

		it("should say nothing when it can't write what it found", async () => {
			answer("v2.0.3");
			fs.writeFile = () => Promise.reject(new Error("read-only"));
			const service = serviceOf();
			await shown(service);
			await service.whenRefreshed();

			expect(await shown(service)).toBeUndefined();
		});

		it("should say nothing when no check has ever worked", async () => {
			const service = serviceOf();

			expect(await shown(service)).toBeUndefined();
			await service.whenRefreshed();
			expect(await shown(service)).toBeUndefined();
		});
	});

	describe("which release", () => {
		it("should name the newest release when the installed one is older", async () => {
			await publish(["2.0.3", "2.0.1", "2.0.2"]);

			expect(await check()).toEqual(
				"Rogen 2.0.3 is out (you have 2.0.0). See https://github.com/LDGerrits/rogen/releases/tag/v2.0.3"
			);
		});

		it.each([
			["the same release", ["2.0.0"]],
			["only older releases", ["1.4.4", "2.0.0-beta.1"]],
			["nothing published", []],
		])("should say nothing with %s", async (_, versions) => {
			await publish(versions);

			expect(await check()).toBeUndefined();
		});

		it("should not tell a stable version about a prerelease", async () => {
			await publish(["2.1.0-beta.1", "2.0.0"]);

			expect(await check()).toBeUndefined();
		});

		it("should tell a prerelease about a later prerelease and the release", async () => {
			await publish(["2.0.0-beta.2"]);
			expect(await check({ version: "2.0.0-beta.1" })).toContain(
				"Rogen 2.0.0-beta.2 is out (you have 2.0.0-beta.1)."
			);

			await publish(["2.0.0-beta.2", "2.0.0"]);
			expect(await check({ version: "2.0.0-beta.1" })).toContain(
				"Rogen 2.0.0 is out"
			);
		});

		it.each([
			["a later number", "2.0.0-beta.2", "2.0.0-beta.10"],
			["a number before a name", "2.0.0-beta.1", "2.0.0-beta.x"],
			["a later name", "2.0.0-beta.1", "2.0.0-rc.1"],
			["one more identifier", "2.0.0-beta", "2.0.0-beta.1"],
		])(
			"should tell of a prerelease with %s",
			async (_, installed, later) => {
				await publish([later]);

				expect(await check({ version: installed })).toContain(
					`Rogen ${later} is out`
				);
			}
		);

		it("should not tell of a prerelease with a name before the installed one", async () => {
			await publish(["2.0.0-alpha.1", "2.0.0-beta"]);

			expect(await check({ version: "2.0.0-beta.1" })).toBeUndefined();
		});

		it("should say nothing when the installed version is not known", async () => {
			await publish(["2.0.3"]);

			expect(await check({ version: "unknown" })).toBeUndefined();
		});
	});

	describe("when it speaks", () => {
		beforeEach(async () => {
			await publish(["2.0.3"]);
		});

		it("should say nothing, and ask nothing, for a run that does not check", async () => {
			clock += DAY;

			expect(await check({ checks: false })).toBeUndefined();
			expect(requests.requested).toEqual([]);
		});

		it.each([
			["--quiet", { quiet: true }],
			["--json", { plain: true }],
			[
				"ROGEN_NO_UPDATE_CHECK=1",
				{ variables: { ROGEN_NO_UPDATE_CHECK: "1" } },
			],
			[
				"ROGEN_NO_UPDATE_CHECK=TRUE",
				{ variables: { ROGEN_NO_UPDATE_CHECK: "TRUE" } },
			],
			[
				"NO_UPDATE_NOTIFIER=1",
				{ variables: { NO_UPDATE_NOTIFIER: "1" } },
			],
		])("should say nothing under %s", async (_, options) => {
			expect(await check(options)).toBeUndefined();
		});

		it.each(["", "0", "false", "FALSE"])(
			"should still say it with ROGEN_NO_UPDATE_CHECK=%j",
			async (value) => {
				expect(
					await check({ variables: { ROGEN_NO_UPDATE_CHECK: value } })
				).toContain("Rogen 2.0.3 is out");
			}
		);

		it("should say it once for a version, however long it waits", async () => {
			expect(await check()).toBeDefined();
			expect(await check()).toBeUndefined();

			clock += 30 * DAY;
			await publish(["2.0.3"]);
			expect(await check()).toBeUndefined();
		});

		it("should still announce a stable release after a prerelease install announced a later one", async () => {
			await publish(["2.1.0-rc.2", "2.0.3"]);
			expect(await check({ version: "2.1.0-rc.1" })).toContain(
				"Rogen 2.1.0-rc.2 is out"
			);

			expect(await check({ version: "2.0.0" })).toContain(
				"Rogen 2.0.3 is out"
			);
		});

		it("should say it again for a newer version", async () => {
			await check();
			await publish(["2.0.4", "2.0.3"]);

			expect(await check()).toContain("Rogen 2.0.4 is out");
		});
	});

	describe("after an update", () => {
		const RELEASE = "https://github.com/LDGerrits/rogen/releases/tag";

		it("should say nothing the first time Rogen runs", async () => {
			expect(await check({ version: "2.0.0" })).toBeUndefined();
		});

		it("should say once what the update brought", async () => {
			await check({ version: "2.0.0" });
			await publish(["2.1.0", "2.0.0"]);

			expect(await check({ version: "2.1.0" })).toBe(
				`Rogen updated to 2.1.0 (from 2.0.0). What's new: ${RELEASE}/v2.1.0`
			);
			expect(await check({ version: "2.1.0" })).toBeUndefined();
		});

		it("should name breaking changes for a new major version", async () => {
			await check({ version: "1.4.4" });
			await publish(["2.0.0", "1.4.4"]);

			expect(await check({ version: "2.0.0" })).toBe(
				`Rogen updated to 2.0.0 (from 1.4.4), with breaking changes. What's new: ${RELEASE}/v2.0.0`
			);
		});

		it("should say nothing as runs switch between two installs", async () => {
			await check({ version: "2.0.0" });
			await check({ version: "2.1.0" });

			expect(await check({ version: "2.0.0" })).toBeUndefined();
			expect(await check({ version: "2.1.0" })).toBeUndefined();
		});

		it("should say it beside a newer release", async () => {
			await check({ version: "2.0.0" });
			await publish(["2.2.0", "2.1.0"]);

			expect((await check({ version: "2.1.0" }))?.split("\n")).toEqual([
				`Rogen updated to 2.1.0 (from 2.0.0). What's new: ${RELEASE}/v2.1.0`,
				expect.stringContaining("Rogen 2.2.0 is out (you have 2.1.0)."),
			]);
		});

		it("should link the changelog when the update skips a release", async () => {
			await check({ version: "2.0.0" });
			await publish(["2.1.0", "2.0.5"]);

			expect(await check({ version: "2.1.0" })).toBe(
				`Rogen updated to 2.1.0 (from 2.0.0). What's new: ${DOCS_URL}/changelog`
			);
		});

		it("should link the changelog while the listing doesn't know the new version yet", async () => {
			await check({ version: "2.0.0" });
			await publish(["2.0.0"]);

			expect(await check({ version: "2.1.0" })).toBe(
				`Rogen updated to 2.1.0 (from 2.0.0). What's new: ${DOCS_URL}/changelog`
			);
		});

		it.each([
			["the version", "/home/me/.rokit/tool-storage/ldgerrits/rogen/{v}"],
			["v and the version", "/opt/rogen/v{v}/bin"],
			[
				"pnpm's store",
				"/repo/node_modules/.pnpm/@ldgerrits+rogen@{v}/node_modules/@ldgerrits/rogen/dist",
			],
		])(
			"should know an install whose folder is named by %s",
			async (_case, folder) => {
				await check({
					version: "2.0.0",
					installDir: folder.replace("{v}", "2.0.0"),
				});

				expect(
					await check({
						version: "2.1.0",
						installDir: folder.replace("{v}", "2.1.0"),
					})
				).toContain("Rogen updated to 2.1.0 (from 2.0.0)");
			}
		);

		it("should keep a folder whose name only holds the version", async () => {
			await check({
				version: "2.0.0",
				installDir:
					"/home/me/game-2.0.0/node_modules/@ldgerrits/rogen/dist",
			});

			expect(
				await check({
					version: "2.1.0",
					installDir:
						"/home/me/game-2.0.0/node_modules/@ldgerrits/rogen/dist",
				})
			).toContain("Rogen updated to 2.1.0 (from 2.0.0)");
		});

		it("should know an install that keeps each version in its own folder", async () => {
			const rokit = "/home/me/.rokit/tool-storage/ldgerrits/rogen";
			await check({ version: "2.0.0", installDir: `${rokit}/2.0.0` });

			expect(
				await check({ version: "2.1.0", installDir: `${rokit}/2.1.0` })
			).toContain("Rogen updated to 2.1.0 (from 2.0.0)");
		});

		it("should say nothing for a second install's first run", async () => {
			await check({
				version: "2.0.0",
				installDir: "/repo/game/node_modules/@ldgerrits/rogen/dist",
			});

			expect(
				await check({
					version: "2.1.0",
					installDir: "/usr/lib/node_modules/@ldgerrits/rogen/dist",
				})
			).toBeUndefined();
		});

		it("should keep the news for a later run when it was never shown", async () => {
			await check({ version: "2.0.0" });
			await publish(["2.2.0"]);

			const lost = await serviceOf({ version: "2.1.0" }).check();
			expect(lost?.text).toContain("Rogen updated to 2.1.0");

			const kept = await check({ version: "2.1.0" });
			expect(kept).toContain("Rogen updated to 2.1.0");
			expect(kept).toContain("Rogen 2.2.0 is out");
		});

		it("should keep it for a run that checks", async () => {
			await check({ version: "2.0.0" });

			expect(
				await check({ version: "2.1.0", quiet: true })
			).toBeUndefined();
			expect(await check({ version: "2.1.0" })).toContain(
				"Rogen updated to 2.1.0"
			);
		});
	});

	describe("the fix", () => {
		beforeEach(async () => {
			await publish(["2.0.3"]);
		});

		it("should name the Rokit file and the new pin", async () => {
			await fs.writeFile(
				"/repo/game/rokit.toml",
				'[tools]\nrogen = "ldgerrits/rogen@2.0.0"\n'
			);

			expect(await check()).toEqual(
				'Rogen 2.0.3 is out (you have 2.0.0). Update the pin in rokit.toml: rogen = "ldgerrits/rogen@2.0.3". Then run rokit install.'
			);
		});

		it("should find the file in a folder above, and the name the tool runs as", async () => {
			await fs.writeFile(
				"/repo/aftman.toml",
				'[tools]\nr = "LDGerrits/Rogen@2.0.0"\n'
			);

			expect(await check()).toContain(
				`Update the pin in ${toNative("../aftman.toml")}: r = "ldgerrits/rogen@2.0.3". Then run aftman install.`
			);
		});

		it("should write a Foreman pin as Foreman reads it", async () => {
			await fs.writeFile(
				"/repo/game/foreman.toml",
				'[tools]\nrogen = { github = "ldgerrits/rogen", version = "2.0.0" }\n'
			);

			expect(await check()).toContain(
				'foreman.toml: rogen = { github = "ldgerrits/rogen", version = "2.0.3" }. Then run foreman install.'
			);
		});

		it("should skip a file that pins other tools", async () => {
			await fs.writeFile(
				"/repo/game/rokit.toml",
				'[tools]\nrojo = "rojo-rbx/rojo@7.7.1"\n'
			);

			expect(await check()).toContain("See https://github.com/");
		});

		it("should name npm for an install into the project", async () => {
			await fs.writeFile("/repo/game/package.json", "{}");
			await fs.writeFile(
				"/repo/game/rokit.toml",
				'[tools]\nrogen = "ldgerrits/rogen@2.0.0"\n'
			);

			expect(
				await check({
					installDir: "/repo/game/node_modules/@ldgerrits/rogen/dist",
				})
			).toEqual(
				"Rogen 2.0.3 is out (you have 2.0.0). Update with: npm i @ldgerrits/rogen@2.0.3"
			);
		});

		it("should name a global npm install as one", async () => {
			expect(
				await check({
					installDir: "/usr/lib/node_modules/@ldgerrits/rogen/dist",
				})
			).toEqual(
				"Rogen 2.0.3 is out (you have 2.0.0). Update with: npm i -g @ldgerrits/rogen@2.0.3"
			);
		});

		it("should know node_modules by Windows separators too", async () => {
			expect(
				await check({
					installDir:
						"C:\\game\\node_modules\\@ldgerrits\\rogen\\dist",
				})
			).toContain("npm i -g @ldgerrits/rogen@2.0.3");
		});
	});
});
