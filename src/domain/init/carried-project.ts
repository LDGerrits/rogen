import { commonFolderPosix } from "../../base/path.js";
import {
	commandWith,
	joinedWithAnd,
	joinedWithOr,
	quotedCommand,
	shellWord,
} from "../../base/strings.js";
import { DOCS_URL } from "../../platform/product/product-service.js";
import { WrittenTree } from "../rojo/project-text.js";
import {
	DEFAULT_SOURCE_PATH,
	DEFAULT_CONFIG_FILE,
	DEFAULT_PROJECT_FILE,
	configFileName,
	projectStem,
} from "../config/config.js";
import { projectFileName } from "../rojo/rojo-project.js";
import { RojoServer } from "../runner/rojo-server.js";
import { DerivedRoutes } from "./derived-routes.js";
import { InitPlanBuilder } from "./init-plan-builder.js";
import { InitKind } from "./init-service.js";
import { PROCESSED_OUTPUT } from "./output-configs.js";
import {
	CodePlan,
	ProjectCode,
	ProjectWrites,
	SetupProject,
} from "./project-code.js";
import { ProjectTree } from "./tree-plan.js";

export type CarriedTree = Exclude<ProjectTree, { kind: "new" }>;

export interface ProcessedOutput {
	readonly folder: string;
	readonly config: string;
}

export interface LiftedPlace {
	readonly place: string;
	readonly lifted: readonly string[];
}

export interface CarriedCode {
	readonly capturedKeys: readonly string[];
	readonly processed?: ProcessedOutput;
	readonly unmounted: readonly string[];
	readonly bare: readonly string[];
	readonly comments?: number;
}

const BUILD_COMMANDS: Readonly<
	Record<Exclude<InitKind, "place">, (name: string) => string>
> = {
	model: (name) => `rogen build -o "${name}.rbxmx"`,
	plugin: (name) => `rogen build -p "${name}.rbxm"`,
};

export class CarriedProject implements SetupProject {
	constructor(
		readonly kind: InitKind,
		readonly tree: CarriedTree,
		readonly code: ProjectCode,
		readonly writes: ProjectWrites,
		private readonly carried: CarriedCode,
		private readonly among?: LiftedPlace
	) {}

	get configFile(): string {
		return this.among
			? configFileName(this.among.place)
			: DEFAULT_CONFIG_FILE;
	}

	get projectFile(): string {
		return this.among
			? projectFileName(this.among.place)
			: DEFAULT_PROJECT_FILE;
	}

	get outputPrefix(): string {
		return this.among ? `${this.among.place}.` : "";
	}

	get takesRoutes(): boolean {
		return this.tree.kind !== "template" && this.tree.project.takesRoutes;
	}

	get mountedFolders(): readonly string[] {
		return this.tree.project.mountedFolders();
	}

	get capturedKeys(): readonly string[] {
		return this.carried.capturedKeys;
	}

	get liftedComments(): number {
		return this.carried.comments ?? 0;
	}

	get unmounted(): readonly string[] {
		return this.carried.unmounted;
	}

	get bare(): readonly string[] {
		return this.carried.bare;
	}

	get written(): WrittenTree | undefined {
		return this.tree.kind === "lift"
			? this.tree.project.written
			: undefined;
	}

	get processedPath(): string | undefined {
		const { processed } = this.carried;
		return processed?.folder;
	}

	derivedRoutes(dirs: readonly string[]): DerivedRoutes | undefined {
		return this.tree.kind === "template"
			? undefined
			: DerivedRoutes.of(this.tree.project, dirs);
	}

