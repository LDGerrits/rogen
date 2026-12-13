import { FileIcon, VsCodeWindow } from "../ide";
import { Explorer, type Row } from "./features";
import { PLACES } from "./copy";
import { Inline } from "./inline";
import { SectionHead } from "./section-head";

const DISK: Row[] = [
	["src/", 0],
	["common/", 1],
	["inventory/", 2, "shut"],
	["shop/", 2],
	["item-catalog.$", 3],
	["shop-service@server.$", 3],
	["lobby/", 1, "shut"],
	["match/", 1],
	["round/", 2, "shut"],
	["shop/", 2],
	["item-catalog.$", 3, "sel"],
	["lobby.rogen.json", 0],
	["match.rogen.json", 0],
];

function Config() {
	const k = (key: string) => <span className="fv-k">&quot;{key}&quot;</span>;
	const v = (value: string) => (
		<span className="fv-s">&quot;{value}&quot;</span>
	);
	const lines = [
		<>{"{"}</>,
		<>
			{"  "}
			{k("name")}: {v("match")},
		</>,
		<>
			{"  "}
			{k("sourcePaths")}: [{v("src/common")}, {v("src/match")}],
		</>,
		<>
			{"  "}
			{k("routes")}: {"{ … }"}
		</>,
		<>{"}"}</>,
	];
	return (
		<div className="pl-ed">
			<div className="ide-tabbar">
				<span className="ide-tab">
					<FileIcon name="match.rogen.json" />
					match.rogen.json
				</span>
			</div>
			<ol className="ide-code">
				{lines.map((line, i) => (
					<li key={i} className={i === 2 ? "hl" : undefined}>
						<i>{i + 1}</i>
						<span>{line}</span>
					</li>
				))}
			</ol>
		</div>
	);
}

export function Places() {
	return (
		<section className="sec places" aria-labelledby="places-h">
			<div className="wrap">
				<SectionHead
					id="places-h"
					label={PLACES.label}
					title={PLACES.title}
					muted={PLACES.muted}
				/>
				<div className="pl-in">
					<ol className="pl-points">
						{PLACES.points.map((point, i) => (
							<li key={i} className="rv">
								<h3>{point.title}</h3>
								<p>
									<Inline text={point.text} />
								</p>
							</li>
						))}
					</ol>
					<figure
						className="pl-fig ide rv"
						aria-label="VS Code shows src/common/shop/item-catalog and src/match/shop/item-catalog, with match.rogen.json listing src/common and then src/match."
					>
						{(["luau", "ts"] as const).map((lang) => (
							<div key={lang} data-only={lang}>
								<VsCodeWindow title="my-game">
									<div className="pl-body">
										<div className="pl-side">
											<div className="ide-pane">
												Explorer
											</div>
											<Explorer rows={DISK} lang={lang} />
										</div>
										<Config />
									</div>
								</VsCodeWindow>
							</div>
						))}
					</figure>
				</div>
			</div>
		</section>
	);
}
