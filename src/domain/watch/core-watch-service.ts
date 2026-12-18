import { Result, ok } from "../../base/result.js";
import { DiagnosticsError } from "../../platform/diagnostics/diagnostics-error.js";
import { WriteSet } from "../write/write.js";
import { ReloadableSelection } from "../config/config-service.js";
import { CoreWatchSession } from "./core-watch-session.js";
import { WatchService, WatchSession } from "./watch-service.js";
import { InstantiationService } from "../../platform/instantiation/instantiation-service.js";

export class CoreWatchService implements WatchService {
	declare readonly _serviceBrand: undefined;

	constructor(
		@InstantiationService
		private readonly instantiationService: InstantiationService
	) {}

	watch(
		selection: ReloadableSelection
	): Result<WatchSession, DiagnosticsError> {
		if (selection.configs.length === 0) {
			const valid = selection.requireValid();
			if (valid.isErr()) return valid;
		}
		const { set } = WriteSet.partition(selection);

		return ok(
			this.instantiationService.createInstance(
				CoreWatchSession,
				selection,
				set
			)
		);
	}
}
