import { EnvironmentService } from "../../../platform/environment/environment-service.js";
import { FileSystemService } from "../../../platform/file-system/file-system-service.js";
import { instantiationOf } from "../../../platform/instantiation/__tests__/instantiation-of.js";
import { ConfigDiscovery } from "../config-discovery.js";
import { ConfigFormatter } from "../config-formatter.js";
import { ConfigFolderCheck } from "../config-service.js";
import { CoreConfigService } from "../core-config-service.js";
import { ConfigChecks } from "../config-checks.js";

export const configServiceOf = (
	fs: FileSystemService,
	environment: EnvironmentService
): CoreConfigService =>
	instantiationOf(
		[FileSystemService, fs],
		[EnvironmentService, environment]
	).createInstance(CoreConfigService, new ConfigChecks());

export const discoveryOf = (
	fs: FileSystemService,
	environment: EnvironmentService,
	checks: ReadonlySet<ConfigFolderCheck> = new Set()
): ConfigDiscovery =>
	instantiationOf(
		[FileSystemService, fs],
		[EnvironmentService, environment]
	).createInstance(ConfigDiscovery, checks);

export const formatterOf = (fs: FileSystemService): ConfigFormatter =>
	instantiationOf([FileSystemService, fs]).createInstance(ConfigFormatter);