	summarise(builder: InitPlanBuilder): void {
		const { kind, tree, among } = this;
		if (among && among.lifted[0] !== this.projectFile) return;
		const project = [
			this.code.language.copy.label,
			among && among.lifted.length > 1
				? "multi-place"
				: kind === "place"
					? "single place"
					: `a ${kind}`,
			...(among
				? [`from ${joinedWithAnd(among.lifted)}`]
				: tree.kind === "lift"
					? [`from ${tree.from}`]
					: tree.kind === "inferred"
						? [
								tree.layout === "rojoTemplate"
									? `from Rojo's place template in ${DEFAULT_SOURCE_PATH}`
									: "from folders named after services",
							]
						: []),
		];
		builder.addSummary({ area: "Project", text: project.join(", ") });
	}

	plan(builder: InitPlanBuilder, code: CodePlan): void {
		const { tree } = this;
		const { processed } = this.carried;
		const { sourcePaths } = this.code;
		if (tree.kind === "lift") {
			builder.addLiftedFrom(tree.from);
			builder.setAction("lift");
		}
		for (const note of code.notes) builder.addNote(note);
		if (tree.kind === "lift" && this.processedPath)
			builder.setProcessed({
				folder: this.processedPath,
				sourcePath: commonFolderPosix(sourcePaths),
			});
		if (tree.kind === "lift" && processed)
			builder.addNote(
				CarriedProject.processedNote(sourcePaths, processed)
			);
		if (code.othersNote) builder.addNote(code.othersNote);
		if (code.compilerNote) builder.addNote(code.compilerNote);
		this.planNextSteps(builder, code);
	}

	private planNextSteps(builder: InitPlanBuilder, code: CodePlan): void {
		const { tree, writes } = this;
		if (tree.kind === "template") {
			builder.addRun(BUILD_COMMANDS[tree.template](code.folderName));
			return;
		}
		const { among } = this;
		const others = among?.lifted.slice(1).map(projectStem) ?? [];
		const first = !among || among.lifted[0] === this.projectFile;
		if (first && others.length > 0)
			builder.addEdit(
				`Serve another place from a second terminal, with its own --port: ${joinedWithOr(others.map((place, index) => quotedCommand(`${builder.serve(commandWith("rogen serve", place))} --port ${RojoServer.DEFAULT_PORT + 1 + index}`)))}.`
			);
		builder.addEdit(...code.edits);
		if (writes.projectFilesHint) builder.addEdit(writes.projectFilesHint);
		const tracked = code.trackedProjectFiles;
		if (first && tracked.length > 0)
			builder.addEdit(
				`Rogen writes ${joinedWithAnd(tracked)} now, so git can stop tracking ${tracked.length === 1 ? "it" : "them"}: git rm --cached ${tracked.map(shellWord).join(" ")}`
			);
		if (tree.kind === "lift" && this.processedPath)
			builder.addEdit(
				`${tree.from} built ${this.processedPath} before, and now builds ${joinedWithAnd(this.code.sourcePaths)}, which Darklua hasn't processed. Build releases with 'rogen build ${PROCESSED_OUTPUT}'.`
			);
		builder.addEdit(code.configEdit);
		if (this.takesRoutes)
			builder.addEdit(
				`How folders decide where code goes: ${DOCS_URL}/routing`
			);
		if (tree.kind === "lift" && !this.takesRoutes) {
			builder.addRun(
				BUILD_COMMANDS[this.kind === "plugin" ? "plugin" : "model"](
					tree.project.name ?? code.folderName
				)
			);
			return;
		}
		if (!first) return;
		const { compiler } = this.code.language;
		builder.addRun(...(compiler ? [compiler.compileCommand] : []));
		builder.addServe(
			this.processedPath
				? `rogen serve ${PROCESSED_OUTPUT}`
				: among
					? commandWith("rogen serve", among.place)
					: "rogen serve"
		);
	}

	private static processedNote(
		sourcePaths: readonly string[],
		{ folder, config }: ProcessedOutput
	): string {
		return `Took ${folder} as Darklua's output, since ${config} is here. ${DEFAULT_CONFIG_FILE} reads ${joinedWithAnd(sourcePaths)}, and ${configFileName(PROCESSED_OUTPUT)} reads ${folder}.`;
	}
}
