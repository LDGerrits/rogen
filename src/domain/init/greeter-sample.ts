import path from "path";
import { Language, PlannedFile } from "../toolchain/toolchain.js";
import { templateFiles } from "./template-files.js";
import { fillTemplate } from "./fill-template.js";
import { FIRST_PLACE } from "./starter-places.js";

const ROUTE_ORDER: readonly string[] = ["shared", "server", "client"];

const PLACES_VARIANT = "-places";

const TEMPLATE_SOURCE = "src";

const FEATURE = "greeter";
const PLACE_FEATURE = "welcome";
const README = "README.md";

export class GreeterSample {
	private readonly variant: string;
	private readonly placesVariant: string;
	private readonly feature: string;
	private readonly placeFeature: string;

	constructor(
		language: Language,
		private readonly name: string
	) {
		this.variant = language.id;
		this.placesVariant = `${language.id}${PLACES_VARIANT}`;
		this.feature = language.featureName(FEATURE);
		this.placeFeature = language.featureName(PLACE_FEATURE);
	}

	featureFiles(sourcePath: string): PlannedFile[] {
		return this.mapped(
			this.variant,
			`${TEMPLATE_SOURCE}/${this.feature}`,
			path.posix.join(sourcePath, this.feature)
		);
	}

	place(sourcePath: string): PlannedFile[] {
		return this.mapped(
			this.placesVariant,
			`${TEMPLATE_SOURCE}/${FIRST_PLACE}/${this.placeFeature}`,
			path.posix.join(sourcePath, this.placeFeature)
		);
	}

	readme(sourcePath: string, serve: string, place?: string): PlannedFile {
		const content = templateFiles(
			place ? this.placesVariant : this.variant
		);
		return {
			fileName: README,
			content: fillTemplate(content.get(README) as string, {
				name: this.name,
				source: sourcePath,
				serve,
				...(place && { place }),
			}),
		};
	}

	private mapped(variant: string, from: string, to: string): PlannedFile[] {
		const rank = ([file]: [string, string]) =>
			ROUTE_ORDER.indexOf(
				file
					.slice(from.length + 1)
					.split("/")[0]
					.toLowerCase()
			);
		return [...templateFiles(variant)]
			.filter(([file]) => file.startsWith(`${from}/`))
			.sort((a, b) => rank(a) - rank(b))
			.map(([file, content]) => ({
				fileName: path.posix.join(to, file.slice(from.length + 1)),
				content: fillTemplate(content, { name: this.name }),
			}));
	}
}
