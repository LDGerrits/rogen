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
	name: "asset-id",
	aliases: ["asset_id"],
	type: "string",
	placeholder: "asset_id",
	description: "The place or model to upload to. Rojo needs it.",
} as const satisfies OptionDescriptor;

const ApiKeyOption = {
	name: "api-key",
	aliases: ["api_key"],
	type: "string",
	placeholder: "api_key",
	description:
		"An API key from create.roblox.com/dashboard/credentials, to upload with Open Cloud. A place needs universe:publish, or universe-places:write with --skip-publish, and a model asset:write. Before 7.8.0, Rojo uploads only a place this way, and needs --universe-id.",
} as const satisfies OptionDescriptor;

const UniverseIdOption = {
	name: "universe-id",
	aliases: ["universe_id"],
	type: "string",
	placeholder: "universe_id",
	description:
		"The universe of the place, for an upload with --api-key. Rojo needs it before 7.8.0, and ignores it from then on.",
} as const satisfies OptionDescriptor;

const CookieOption = {
	name: "cookie",
	type: "string",
	placeholder: "cookie",
	description:
		"The authentication cookie to upload with, instead of an API key. Without either, Rojo 7.8.0 uses the ROBLOSECURITY environment variable, or the cookie Roblox Studio stored on Windows and macOS; Rojo before 7.8.0 uses Studio's on Windows only.",
} as const satisfies OptionDescriptor;

const SkipPublishOption = {
	name: "skip-publish",
	aliases: ["skip_publish"],
	type: "boolean",
	description:
		"Upload a place without publishing it. Rojo's flag, from Rojo 7.8.0.",
} as const satisfies OptionDescriptor;

const UploadOptions = [
	JsonOption,
	AssetIdOption,
	ApiKeyOption,
	UniverseIdOption,
	CookieOption,
	SkipPublishOption,
] as const;

// Rojo before 7.8.0 reads these only with an underscore.
const UNDERSCORED: Readonly<Record<string, string>> = {
	"--asset-id": "--asset_id",
	"--api-key": "--api_key",
	"--universe-id": "--universe_id",
};

const underscored = (flag: string): string =>
	flag.replace(/^--[^=]+/, (name) => UNDERSCORED[name] ?? name);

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
						"rogen upload --asset-id 123456",
						"rogen upload lobby --asset-id 123456 --api-key $KEY",
						"rogen upload --asset-id 123456 --json",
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
				asset: line.options["asset-id"],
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
			if (line.options["asset-id"] === undefined)
				return err(
					new UsageError(
						"--asset-id names the place or model to upload to, and Rojo needs it."
					)
				);
			return ok(
				forwardedFlags(line.options, [
					AssetIdOption,
					ApiKeyOption,
					UniverseIdOption,
					CookieOption,
					SkipPublishOption,
				]).map(underscored)
			);
		}
	}
);
