import { createDecorator } from "../../platform/instantiation/instantiation.js";
import { Result } from "../../base/result.js";
import { ReloadableSelection } from "../config/config-service.js";
import { SyncbackOptions, SyncbackRun } from "./syncback.js";

export interface SyncbackService {
	readonly _serviceBrand: undefined;

	prepare(
		refs: readonly string[],
		input: string | undefined,
		cwd: string
	): Promise<
		Result<{ selection: ReloadableSelection; input: string }, Error>
	>;
	run(
		selection: ReloadableSelection,
		options: SyncbackOptions
	): Promise<SyncbackRun>;
}

export const SyncbackService =
	createDecorator<SyncbackService>("syncbackService");
