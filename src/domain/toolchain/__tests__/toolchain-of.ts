import { FileSystemService } from "../../../platform/file-system/file-system-service.js";
import { instantiationOf } from "../../../platform/instantiation/__tests__/instantiation-of.js";
import { CoreToolchainService } from "../core-toolchain-service.js";

export function toolchainOf(fs: FileSystemService): CoreToolchainService {
	return instantiationOf([FileSystemService, fs]).createInstance(
		CoreToolchainService
	);
}
