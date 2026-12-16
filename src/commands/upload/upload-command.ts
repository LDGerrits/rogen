import { UsageError } from "../../base/errors.js";
import { Result, err, ok } from "../../base/result.js";
import { ProjectArgument } from "../../domain/config/config-service.js";
import {
	AbstractCommand,
	registerCommand,
} from "../../platform/commands/commands.js";
import {
	CommandLine,
	JsonOption,
	OptionDescriptor,
	forwardedFlags,
} from "../../platform/environment/args.js";
import { EnvironmentService } from "../../platform/environment/environment-service.js";
import { InstantiationService } from "../../platform/instantiation/instantiation-service.js";
import { ServicesAccessor } from "../../platform/instantiation/instantiation.js";
import { RojoTarget, rojoEntryShape } from "../write/rojo-entry.js";
import {
	RojoRunReport,
	rojoRunDocumentShape,
} from "../write/rojo-run-report.js";

const AssetIdOption = {
	name: "asset_id",
	type: "string",
	placeholder: "asset_id",
	description:
		"The place or model to upload to. Rojo needs it, and spells it with an underscore.",
} as const satisfies OptionDescriptor;

const ApiKeyOption = {
	name: "api_key",
	type: "string",
	placeholder: "api_key",
	description:
		"An API key from create.roblox.com/dashboard/credentials, to upload with Open Cloud. Before 7.8.0, Rojo uploads only a place this way, and needs --universe_id.",
} as const satisfies OptionDescriptor;

const UniverseIdOption = {
	name: "universe_id",
	type: "string",
	placeholder: "universe_id",
	description:
		"The universe of the place, for an upload with --api_key. Rojo needs it before 7.8.0, and ignores it from then on.",
} as const satisfies OptionDescriptor;

const CookieOption = {
	name: "cookie",
	type: "string",
	placeholder: "cookie",
	description:
		"The authentication cookie to upload with. Without it, on Windows, Rojo uses the cookie Roblox Studio stored; elsewhere it needs this option.",
} as const satisfies OptionDescriptor;

const UploadOptions = [
	JsonOption,
	AssetIdOption,
	ApiKeyOption,
	UniverseIdOption,
	CookieOption,
] as const;

registerCommand(
	class UploadCommand extends AbstractCommand<typeof UploadOptions> {
		constructor() {
			super({
				id: "upload",
				metadata: {
					summary:
						"Writes the project file, then uploads it with Rojo",
					description:
						"Writes the project file, then has Rojo build the project and upload it to Roblox, as 'rojo upload' does.",
					args: ProjectArgument,
					options: UploadOptions,
					output: {
						document: rojoRunDocumentShape(
							rojoEntryShape("upload")
						),
					},
					effects: ["writesFiles", "runsProcesses"],
					exitCodes: {
						"1": "the project has errors, or Rojo failed",
						"2": "the command line is wrong, or Rojo refused it",
						"128+N":
							"stopped by a signal: 130 for Ctrl+C, 143 for SIGTERM, 129 for SIGHUP",
					},
					examples: [
						"rogen upload --asset_id 123456",
						"rogen upload lobby --asset_id 123456 --api_key $KEY",
						"rogen upload --asset_id 123456 --json",
					],
				},
			});
		}

		async run(
			accessor: ServicesAccessor,
			line: CommandLine<typeof UploadOptions>
		): Promise<Result<void, Error>> {
			const cwd = accessor.get(EnvironmentService).cwd;
			const target: RojoTarget = {
				command: "upload",
				cwd,
				asset: line.options.asset_id,
			};
			return accessor
				.get(InstantiationService)
				.createInstance(RojoRunReport, target)
				.run(
					{
						refs: line.positionals,
						command: "upload",
						flags: this.rojoFlags(line),
						cwd,
					},
					Boolean(line.options.json)
				);
		}

		private rojoFlags(
			line: CommandLine<typeof UploadOptions>
		): Result<readonly string[], UsageError> {
			const { asset_id } = line.options;
			if (asset_id === undefined)
				return err(
					new UsageError(
						"--asset_id names the place or model to upload to, and Rojo needs it."
					)
				);
			return ok(
				forwardedFlags(line.options, [
					AssetIdOption,
					ApiKeyOption,
					UniverseIdOption,
					CookieOption,
				])
			);
		}
	}
);
