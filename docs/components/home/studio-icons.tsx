import type { ReactNode } from "react";

export const STUDIO_ICONS: Record<string, ReactNode> = {
	Workspace: (
		<svg viewBox="0 0 16 16">
			<circle cx="8" cy="8" r="7" fill="#1063c5" />
			<path
				d="M3 4.2c1.6-.3 2.6.6 2.3 1.8-.3 1.2-1.8 1.1-2 2.6-.2 1.1.8 1.8.6 3.1A7 7 0 0 1 3 4.2zM8.8 1.1c1.3.4 1.8 1.4 1.2 2.4-.5.9-2 .6-2.2 1.8-.1.9 1 1.3 2 1 1.3-.4 2.6.1 3.2 1.3.4.8.2 1.6.5 2.4A7 7 0 0 0 8.8 1.1z"
				fill="#33de59"
			/>
			<path
				d="M6.5 9.5c.9-.3 1.8.2 2 1.1.2 1-.6 1.6-.4 2.6.1.6.6 1 .4 1.7a7 7 0 0 1-2.6-.4c.3-1-.4-1.5-.4-2.6 0-1.1.2-2.1 1-2.4z"
				fill="#ffffff"
			/>
			<circle
				cx="8"
				cy="8"
				r="7"
				fill="none"
				stroke="#5288f1"
				strokeWidth=".8"
			/>
		</svg>
	),
	Players: (
		<svg viewBox="0 0 16 16">
			<circle cx="3.6" cy="3.6" r="2.2" fill="#f1a548" />
			<circle cx="12.4" cy="3.6" r="2.2" fill="#f1a548" />
			<path
				d="M0 9.8c0-2 1.6-3.4 3.6-3.4 1.2 0 2.3.5 2.9 1.4L5 9.8z"
				fill="#f1a548"
			/>
			<path
				d="M16 9.8c0-2-1.6-3.4-3.6-3.4-1.2 0-2.3.5-2.9 1.4L11 9.8z"
				fill="#f1a548"
			/>
			<circle cx="8" cy="7.4" r="2.5" fill="#0ade52" />
			<path
				d="M3.6 15.5c0-2.6 2-4.6 4.4-4.6s4.4 2 4.4 4.6z"
				fill="#0ade52"
			/>
		</svg>
	),
	Lighting: (
		<svg viewBox="0 0 16 16">
			<path
				d="M8 .8a5 5 0 0 0-3 9c.6.5.9 1.1.9 1.8v.6h4.2v-.6c0-.7.3-1.3.9-1.8a5 5 0 0 0-3-9z"
				fill="#fbff3e"
			/>
			<path d="M5.9 13.4h4.2v.9H5.9zM6.4 15h3.2v.8H6.4z" fill="#92942f" />
		</svg>
	),
	MaterialService: (
		<svg viewBox="0 0 16 16">
			<path d="M7 .8a6.2 6.2 0 1 0 0 12.4z" fill="#f1a548" />
			<path d="M7 .8a6.2 6.2 0 0 1 5.9 4.3L7 7z" fill="#ffd9a6" />
			<path d="M7 7l5.9-1.9c.2.6.3 1.3.3 1.9H7z" fill="#e08a2a" />
			<rect x="9" y="9" width="7" height="7" rx="1.2" fill="#ffffff" />
			<rect x="11" y="11" width="3" height="3" fill="#191a1f" />
		</svg>
	),
	PluginGuiService: (
		<svg viewBox="0 0 16 16">
			<rect
				x=".8"
				y="1.5"
				width="13"
				height="11"
				rx="1.2"
				fill="none"
				stroke="#2f8fff"
				strokeWidth="1.5"
			/>
			<rect x=".8" y="1.5" width="13" height="2.6" fill="#2f8fff" />
			<path
				d="M4.2 6v1.8M6 6v1.8M3.4 7.8h3.4v1.2c0 .9-.8 1.6-1.7 1.6s-1.7-.7-1.7-1.6zM5.1 10.6v1.6"
				stroke="#ffffff"
				strokeWidth=".9"
				fill="#ffffff"
			/>
			<rect x="9" y="9" width="7" height="7" rx="1.2" fill="#ffffff" />
			<rect x="11" y="11" width="3" height="3" fill="#191a1f" />
		</svg>
	),
	ReplicatedFirst: (
		<svg viewBox="0 0 16 16">
			<path
				d="M3.6 6V2.4h8.8V6"
				fill="none"
				stroke="#2f8fff"
				strokeWidth="1.4"
			/>
			<path
				d="M1.8 4.4 3.6 6.4l1.8-2M10.6 4.4l1.8 2 1.8-2"
				fill="none"
				stroke="#2f8fff"
				strokeWidth="1.3"
			/>
			<g fill="#ffffff">
				<rect x=".8" y="8.2" width="5.6" height="3.4" rx=".6" />
				<rect x=".8" y="12.3" width="5.6" height="3.4" rx=".6" />
				<rect x="9.6" y="8.2" width="5.6" height="3.4" rx=".6" />
				<rect x="9.6" y="12.3" width="5.6" height="3.4" rx=".6" />
			</g>
			<path
				d="M2.4 9.9h2.4M2.4 14h2.4M11.2 9.9h2.4M11.2 14h2.4"
				stroke="#191a1f"
				strokeWidth=".9"
			/>
		</svg>
	),
	ReplicatedStorage: (
		<svg viewBox="0 0 16 16">
			<path
				d="M1 10V2.2c0-.6.4-1 1-1h9.4"
				fill="none"
				stroke="#e1e1e1"
				strokeWidth="1.3"
			/>
			<path
				d="M3.2 12V4.4c0-.6.4-1 1-1h9.6"
				fill="none"
				stroke="#e1e1e1"
				strokeWidth="1.3"
			/>
			<rect
				x="5.6"
				y="6.2"
				width="9.6"
				height="8.8"
				rx=".8"
				fill="none"
				stroke="#ffb800"
				strokeWidth="1.5"
			/>
			<path
				d="M5.6 9h9.6M8.8 11.4h3.2"
				stroke="#ffb800"
				strokeWidth="1.3"
			/>
		</svg>
	),
	Folder: (
		<svg viewBox="0 0 16 16">
			<path
				d="M1 3.2c0-.7.5-1.2 1.2-1.2h4l1.5 1.6h6.1c.7 0 1.2.5 1.2 1.2v8.4c0 .7-.5 1.2-1.2 1.2H2.2C1.5 14.4 1 13.9 1 13.2z"
				fill="#fadc7f"
			/>
		</svg>
	),
	ModuleScript: (
		<svg viewBox="0 0 16 16">
			<path d="M2 .8h8.2l1.8 1.8v5.8H8.6v5.2H2z" fill="#a569ff" />
			<path
				d="M4 4.6h5.4M4 7.2h5.4M4 9.8h3.2"
				stroke="#191a1f"
				strokeWidth="1.2"
			/>
			<path d="M9.6 9.4h3l3 3-3 3h-3l1.4-1.5H9.6v-3H11z" fill="#ffffff" />
		</svg>
	),
	RobloxPluginGuiService: (
		<svg viewBox="0 0 16 16">
			<rect
				x=".8"
				y="1.5"
				width="13"
				height="11"
				rx="1.2"
				fill="none"
				stroke="#2f8fff"
				strokeWidth="1.5"
			/>
			<rect x=".8" y="1.5" width="13" height="2.6" fill="#2f8fff" />
			<text
				x="2.6"
				y="10.4"
				fontSize="6.6"
				fontWeight="700"
				fill="#2f8fff"
			>
				R
			</text>
			<rect x="9" y="9" width="7" height="7" rx="1.2" fill="#ffffff" />
			<rect x="11" y="11" width="3" height="3" fill="#191a1f" />
		</svg>
	),
	ServerScriptService: (
		<svg viewBox="0 0 16 16">
			<path
				d="M3.2 9.6A3.1 3.1 0 0 1 3 3.4a4.3 4.3 0 0 1 8.2-.9 3 3 0 0 1 3.6 2.8"
				fill="#00b864"
			/>
			<path d="M1.2 6.8a3 3 0 0 0 2 2.8h4.3V6.8z" fill="#00b864" />
			<rect x="7" y="6.6" width="8.6" height="9" rx=".6" fill="#ffffff" />
			<path
				d="M8.6 9.3h5.2M8.6 11.3h5.2M8.6 13.3h3.4"
				stroke="#191a1f"
				strokeWidth=".9"
			/>
		</svg>
	),
	ServerStorage: (
		<svg viewBox="0 0 16 16">
			<path
				d="M3.2 9.6A3.1 3.1 0 0 1 3 3.4a4.3 4.3 0 0 1 8.2-.9 3 3 0 0 1 3.6 2.8"
				fill="#00b864"
			/>
			<path d="M1.2 6.8a3 3 0 0 0 2 2.8h4.3V6.8z" fill="#00b864" />
			<rect x="7" y="8.6" width="8.6" height="6" rx="1" fill="#ffffff" />
			<circle cx="13.4" cy="11.6" r=".9" fill="#191a1f" />
		</svg>
	),
	StarterGui: (
		<svg viewBox="0 0 16 16">
			<path
				d="M0.5 2.2C.5 1.5 1 1 1.7 1h3.6l1.4 1.5h4.5c.7 0 1.2.5 1.2 1.2V8H8v4.5H1.7c-.7 0-1.2-.5-1.2-1.2z"
				fill="#fadc7f"
			/>
			<rect
				x="6.2"
				y="7.6"
				width="9.4"
				height="7.8"
				rx=".6"
				fill="#191a1f"
				stroke="#ffffff"
				strokeWidth="1.3"
			/>
			<path d="M6.2 9.6h9.4" stroke="#ffffff" strokeWidth="1.6" />
		</svg>
	),
	StarterPack: (
		<svg viewBox="0 0 16 16">
			<path
				d="M0.5 2.2C.5 1.5 1 1 1.7 1h3.6l1.4 1.5h4.5c.7 0 1.2.5 1.2 1.2V8H8v4.5H1.7c-.7 0-1.2-.5-1.2-1.2z"
				fill="#fadc7f"
			/>
			<path
				d="M8.4 9.6c1.6-1.6 4-1.9 5.8-.9l-1.4 1.4 1.4 1.4-1.2 1.2-1.4-1.4L7.6 15.4l-1-1 4-4z"
				fill="#ffffff"
			/>
		</svg>
	),
	StarterPlayer: (
		<svg viewBox="0 0 16 16">
			<path
				d="M0.5 2.2C.5 1.5 1 1 1.7 1h3.6l1.4 1.5h4.5c.7 0 1.2.5 1.2 1.2V8H8v4.5H1.7c-.7 0-1.2-.5-1.2-1.2z"
				fill="#fadc7f"
			/>
			<circle cx="11.6" cy="9.4" r="2" fill="#ffffff" />
			<path
				d="M7.8 15.6c0-2 1.7-3.4 3.8-3.4s3.8 1.4 3.8 3.4z"
				fill="#ffffff"
			/>
		</svg>
	),
	StarterCharacterScripts: (
		<svg viewBox="0 0 16 16">
			<path
				d="M0.5 2.2C.5 1.5 1 1 1.7 1h3.6l1.4 1.5h4.5c.7 0 1.2.5 1.2 1.2V8H8v4.5H1.7c-.7 0-1.2-.5-1.2-1.2z"
				fill="#fadc7f"
			/>
			<path d="M8.5 8.5h5.6l1.4 1.4V16H8.5z" fill="#ffffff" />
			<path
				d="M9.9 11.5h3.4M9.9 13.3h3.4M9.9 14.9h2.2"
				stroke="#191a1f"
				strokeWidth=".9"
			/>
		</svg>
	),
	Teams: (
		<svg viewBox="0 0 16 16">
			<path
				d="M0.5 2.2C.5 1.5 1 1 1.7 1h3.6l1.4 1.5h4.5c.7 0 1.2.5 1.2 1.2V8H8v4.5H1.7c-.7 0-1.2-.5-1.2-1.2z"
				fill="#fadc7f"
			/>
			<circle cx="9.4" cy="9.6" r="1.6" fill="#ffffff" />
			<circle cx="13.6" cy="9.6" r="1.6" fill="#ffffff" />
			<path
				d="M6.6 15.6c0-1.7 1.3-2.9 2.8-2.9s2.8 1.2 2.8 2.9zM10.8 15.6c0-1.7 1.3-2.9 2.8-2.9s2.4 1.2 2.4 2.9z"
				fill="#ffffff"
			/>
		</svg>
	),
	SoundService: (
		<svg viewBox="0 0 16 16">
			<path d="M.8 5.4h2.8L8 1.6v12L3.6 9.8H.8z" fill="#2bb1ff" />
			<path
				d="M10 3.2a5.4 5.4 0 0 1 2.4 2.6M11.4 1.2a8 8 0 0 1 3.2 4"
				fill="none"
				stroke="#2bb1ff"
				strokeWidth="1.3"
				strokeLinecap="round"
			/>
			<rect x="9" y="9" width="7" height="7" rx="1.2" fill="#ffffff" />
			<rect x="11" y="11" width="3" height="3" fill="#191a1f" />
		</svg>
	),
	TextChatService: (
		<svg viewBox="0 0 16 16">
			<path
				d="M2.4 1.2h7.4c1 0 1.8.8 1.8 1.8v3.6c0 1-.8 1.8-1.8 1.8H5.6L3 10.6V8.4h-.6c-1 0-1.8-.8-1.8-1.8V3c0-1 .8-1.8 1.8-1.8z"
				fill="#ffffff"
			/>
			<g fill="#191a1f">
				<circle cx="3.8" cy="4.8" r=".8" />
				<circle cx="6.2" cy="4.8" r=".8" />
				<circle cx="8.6" cy="4.8" r=".8" />
			</g>
			<path
				d="M12.6 4.4h.8c.9 0 1.6.7 1.6 1.6v1.8"
				fill="none"
				stroke="#ffffff"
				strokeWidth="1.1"
			/>
			<rect x="9" y="9" width="7" height="7" rx="1.2" fill="#ffffff" />
			<rect x="11" y="11" width="3" height="3" fill="#191a1f" />
		</svg>
	),
	TestService: (
		<svg viewBox="0 0 16 16">
			<circle
				cx="6.6"
				cy="6.6"
				r="5.6"
				fill="none"
				stroke="#319dec"
				strokeWidth="1.4"
				strokeDasharray="26 4"
			/>
			<path
				d="M4 6.6l2 2 3.4-3.8"
				fill="none"
				stroke="#319dec"
				strokeWidth="1.4"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
			<rect x="9" y="9" width="7" height="7" rx="1.2" fill="#ffffff" />
			<rect x="11" y="11" width="3" height="3" fill="#191a1f" />
		</svg>
	),
};
