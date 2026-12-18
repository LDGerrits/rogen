import { NativeEnvironmentService } from "../native-environment-service.js";

export const cleanProcess: NonNullable<
	ConstructorParameters<typeof NativeEnvironmentService>[2]
> = {
	env: {},
	isTerminal: false,
	userHome: "/mock/home",
	tmpDir: "/mock/tmp",
	pid: 4242,
	platform: "linux",
};
