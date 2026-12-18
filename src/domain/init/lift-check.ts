import path from "path";
import {
	Diagnostic,
	errorDiagnostic,
} from "../../platform/diagnostics/diagnostic.js";
import { ProcessService } from "../../platform/process/process-service.js";
import { WriteDraft } from "../write/write-service.js";
import { configFileName, projectStem } from "../config/config.js";
import { RojoRunner } from "../runner/rojo-runner.js";
import { InitPlan } from "./init-service.js";
import { LiftComparison } from "./lift-comparison.js";
import { FIX_OR_MOVE } from "./project-reader.js";
import { narrowedNodeOf } from "./tree-plan.js";

const SOURCEMAP_TIMEOUT_MS = 60_000;

const DIFFERENCES_SHOWN = 8;

const PARSE_FAILURE = "Error parsing Rojo project";

export type LiftVerdict =
	| { readonly kind: "same" }
	| { readonly kind: "unchecked"; readonly note: string }
	| { readonly kind: "differs" | "unreadable"; readonly error: Diagnostic };

export class LiftCheck {
	private readonly sourcemaps = new Map<
		string,
		Promise<string | LiftVerdict>
	>();

	constructor(
		@RojoRunner private readonly finder: RojoRunner,
		@ProcessService private readonly processService: ProcessService
	) {}

	async verdict(
		plan: InitPlan,
		file: string,
		draft: WriteDraft
	): Promise<LiftVerdict> {
		let sourcemap = this.sourcemaps.get(file);
		if (!sourcemap) {
			sourcemap = this.read(plan.directory, file);
			this.sourcemaps.set(file, sourcemap);
		}
		const read = await sourcemap;
		if (typeof read !== "string") return read;
		const comparison = LiftComparison.of(
			read,
			plan.directory,
			[
				...plan.moves,
				...(plan.processed
					? [
							{
								from: plan.processed.folder,
								to: plan.processed.sourcePath,
							},
						]
					: []),
			],
			plan.warnings.flatMap((warning) => {
				if (warning.resource !== file) return [];
				const node = narrowedNodeOf(warning);
				return node === undefined ? [] : [node];
			})
		);
		if (!comparison) return { kind: "same" };
		const config = configFileName(projectStem(path.basename(file)));
		const selection = await draft.configService.select(
			plan.configs.filter(
				(configured) => path.posix.basename(configured) === config
			)
		);
		if (selection.isErr()) return { kind: "same" };
		const landings = await draft.writeService.landings(
			selection.value,
			comparison.files
		);
		if (landings.isErr()) return { kind: "same" };
		const differences = comparison.differences(landings.value);
		if (differences.length === 0) return { kind: "same" };
		const more = differences.length - DIFFERENCES_SHOWN;
		return {
			kind: "differs",
			error: {
				...errorDiagnostic(
					"init.liftDiffers",
					{ resource: path.join(plan.directory, file) },
					`the config init would write builds a different place than ${file} (${differences.length} ${differences.length === 1 ? "instance differs" : "instances differ"}), so init writes nothing. Keep using ${file}, which Rogen runs as Rojo does, or report this project.`
				),
				details: [
					...differences.slice(0, DIFFERENCES_SHOWN),
					...(more > 0 ? [`and ${more} more`] : []),
				],
			},
		};
	}

	private async read(
		directory: string,
		file: string
	): Promise<string | LiftVerdict> {
		const rojo = await this.finder.find(directory, directory);
		if (rojo.isErr())
			return {
				kind: "unchecked",
				note: `Rojo isn't available here, so init couldn't check that the lifted config builds what Rojo builds from ${file}.`,
			};
		const ran = await this.processService.exec(
			rojo.value.file,
			["sourcemap", "--include-non-scripts", file],
			{ cwd: directory, timeout: SOURCEMAP_TIMEOUT_MS }
		);
		if (ran.isOk() && ran.value.code === 0) return ran.value.stdout;
		if (ran.isOk() && ran.value.stderr.includes(PARSE_FAILURE))
			return {
				kind: "unreadable",
				error: errorDiagnostic(
					"init.projectUnreadable",
					{ resource: path.join(directory, file) },
					`Rojo can't parse this file, so it can't be lifted. ${FIX_OR_MOVE}`
				),
			};
		return {
			kind: "unchecked",
			note: `Rojo couldn't read ${file}, so init couldn't check that the lifted config builds what Rojo builds from it.`,
		};
	}
}
