import { createDecorator } from "../../platform/instantiation/instantiation.js";

export interface UpdateNews {
	readonly text: string;
	markShown(): Promise<void>;
}

export interface UpdateService {
	readonly _serviceBrand: undefined;

	check(): Promise<UpdateNews | undefined>;
}

export const UpdateService = createDecorator<UpdateService>("updateService");
