import { StudioExplorer } from "./hero-stage";

export function HeroStudio() {
	return (
		<div className="hs-win hs-studio">
			<div className="st-title">
				<span className="hs-dots idle">
					<i></i>
					<i></i>
					<i></i>
				</span>
				<span>Place1 - Roblox Studio</span>
			</div>
			<div className="st-top">
				<span className="st-test">
					Test
					<svg viewBox="0 0 10 10" width="10" height="10">
						<path
							d="M2 3.5l3 3 3-3"
							fill="none"
							stroke="#bcbec8"
							strokeWidth="1.3"
						/>
					</svg>
				</span>
				<span className="st-play">
					<svg viewBox="0 0 14 14" width="14" height="14">
						<path d="M3 1.5 12.5 7 3 12.5z" fill="#335fff" />
					</svg>
				</span>
				<span className="st-pause">
					<svg viewBox="0 0 14 14" width="14" height="14">
						<rect
							x="3"
							y="2"
							width="2.6"
							height="10"
							fill="#8f9094"
						/>
						<rect
							x="8.4"
							y="2"
							width="2.6"
							height="10"
							fill="#8f9094"
						/>
					</svg>
					<svg
						className="st-dd"
						viewBox="0 0 8 8"
						width="8"
						height="8"
					>
						<path d="M1 2.5h6L4 6z" fill="#8f9094" />
					</svg>
				</span>
				<span className="st-stop">
					<svg viewBox="0 0 14 14" width="14" height="14">
						<rect
							x="1.5"
							y="1.5"
							width="11"
							height="11"
							fill="#7d2221"
						/>
					</svg>
				</span>
				<span className="st-scr">
					<svg viewBox="0 0 16 16" width="16" height="16">
						<rect
							x="1.5"
							y="2"
							width="13"
							height="9"
							rx=".8"
							fill="#28304c"
							stroke="#3a4570"
							strokeWidth="1"
						/>
						<path
							d="M4 5h8M4 7.5h6"
							stroke="#4f5f99"
							strokeWidth="1.2"
						/>
						<path
							d="M6 13.5h4M8 11v2.5"
							stroke="#3a4570"
							strokeWidth="1.2"
						/>
					</svg>
				</span>
				<div className="st-tabs">
					<span className="on">Home</span>
					<span>Avatar</span>
					<span>UI</span>
					<span>Script</span>
					<span>Model</span>
					<span>Plugins</span>
				</div>
				<span className="st-right">
					<span className="st-collab">
						<svg
							viewBox="0 0 16 16"
							width="15"
							height="15"
							fill="none"
							stroke="#bcbec8"
							strokeWidth="1.1"
						>
							<circle cx="6.5" cy="4" r="2.2" />
							<path d="M2.5 14v-2.5c0-1.8 1.6-3.2 3.5-3.2M10.5 10.5v5M8 13h5" />
						</svg>
						Collaborate
					</span>
					<svg viewBox="0 0 16 16" width="16" height="16">
						<g fill="#f7f7f8">
							<circle cx="12" cy="3.5" r="2" />
							<circle cx="4" cy="8" r="2" />
							<circle cx="12" cy="12.5" r="2" />
						</g>
						<path
							d="M12 3.5 4 8l8 4.5"
							fill="none"
							stroke="#f7f7f8"
							strokeWidth="1.4"
						/>
					</svg>
					<i className="st-vsep"></i>
					<svg
						viewBox="0 0 18 18"
						width="18"
						height="18"
						fill="none"
						stroke="#bcbec8"
						strokeWidth="1.2"
					>
						<ellipse
							cx="9"
							cy="9"
							rx="8"
							ry="3.2"
							transform="rotate(45 9 9)"
						/>
						<ellipse
							cx="9"
							cy="9"
							rx="8"
							ry="3.2"
							transform="rotate(-45 9 9)"
						/>
					</svg>
					<i className="st-vsep"></i>
					<svg viewBox="0 0 16 16" width="16" height="16">
						<path
							d="M8 1.5c-2.6 0-4.3 2-4.3 4.6v3.2L2.3 11.6v.9h11.4v-.9l-1.4-2.3V6.1c0-2.6-1.7-4.6-4.3-4.6z"
							fill="#f7f7f8"
						/>
						<path
							d="M6.4 13.5a1.6 1.6 0 0 0 3.2 0z"
							fill="#f7f7f8"
						/>
					</svg>
					<span className="st-av">
						<svg viewBox="0 0 26 26" width="26" height="26">
							<circle cx="13" cy="13" r="13" fill="#4a4c54" />
							<circle cx="13" cy="10.5" r="4.4" fill="#9a9ca4" />
							<path
								d="M4.6 22.2c1.6-3.6 4.8-5.4 8.4-5.4s6.8 1.8 8.4 5.4A12.9 12.9 0 0 1 13 26a12.9 12.9 0 0 1-8.4-3.8z"
								fill="#9a9ca4"
							/>
						</svg>
					</span>
				</span>
			</div>
			<div className="st-tools">
				<div className="st-tl on" style={{ left: 7 }}>
					<span className="st-tl-ic">
						<svg viewBox="0 0 24 24" width="24" height="24">
							<path
								d="M5 3.5 20 10.2l-6.6 1.9-3 6.6z"
								fill="#7986a5"
								stroke="#f7f7f8"
								strokeWidth="1.6"
								strokeLinejoin="round"
							/>
						</svg>
					</span>
					<span className="st-tl-lb">Select</span>
				</div>
				<div className="st-tl" style={{ left: 59 }}>
					<span className="st-tl-ic">
						<svg viewBox="0 0 24 24" width="24" height="24">
							<circle cx="12" cy="12" r="3.2" fill="#7986a5" />
							<g
								fill="none"
								stroke="#f7f7f8"
								strokeWidth="1.6"
								strokeLinecap="round"
								strokeLinejoin="round"
							>
								<path d="M12 2.5v6.3M12 15.2v6.3M2.5 12h6.3M15.2 12h6.3" />
								<path d="M9.6 4.9 12 2.5l2.4 2.4M9.6 19.1 12 21.5l2.4-2.4M4.9 9.6 2.5 12l2.4 2.4M19.1 9.6 21.5 12l-2.4 2.4" />
							</g>
							<circle cx="12" cy="12" r="1" fill="#f7f7f8" />
						</svg>
					</span>
					<span className="st-tl-lb">Move</span>
				</div>
				<div className="st-tl" style={{ left: 111 }}>
					<span className="st-tl-ic">
						<svg viewBox="0 0 24 24" width="24" height="24">
							<rect
								x="3.5"
								y="11.5"
								width="9"
								height="9"
								fill="#7986a5"
							/>
							<g
								fill="none"
								stroke="#f7f7f8"
								strokeWidth="1.6"
								strokeLinejoin="round"
								strokeLinecap="round"
							>
								<path d="M3.5 20.5V3.5h8M20.5 12.5v8h-17" />
								<path d="M14 3.5h6.5V10M20.5 3.5 13 11" />
							</g>
						</svg>
					</span>
					<span className="st-tl-lb">Scale</span>
				</div>
				<div className="st-tl" style={{ left: 163 }}>
					<span className="st-tl-ic">
						<svg viewBox="0 0 24 24" width="24" height="24">
							<circle
								cx="11.5"
								cy="12.5"
								r="5.6"
								fill="#7986a5"
							/>
							<circle
								cx="11.5"
								cy="12.5"
								r="1.4"
								fill="#f7f7f8"
							/>
							<path
								d="M19.5 11.5a8 8 0 1 1-3.3-6.3"
								fill="none"
								stroke="#f7f7f8"
								strokeWidth="1.6"
								strokeLinecap="round"
							/>
							<path
								d="M19.5 14.2a8 8 0 0 1-2.3 3.9"
								fill="none"
								stroke="#f7f7f8"
								strokeWidth="1.6"
								strokeDasharray="1.6 1.8"
							/>
							<path
								d="M14.6 2.6l2.4 2.4-2.4 2.4"
								fill="none"
								stroke="#f7f7f8"
								strokeWidth="1.6"
								strokeLinecap="round"
								strokeLinejoin="round"
							/>
						</svg>
					</span>
					<span className="st-tl-lb">Rotate</span>
				</div>
				<div className="st-tl" style={{ left: 217 }}>
					<span className="st-tl-ic">
						<svg viewBox="0 0 24 24" width="24" height="24">
							<path
								d="M6.5 4.5h11l3 15h-17z"
								fill="#7986a5"
								stroke="#f7f7f8"
								strokeWidth="1.6"
								strokeLinejoin="round"
							/>
							<g
								fill="#191a1f"
								stroke="#f7f7f8"
								strokeWidth="1.5"
							>
								<rect x="4.5" y="2.5" width="4" height="4" />
								<rect x="15.5" y="2.5" width="4" height="4" />
								<rect x="1.5" y="17.5" width="4" height="4" />
								<rect x="18.5" y="17.5" width="4" height="4" />
							</g>
						</svg>
					</span>
					<span className="st-tl-lb">Transform</span>
				</div>
				<i className="st-rsep" style={{ left: 277 }}></i>
				<div className="st-tl" style={{ left: 285 }}>
					<span className="st-tl-ic">
						<svg viewBox="0 0 24 24" width="24" height="24">
							<g
								fill="none"
								stroke="#f7f7f8"
								strokeWidth="1.8"
								strokeLinecap="square"
							>
								<path d="M2.5 6.5v-4h4M17.5 2.5h4v4M21.5 17.5v4h-4M6.5 21.5h-4v-4" />
							</g>
							<path
								d="M12 6 17.5 9v6.2L12 18.3 6.5 15.2V9z"
								fill="#c9cad0"
							/>
							<path
								d="M12 6 17.5 9 12 12 6.5 9z"
								fill="#f7f7f8"
							/>
							<path d="M12 12v6.3L6.5 15.2V9z" fill="#a9abb3" />
							<path
								d="M12 6 17.5 9v6.2L12 18.3 6.5 15.2V9zM6.5 9 12 12l5.5-3M12 12v6.3"
								fill="none"
								stroke="#55575f"
								strokeWidth=".8"
							/>
						</svg>
						<svg
							className="st-dd"
							viewBox="0 0 8 8"
							width="8"
							height="8"
						>
							<path d="M1 2.5h6L4 6z" fill="#8f9094" />
						</svg>
					</span>
					<span className="st-tl-lb">Geometric</span>
				</div>
				<div className="st-snap" style={{ left: 348 }}>
					<div className="st-snap-row">
						<span className="st-cb">
							<svg viewBox="0 0 12 12" width="12" height="12">
								<path
									d="M2.5 6.2 5 8.6l4.6-5"
									fill="none"
									stroke="#191a1f"
									strokeWidth="1.6"
								/>
							</svg>
						</span>
						<span className="st-sf">
							<svg viewBox="0 0 14 14" width="14" height="14">
								<g
									fill="none"
									stroke="#8f9094"
									strokeWidth="1.1"
								>
									<path d="M7 1v12M1 7h12M5.5 2.5 7 1l1.5 1.5M5.5 11.5 7 13l1.5-1.5M2.5 5.5 1 7l1.5 1.5M11.5 5.5 13 7l-1.5 1.5" />
								</g>
							</svg>
							<b>0.5 s...</b>
							<span className="st-spin"></span>
						</span>
					</div>
					<div className="st-snap-row">
						<span className="st-cb">
							<svg viewBox="0 0 12 12" width="12" height="12">
								<path
									d="M2.5 6.2 5 8.6l4.6-5"
									fill="none"
									stroke="#191a1f"
									strokeWidth="1.6"
								/>
							</svg>
						</span>
						<span className="st-sf">
							<svg viewBox="0 0 14 14" width="14" height="14">
								<path
									d="M12 7a5 5 0 1 1-1.5-3.6"
									fill="none"
									stroke="#8f9094"
									strokeWidth="1.1"
									strokeDasharray="2 1.4"
								/>
								<circle cx="7" cy="7" r="1" fill="#8f9094" />
							</svg>
							<b>90°</b>
							<span className="st-spin"></span>
						</span>
					</div>
				</div>
				<i className="st-rsep" style={{ left: 460 }}></i>
				<div className="st-tl" style={{ left: 465 }}>
					<span className="st-tl-ic">
						<svg viewBox="0 0 24 24" width="24" height="24">
							<path
								d="M12 2.8 20 7.2 12 11.6 4 7.2z"
								fill="#8352c7"
							/>
							<path
								d="M12 2.8 20 7.2v9.6L12 21.2 4 16.8V7.2zM4 7.2l8 4.4 8-4.4M12 11.6v9.6"
								fill="none"
								stroke="#f7f7f8"
								strokeWidth="1.6"
								strokeLinejoin="round"
							/>
						</svg>
						<svg
							className="st-dd"
							viewBox="0 0 8 8"
							width="8"
							height="8"
						>
							<path d="M1 2.5h6L4 6z" fill="#8f9094" />
						</svg>
					</span>
					<span className="st-tl-lb">Part</span>
				</div>
				<div className="st-tl" style={{ left: 517 }}>
					<span className="st-tl-ic">
						<svg viewBox="0 0 24 24" width="24" height="24">
							<path
								d="M3.5 20.5V11c1.5-2.5 3.3-4.2 5-3.4 1.4.7 1.8 3 3.4 2.8 1.6-.2 2.2-6.9 4.6-6.9 2.1 0 3.4 4.2 4 6.6v10.4z"
								fill="#1f9c85"
							/>
							<path
								d="M3.5 20.5V13.6c1.6-1.4 3.3-2 5-1.2 1.9.9 3.3 1.6 5.4.2 2.3-1.5 4.6-1.4 6.6-.6v8.5z"
								fill="#191a1f"
							/>
							<path
								d="M3.5 20.5V11c1.5-2.5 3.3-4.2 5-3.4 1.4.7 1.8 3 3.4 2.8 1.6-.2 2.2-6.9 4.6-6.9 2.1 0 3.4 4.2 4 6.6v10.4z"
								fill="none"
								stroke="#babbbe"
								strokeWidth="1.6"
								strokeLinejoin="round"
							/>
							<path
								d="M3.5 20.5h17"
								stroke="#f7f7f8"
								strokeWidth="1.6"
							/>
						</svg>
					</span>
					<span className="st-tl-lb">Terrain</span>
				</div>
				<div className="st-tl" style={{ left: 570 }}>
					<span className="st-tl-ic">
						<svg viewBox="0 0 24 24" width="24" height="24">
							<g
								stroke="#dc7200"
								strokeWidth="3.4"
								strokeLinecap="round"
								fill="none"
							>
								<path d="M5 5.5 13.5 8M19 6.5 14 16.5M7.5 9.5l3.5 9" />
							</g>
							<g fill="#dc7200">
								<circle cx="5" cy="5.5" r="3.2" />
								<circle cx="19.2" cy="6.3" r="3" />
								<circle cx="11" cy="18.8" r="3" />
							</g>
							<g fill="#191a1f">
								<circle cx="5" cy="5.5" r="1.2" />
								<circle cx="19.2" cy="6.3" r="1.1" />
								<circle cx="11" cy="18.8" r="1.1" />
							</g>
						</svg>
					</span>
					<span className="st-tl-lb">Character</span>
				</div>
				<div className="st-tl" style={{ left: 622 }}>
					<span className="st-tl-ic">
						<svg viewBox="0 0 24 24" width="24" height="24">
							<rect
								x="2.5"
								y="4"
								width="19"
								height="16"
								rx="1.5"
								fill="#f7f7f8"
							/>
							<rect
								x="2.5"
								y="4"
								width="19"
								height="16"
								rx="1.5"
								fill="none"
								stroke="#f7f7f8"
								strokeWidth="1.4"
							/>
							<rect
								x="2.5"
								y="4"
								width="19"
								height="4"
								fill="#3a3b41"
							/>
							<g fill="#f7f7f8">
								<circle cx="5" cy="6" r=".9" />
								<circle cx="7.6" cy="6" r=".9" />
								<circle cx="10.2" cy="6" r=".9" />
							</g>
							<rect
								x="4"
								y="9.5"
								width="16"
								height="9"
								fill="#e95090"
							/>
							<rect
								x="5.3"
								y="11"
								width="5"
								height="6"
								fill="#f7f7f8"
							/>
							<path
								d="M12 12h6.5M12 15.5h6.5"
								stroke="#f7f7f8"
								strokeWidth="1.5"
							/>
						</svg>
						<svg
							className="st-dd"
							viewBox="0 0 8 8"
							width="8"
							height="8"
						>
							<path d="M1 2.5h6L4 6z" fill="#8f9094" />
						</svg>
					</span>
					<span className="st-tl-lb">GUI</span>
				</div>
				<div className="st-tl" style={{ left: 675 }}>
					<span className="st-tl-ic">
						<svg viewBox="0 0 24 24" width="24" height="24">
							<path
								d="M5 3h11.5l2.5 2.5V21H5z"
								fill="#729406"
								stroke="#f7f7f8"
								strokeWidth="1.4"
								strokeLinejoin="round"
							/>
							<path
								d="M16.5 3v3h2.5"
								fill="none"
								stroke="#f7f7f8"
								strokeWidth="1.4"
							/>
							<path
								d="M8 9h7M8 12h8M8 15h5"
								stroke="#f7f7f8"
								strokeWidth="1.5"
							/>
						</svg>
						<svg
							className="st-dd"
							viewBox="0 0 8 8"
							width="8"
							height="8"
						>
							<path d="M1 2.5h6L4 6z" fill="#8f9094" />
						</svg>
					</span>
					<span className="st-tl-lb">Script</span>
				</div>
				<div className="st-tl" style={{ left: 727 }}>
					<span className="st-tl-ic">
						<svg viewBox="0 0 24 24" width="24" height="24">
							<path
								d="M11 2.8 18.5 7 11 11.2 3.5 7z"
								fill="#7986a5"
							/>
							<path
								d="M18.5 12V7L11 2.8 3.5 7v9.6L11 21M3.5 7 11 11.2 18.5 7M11 11.2V15"
								fill="none"
								stroke="#f7f7f8"
								strokeWidth="1.6"
								strokeLinejoin="round"
							/>
							<path
								d="M21.5 18.5h-7.5M17 15.5l-3 3 3 3"
								fill="none"
								stroke="#f7f7f8"
								strokeWidth="1.6"
								strokeLinecap="round"
								strokeLinejoin="round"
							/>
							<path
								d="M11 13.5v2M11 17.5v1.5"
								stroke="#f7f7f8"
								strokeWidth="1.4"
							/>
						</svg>
					</span>
					<span className="st-tl-lb">Import</span>
				</div>
				<i className="st-rsep" style={{ left: 785 }}></i>
				<div className="st-tl" style={{ left: 792 }}>
					<span className="st-tl-ic">
						<svg viewBox="0 0 24 24" width="24" height="24">
							<circle
								cx="12"
								cy="12"
								r="9"
								fill="#2a2c33"
								stroke="#f7f7f8"
								strokeWidth="1.6"
							/>
							<path
								d="M8 5.2c4.8.6 9 4.2 10.6 9.4"
								fill="none"
								stroke="#7986a5"
								strokeWidth="2.4"
								strokeLinecap="round"
							/>
							<path
								d="M5 13.5c2.2 1.4 6 2.4 9 2.2"
								fill="none"
								stroke="#f7f7f8"
								strokeWidth="1.4"
								strokeDasharray="1.4 2"
							/>
							<circle
								cx="12"
								cy="12"
								r="9"
								fill="none"
								stroke="#f7f7f8"
								strokeWidth="1.6"
							/>
						</svg>
						<svg
							className="st-dd"
							viewBox="0 0 8 8"
							width="8"
							height="8"
						>
							<path d="M1 2.5h6L4 6z" fill="#8f9094" />
						</svg>
					</span>
					<span className="st-tl-lb">Material</span>
				</div>
				<div className="st-tl" style={{ left: 844 }}>
					<span className="st-tl-ic">
						<svg viewBox="0 0 24 24" width="24" height="24">
							<path
								d="M12 3c5.2 0 9.5 3.6 9.5 8 0 2.6-1.8 3.7-3.7 3.2-1.8-.5-3.3.6-2.6 2.5.7 1.8-.4 4.3-3.6 4.3C6.3 21 2.5 17 2.5 12S6.7 3 12 3z"
								fill="none"
								stroke="#f7f7f8"
								strokeWidth="1.6"
							/>
							<g fill="#f7f7f8">
								<circle cx="7.6" cy="11" r="1.5" />
								<circle cx="10.4" cy="7.2" r="1.5" />
								<circle cx="15" cy="7.4" r="1.5" />
								<circle cx="7.8" cy="15.4" r="1.5" />
							</g>
						</svg>
						<svg
							className="st-dd"
							viewBox="0 0 8 8"
							width="8"
							height="8"
						>
							<path d="M1 2.5h6L4 6z" fill="#8f9094" />
						</svg>
					</span>
					<span className="st-tl-lb">Color</span>
				</div>
				<div className="st-tl off" style={{ left: 896 }}>
					<span className="st-tl-ic">
						<svg viewBox="0 0 24 24" width="24" height="24">
							<g opacity=".55">
								<path
									d="M3 7.5V3h4.5M16.5 3H21v4.5M21 16.5V21h-4.5M7.5 21H3v-4.5"
									fill="none"
									stroke="#8a8b90"
									strokeWidth="2"
								/>
								<path d="M8 7h6v3H8z" fill="#4a5068" />
								<rect
									x="7"
									y="7"
									width="8"
									height="8"
									rx="1"
									fill="#5d6680"
								/>
								<rect
									x="9.5"
									y="9.5"
									width="7.5"
									height="7.5"
									rx="1"
									fill="#8a8b90"
								/>
							</g>
						</svg>
						<svg
							className="st-dd"
							viewBox="0 0 8 8"
							width="8"
							height="8"
						>
							<path d="M1 2.5h6L4 6z" fill="#8f9094" />
						</svg>
					</span>
					<span className="st-tl-lb">Group</span>
				</div>
				<div className="st-tl" style={{ left: 948 }}>
					<span className="st-tl-ic">
						<svg viewBox="0 0 24 24" width="24" height="24">
							<path
								d="M7.5 10V7.5a4.5 4.5 0 0 1 9 0V10"
								fill="none"
								stroke="#f7f7f8"
								strokeWidth="1.8"
							/>
							<rect
								x="4"
								y="10"
								width="16"
								height="11"
								rx="2.2"
								fill="#f7f7f8"
							/>
							<path
								d="M4 15.5h16v3.3a2.2 2.2 0 0 1-2.2 2.2H6.2A2.2 2.2 0 0 1 4 18.8z"
								fill="#7986a5"
							/>
							<rect
								x="11.2"
								y="13.6"
								width="1.6"
								height="3.4"
								rx=".8"
								fill="#3a3b41"
							/>
						</svg>
						<svg
							className="st-dd"
							viewBox="0 0 8 8"
							width="8"
							height="8"
						>
							<path d="M1 2.5h6L4 6z" fill="#8f9094" />
						</svg>
					</span>
					<span className="st-tl-lb">Lock</span>
				</div>
				<div className="st-tl" style={{ left: 1000 }}>
					<span className="st-tl-ic">
						<svg viewBox="0 0 24 24" width="24" height="24">
							<g
								fill="none"
								stroke="#f7f7f8"
								strokeWidth="1.7"
								strokeLinecap="round"
								strokeLinejoin="round"
							>
								<circle cx="12" cy="4.3" r="1.8" />
								<path d="M12 6.1v15M8.5 9.5h7M3.5 13.5c0 4.2 3.8 7.5 8.5 7.5s8.5-3.3 8.5-7.5M2 15.2l1.5-1.7 1.8 1.4M22 15.2l-1.5-1.7-1.8 1.4" />
							</g>
						</svg>
						<svg
							className="st-dd"
							viewBox="0 0 8 8"
							width="8"
							height="8"
						>
							<path d="M1 2.5h6L4 6z" fill="#8f9094" />
						</svg>
					</span>
					<span className="st-tl-lb">Anchor</span>
				</div>
				<i className="st-rsep" style={{ left: 1058 }}></i>
				<div className="st-tl on" style={{ left: 1065 }}>
					<span className="st-tl-ic">
						<svg viewBox="0 0 24 24" width="24" height="24">
							<rect
								x="3"
								y="2.5"
								width="6"
								height="6"
								fill="#7986a5"
								stroke="#f7f7f8"
								strokeWidth="1.2"
							/>
							<path
								d="M11.5 5.5h9.5M6 8.5v11h8M6 13.5h8"
								fill="none"
								stroke="#f7f7f8"
								strokeWidth="1.6"
							/>
							<rect
								x="14.5"
								y="11"
								width="5"
								height="5"
								fill="#f7f7f8"
							/>
							<rect
								x="14.5"
								y="17"
								width="5"
								height="5"
								fill="#f7f7f8"
							/>
						</svg>
					</span>
					<span className="st-tl-lb">Explorer</span>
				</div>
				<div className="st-tl on" style={{ left: 1119 }}>
					<span className="st-tl-ic">
						<svg viewBox="0 0 24 24" width="24" height="24">
							<rect
								x="3"
								y="7"
								width="13"
								height="15"
								rx="1.5"
								fill="none"
								stroke="#7986a5"
								strokeWidth="1.6"
							/>
							<rect
								x="7"
								y="3"
								width="14"
								height="15.5"
								rx="1.5"
								fill="#2f3039"
								stroke="#f7f7f8"
								strokeWidth="1.6"
							/>
							<g fill="#f7f7f8">
								<circle cx="10.4" cy="7.6" r="1.1" />
								<circle cx="10.4" cy="11" r="1.1" />
								<circle cx="10.4" cy="14.4" r="1.1" />
							</g>
							<path
								d="M13 7.6h5M13 11h5M13 14.4h5"
								stroke="#f7f7f8"
								strokeWidth="1.4"
							/>
						</svg>
					</span>
					<span className="st-tl-lb">Properties</span>
				</div>
				<div className="st-tl" style={{ left: 1173 }}>
					<span className="st-tl-ic">
						<svg viewBox="0 0 24 24" width="24" height="24">
							<path
								d="M7 2.5v6.5"
								stroke="#f7f7f8"
								strokeWidth="1.6"
							/>
							<path d="M5.2 9h3.6v3H5.2z" fill="#f7f7f8" />
							<path
								d="M4.8 12h4.4v7.5a2.2 2.2 0 0 1-4.4 0z"
								fill="#7986a5"
								stroke="#f7f7f8"
								strokeWidth="1.3"
							/>
							<path
								d="M14 2.5v4.2a2.6 2.6 0 0 0 5.2 0V2.5M16.6 9.3V21"
								fill="none"
								stroke="#f7f7f8"
								strokeWidth="1.7"
								strokeLinecap="round"
							/>
							<path
								d="M15.2 9.3h2.8V21h-2.8z"
								fill="none"
								stroke="#f7f7f8"
								strokeWidth="1.5"
							/>
						</svg>
					</span>
					<span className="st-tl-lb">Toolbox</span>
				</div>
				<div className="st-tl" style={{ left: 1225 }}>
					<span className="st-tl-ic">
						<svg viewBox="0 0 24 24" width="24" height="24">
							<path
								d="M2.5 4h6l1.5 2h7.5v3"
								fill="#7986a5"
								stroke="#7986a5"
								strokeWidth="1.4"
								strokeLinejoin="round"
							/>
							<path
								d="M2.5 4v14h3"
								fill="none"
								stroke="#f7f7f8"
								strokeWidth="1.4"
							/>
							<path
								d="M6 9h6l1.6 2h7.9v10H6z"
								fill="#191a1f"
								stroke="#f7f7f8"
								strokeWidth="1.6"
								strokeLinejoin="round"
							/>
							<path
								d="M6 13h15.5"
								stroke="#f7f7f8"
								strokeWidth="1.4"
							/>
						</svg>
					</span>
					<span className="st-tl-lb">Assets</span>
				</div>
			</div>
			<div className="st-main">
				<div className="st-doc">
					<div className="st-doctabs">
						<span className="st-doctab">
							<svg
								viewBox="0 0 14 16"
								width="13"
								height="15"
								fill="none"
								stroke="#d5d7dd"
								strokeWidth="1.1"
							>
								<path d="M9.5 6.5V4L7 1.5H1.5v13h4" />
								<path d="M7 1.5V4h2.5" />
								<path
									d="M6.5 14.5c0-1.6 1.1-2.7 2.4-2.7.4-1.2 1.4-1.9 2.5-1.9 1.4 0 2.6 1.2 2.6 2.7v1.9z"
									fill="#d5d7dd"
									stroke="none"
								/>
							</svg>
							Place1
							<svg
								viewBox="0 0 10 10"
								width="9"
								height="9"
								fill="none"
								stroke="#bcbec8"
								strokeWidth="1.3"
							>
								<path d="M1.5 1.5l7 7M8.5 1.5l-7 7" />
							</svg>
						</span>
						<svg
							className="st-gear"
							viewBox="0 0 16 16"
							width="15"
							height="15"
						>
							<path
								d="M8 .8l1.3 1.6 2-.5.4 2 1.9.9-.6 1.9 1.3 1.6-1.6 1.3.2 2-2 .3-.9 1.9-1.9-.8L8 14.8 6.4 13.4l-1.9.8-.9-1.9-2-.3.2-2L.2 8.7l1.3-1.6L.9 5.2l1.9-.9.4-2 2 .5z"
								fill="#d5d7dd"
							/>
							<circle cx="8" cy="8" r="2.4" fill="#191a1f" />
							<circle cx="12.4" cy="12.6" r="3" fill="#191a1f" />
							<circle
								cx="12.4"
								cy="12.6"
								r="1.8"
								fill="none"
								stroke="#d5d7dd"
								strokeWidth="1"
							/>
						</svg>
					</div>
					<div className="st-view">
						<svg
							className="st-gizmo"
							viewBox="0 0 80 84"
							width="80"
							height="84"
						>
							<defs>
								<radialGradient
									id="hs-gz"
									cx="45%"
									cy="40%"
									r="60%"
								>
									<stop offset="0" stopColor="#e6edf2" />
									<stop offset="1" stopColor="#bfcad3" />
								</radialGradient>
								<filter id="hs-gzb">
									<feGaussianBlur stdDeviation=".6" />
								</filter>
							</defs>
							<g filter="url(#hs-gzb)">
								<path
									d="M40 6c9 0 22 5 25 10s3 25-1 31-17 14-24 14-20-8-24-14-4-26-1-31S31 6 40 6z"
									fill="url(#hs-gz)"
								/>
								<path
									d="M15 18c6 4 15 8 25 8v35c-7 0-20-8-24-14-3-5-3-21-1-29z"
									fill="#cfd8df"
									opacity=".7"
								/>
								<text
									x="20"
									y="40"
									fontSize="7"
									fill="#8c959c"
									transform="rotate(28 24 40)"
									fontWeight="700"
								>
									Front
								</text>
								<text
									x="50"
									y="46"
									fontSize="7"
									fill="#8c959c"
									transform="rotate(-38 54 44)"
									fontWeight="700"
								>
									Left
								</text>
							</g>
							<path
								d="M40 76V26"
								stroke="#2ec05a"
								strokeWidth="2.2"
							/>
							<path
								d="M40 76 13 56"
								stroke="#e0303b"
								strokeWidth="1.6"
							/>
							<path
								d="M40 76 66 56"
								stroke="#2d53dd"
								strokeWidth="1.6"
							/>
							<text
								x="36.5"
								y="21"
								fontSize="9"
								fill="#62d18d"
								fontWeight="600"
							>
								Y
							</text>
							<text
								x="7"
								y="58"
								fontSize="9"
								fill="#e45a68"
								fontWeight="600"
							>
								X
							</text>
							<text
								x="66"
								y="57"
								fontSize="9"
								fill="#3c63f0"
								fontWeight="600"
							>
								Z
							</text>
						</svg>
					</div>
				</div>
				<div className="st-side">
					<div className="st-pn st-explorer">
						<div className="st-pn-head">
							Explorer
							<span className="st-pn-btns">
								<svg
									viewBox="0 0 14 14"
									width="12"
									height="12"
									fill="none"
									stroke="#bcbec8"
									strokeWidth="1.2"
									strokeLinecap="round"
									strokeLinejoin="round"
								>
									<path d="M11.5 2.5 6 8M6 4.5V8h3.5M4 5.5H2.5v6h6V10" />
								</svg>
								<svg
									viewBox="0 0 14 14"
									width="12"
									height="12"
									fill="none"
									stroke="#bcbec8"
									strokeWidth="1.2"
									strokeLinecap="round"
									strokeLinejoin="round"
								>
									<path d="M3 3l8 8M11 3l-8 8" />
								</svg>
							</span>
						</div>
						<div className="st-search">
							<span className="st-srch">
								Search
								<svg
									viewBox="0 0 16 16"
									width="15"
									height="15"
									fill="none"
									stroke="#d5d7dd"
									strokeWidth="1.3"
								>
									<path d="M2.6 5.2A6 6 0 1 1 2 8" />
									<path d="M1.6 2.6v2.8h2.8M8 4.6V8l2.4 1.6" />
								</svg>
							</span>
							<span className="st-more">
								<svg viewBox="0 0 16 16" width="14" height="14">
									<g fill="#d5d7dd">
										<circle cx="3" cy="8" r="1.4" />
										<circle cx="8" cy="8" r="1.4" />
										<circle cx="13" cy="8" r="1.4" />
									</g>
								</svg>
							</span>
						</div>
						<StudioExplorer />
					</div>
					<div className="st-pn st-props">
						<div className="st-pn-head">
							Properties
							<span className="st-pn-btns">
								<svg
									viewBox="0 0 14 14"
									width="12"
									height="12"
									fill="none"
									stroke="#bcbec8"
									strokeWidth="1.2"
									strokeLinecap="round"
									strokeLinejoin="round"
								>
									<path d="M11.5 2.5 6 8M6 4.5V8h3.5M4 5.5H2.5v6h6V10" />
								</svg>
								<svg
									viewBox="0 0 14 14"
									width="12"
									height="12"
									fill="none"
									stroke="#bcbec8"
									strokeWidth="1.2"
									strokeLinecap="round"
									strokeLinejoin="round"
								>
									<path d="M3 3l8 8M11 3l-8 8" />
								</svg>
							</span>
						</div>
						<div className="st-filter">
							Filter Properties (Ctrl+Shift+P)
							<svg viewBox="0 0 8 8" width="8" height="8">
								<path d="M1 2.5h6L4 6z" fill="#8f9094" />
							</svg>
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}
