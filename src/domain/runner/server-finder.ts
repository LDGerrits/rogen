import path from "path";
import { AbstractDisposable } from "../../base/disposable.js";
import { Emitter, Event } from "../../base/event.js";
import { Result, err, ok } from "../../base/result.js";
import { firstLine, joinedWithAnd, nonEmptyLines } from "../../base/strings.js";
import {
	DiagnosticFix,
	errorDiagnostic,
} from "../../platform/diagnostics/diagnostic.js";
import { DiagnosticsError } from "../../platform/diagnostics/diagnostics-error.js";
import { ProcessService } from "../../platform/process/process-service.js";
import { ServerExecutable } from "./rojo-runner.js";
import { VersionCheck } from "./version-check.js";
import { RojoServer } from "./rojo-server.js";
import { ToolManifest } from "../toolchain/tool-manifest.js";
import { ToolLocator } from "../toolchain/tool-locator.js";
import { ToolchainService } from "../toolchain/toolchain-service.js";
import { DOCS_URL } from "../../platform/product/product-service.js";

/** A toolchain manager may download the tool before `--version` answers. */
const VERSION_TIMEOUT_MS = 60_000;

interface Candidate {
	readonly command: string;
	readonly manifest?: ToolManifest;
}

interface PinnedCandidate extends Candidate {
	readonly manifest: ToolManifest;
}

type RunFix = Extract<DiagnosticFix, { run: unknown }>;

const SET_UP = `To set Rojo up by hand, see ${DOCS_URL}/installation.`;

const ARGON_REPOSITORY = "argon-rbx/argon";

/** A toolchain manager prints its progress before the error that stopped it. */
function errorLine(stderr: string): string | undefined {
	const lines = nonEmptyLines(stderr);
	return (
		[...lines].reverse().find((line) => /\berror\b/i.test(line)) ?? lines[0]
	);
}

export class ServerFinder extends AbstractDisposable {
	private readonly _onDidStartCheck = this._register(
		new Emitter<VersionCheck>()
	);
	readonly onDidStartCheck: Event<VersionCheck> = this._onDidStartCheck.event;

	constructor(
		@ToolchainService private readonly toolchainService: ToolchainService,
		@ProcessService private readonly processService: ProcessService,
		@ToolLocator private readonly locator: ToolLocator
	) {
		super();
	}

	async find(
		directory: string,
		resource: string,
		signal?: AbortSignal
	): Promise<Result<ServerExecutable, DiagnosticsError>> {
		const manifests = await this.toolchainService.readManifests(directory);
		let pinned: PinnedCandidate | undefined;
		for (const manifest of manifests) {
			const command = manifest.nameOf(RojoServer.REPOSITORY);
			if (command) {
				pinned = { command, manifest };
				break;
			}
		}
		const candidate: Candidate = pinned ?? { command: RojoServer.COMMAND };

		const file = await this.locator.find(candidate.command);
		if (!file) {
			return err(
				new DiagnosticsError([
					pinned
						? this.notInstalled(pinned)
						: this.noServer(directory, manifests, resource),
				])
			);
		}

		const version = await this.versionOf(
			candidate,
			file,
			directory,
			manifests,
			resource,
			signal
		);
		if (version.isErr()) return version;
		return ok({ file, version: version.value });
	}

	private async versionOf(
		candidate: Candidate,
		file: string,
		directory: string,
		manifests: readonly ToolManifest[],
		resource: string,
		signal?: AbortSignal
	): Promise<Result<string, DiagnosticsError>> {
		const check = new VersionCheck(
			`${candidate.command} --version`,
			VERSION_TIMEOUT_MS / 1000
		);
		this._onDidStartCheck.fire(check);
		const output = await this.processService
			.exec(file, ["--version"], {
				cwd: directory,
				timeout: VERSION_TIMEOUT_MS,
				signal,
				onStderrLine: (line) => check.print(line),
			})
			.finally(() => check.end());
		const printed = output.isOk()
			? (errorLine(output.value.stderr) ?? firstLine(output.value.stdout))
			: firstLine(output.error.message);
		const exitedCleanly = output.isOk() && output.value.code === 0;
		if (exitedCleanly) {
			const version = /\d+\.\d+\.\d+(?:[-+][\w.-]+)?/.exec(
				output.value.stdout
			);
			if (version) return ok(version[0]);
		}

		const { command, manifest } = candidate;
		const pins = manifest ? [] : this.pinFixes(directory, manifests);
		const install = manifest && !exitedCleanly ? manifest : undefined;
		return err(
			new DiagnosticsError([
				errorDiagnostic(
					"rojo.unusable",
					{
						resource: manifest?.file ?? resource,
					},
					`'${command} --version' ${exitedCleanly ? "printed no version" : "failed"}${printed && !exitedCleanly ? `: ${printed}${/[.!?]$/.test(printed) ? "" : "."}` : "."}${pins.length > 0 ? ` If Rojo isn't pinned yet, run ${joinedWithAnd(pins.map(({ run }) => `'${run.command}'`))}.` : ""}${install ? ` If ${path.basename(install.file)} pins a version that isn't installed here yet, run '${install.installCommand}'.` : ""} ${SET_UP}`,
					pins.length > 0
						? pins
						: install
							? [
									{
										run: {
											command: install.installCommand,
											cwd: path.dirname(install.file),
										},
									},
								]
							: []
				),
			])
		);
	}

	private notInstalled({ command, manifest }: PinnedCandidate) {
		const { file } = manifest;
		return errorDiagnostic(
			"rojo.notInstalled",
			{ resource: file },
			`${path.basename(file)} pins Rojo as ${command}, but it isn't installed. Run '${manifest.installCommand}'.`,
			[
				{
					run: {
						command: manifest.installCommand,
						cwd: path.dirname(file),
					},
				},
			]
		);
	}

	private noServer(
		directory: string,
		manifests: readonly ToolManifest[],
		resource: string
	) {
		const pins = this.pinFixes(directory, manifests);
		const plugin = {
			run: { command: RojoServer.PLUGIN_COMMAND, cwd: directory },
		};
		const steps =
			pins.length > 0
				? `Run ${[...pins, plugin].map(({ run }) => `'${run.command}'`).join(", then ")}.`
				: `Pin ${RojoServer.REPOSITORY} in ${path.basename(manifests[0].file)}, install it, then run '${RojoServer.PLUGIN_COMMAND}'.`;
		const argon = manifests.some((manifest) =>
			manifest.nameOf(ARGON_REPOSITORY)
		)
			? " Argon is pinned, but rogen serve starts only Rojo. Run 'rogen write --watch' and 'argon serve'."
			: "";
		return errorDiagnostic(
			"rojo.notFound",
			{ resource: manifests[0]?.file ?? resource },
			`No Rojo found in a toolchain file or on the PATH. ${steps}${argon}`,
			[...pins, plugin]
		);
	}

	private pinFixes(
		directory: string,
		manifests: readonly ToolManifest[]
	): RunFix[] {
		const [nearest] = manifests;
		if (!nearest)
			return [
				{ run: { command: "rokit init", cwd: directory } },
				{
					run: {
						command: `rokit add ${RojoServer.REPOSITORY}`,
						cwd: directory,
					},
				},
			];
		const command = nearest.addCommand(RojoServer.REPOSITORY);
		return command === undefined
			? []
			: [{ run: { command, cwd: path.dirname(nearest.file) } }];
	}
}
