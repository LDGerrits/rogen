import path from "path";
import { EnvironmentService } from "../../platform/environment/environment-service.js";
import {
	DOCS_URL,
	PACKAGE_NAME,
	PRODUCT_NAME,
	ProductService,
	REPOSITORY,
} from "../../platform/product/product-service.js";
import { FileSystemService } from "../../platform/file-system/file-system-service.js";
import { InstantiationService } from "../../platform/instantiation/instantiation-service.js";
import { ToolchainService } from "../toolchain/toolchain-service.js";
import { ReleaseFeed } from "./release-feed.js";
import { UpdateCache } from "./update-cache.js";
import { UpdateNews, UpdateService } from "./update-service.js";
import { UpdateSwitch } from "./update-switch.js";
import { Version } from "./version.js";

export class CoreUpdateService implements UpdateService {
	declare readonly _serviceBrand: undefined;

	private readonly cache: UpdateCache;
	private readonly feed: ReleaseFeed;
	private readonly updateSwitch: UpdateSwitch;
	private refreshing: Promise<void> | undefined;

	constructor(
		private readonly installDir: string,
		now: () => number = Date.now,
		@InstantiationService instantiationService: InstantiationService,
		@ProductService private readonly productService: ProductService,
		@EnvironmentService
		private readonly environmentService: EnvironmentService,
		@ToolchainService private readonly toolchainService: ToolchainService,
		@FileSystemService private readonly fileReader: FileSystemService
	) {
		this.cache = instantiationService.createInstance(
			UpdateCache,
			path.join(
				environmentService.cacheDir,
				PRODUCT_NAME,
				"update-check.json"
			),
			now
		);
		this.feed = instantiationService.createInstance(ReleaseFeed);
		this.updateSwitch = instantiationService.createInstance(UpdateSwitch);
	}

	/**
	 * Settles when the background check that `check` may have started has
	 * written its result. `check` doesn't wait for it: a check that is due
	 * answers from the cache beside it.
	 */
	whenRefreshed(): Promise<void> {
		return this.refreshing ?? Promise.resolve();
	}

	async check(): Promise<UpdateNews | undefined> {
		if (!this.updateSwitch.isOn) return undefined;
		const [installed, published] = await Promise.all([
			this.productService.readVersion(),
			this.published(),
		]);
		const current = Version.parse(installed);
		if (!current) return undefined;
		const news = [
			await this.updated(current, published),
			await this.available(current, published),
		].filter((item) => item !== undefined);
		if (news.length === 0) return undefined;
		return {
			text: news.map(({ text }) => text).join("\n"),
			markShown: async () => {
				for (const { markShown } of news) await markShown();
			},
		};
	}

	private async updated(
		current: Version,
		published: readonly string[]
	): Promise<UpdateNews | undefined> {
		const install = installKey(this.installDir, current);
		const markShown = () => this.cache.markRan(install, current.toString());
		const held = await this.cache.lastRan(install);
		const from = held === undefined ? undefined : Version.parse(held);
		if (!from) {
			await markShown();
			return undefined;
		}
		if (from.compareTo(current) >= 0) return undefined;
		const breaking =
			current.major > from.major ? ", with breaking changes" : "";
		const skipped = published.some((text) => {
			const version = Version.parse(text);
			return (
				version !== undefined &&
				this.isVisibleTo(current, version) &&
				version.compareTo(from) > 0 &&
				version.compareTo(current) < 0
			);
		});
		const listed = published.includes(current.toString());
		const notes =
			skipped || !listed
				? `${DOCS_URL}/changelog`
				: `https://github.com/${REPOSITORY}/releases/tag/v${current}`;
		return {
			text: `Rogen updated to ${current} (from ${from})${breaking}. What's new: ${notes}`,
			markShown,
		};
	}

	private async available(
		current: Version,
		published: readonly string[]
	): Promise<UpdateNews | undefined> {
		const newest = this.newestVisibleTo(current, published);
		if (!newest || newest.compareTo(current) <= 0) return undefined;
		if (await this.cache.wasAnnounced(newest.toString())) return undefined;
		return {
			text: `Rogen ${newest} is out (you have ${current}). ${await this.fix(newest)}`,
			markShown: () => this.cache.markAnnounced(newest.toString()),
		};
	}

	private async published(): Promise<readonly string[]> {
		this.refreshing ??= this.refreshIfDue();
		return this.cache.versions();
	}

	private async refreshIfDue(): Promise<void> {
		try {
			if (await this.cache.isDue())
				await this.cache.recordCheck(await this.feed.fetch());
		} finally {
			this.refreshing = undefined;
		}
	}

	private newestVisibleTo(
		current: Version,
		published: readonly string[]
	): Version | undefined {
		let newest: Version | undefined;
		for (const text of published) {
			const version = Version.parse(text);
			if (!version || !this.isVisibleTo(current, version)) continue;
			if (!newest || version.compareTo(newest) > 0) newest = version;
		}
		return newest;
	}

	private isVisibleTo(current: Version, version: Version): boolean {
		return !version.isPrerelease || current.isPrerelease;
	}

	private async fix(version: Version): Promise<string> {
		const project = /^(.*?)[\\/]node_modules[\\/]/.exec(
			this.installDir
		)?.[1];
		if (project !== undefined) {
			const installedAsDependency = await this.fileReader.exists(
				path.join(project, "package.json")
			);
			return `Update with: npm i ${installedAsDependency ? "" : "-g "}${PACKAGE_NAME}@${version}`;
		}
		const repository = REPOSITORY.toLowerCase();
		for (const manifest of await this.toolchainService.readManifests(
			this.environmentService.cwd
		)) {
			const name = manifest.nameOf(repository);
			if (name)
				return `Update the pin in ${path.relative(this.environmentService.cwd, manifest.file)}: ${manifest.pinOf(name, repository, version.toString())}. Then run ${manifest.installCommand}.`;
		}
		return `See https://github.com/${REPOSITORY}/releases/tag/v${version}`;
	}
}

function installKey(installDir: string, version: Version): string {
	const text = version.toString();
	return installDir
		.split(/([\\/])/)
		.map((segment) =>
			segment === text ||
			segment === `v${text}` ||
			segment.endsWith(`@${text}`)
				? segment.slice(0, segment.length - text.length) + "*"
				: segment
		)
		.join("");
}
