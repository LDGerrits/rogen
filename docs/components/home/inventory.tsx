import type { ReactNode } from "react";
import type { Icon, Service } from "./explorer";
import type { Lang } from "./lang-script";

export type DiskRow = [
	name: string,
	depth: number,
	key?: string,
	colour?: Service,
];
export type StudioRow = [
	key: string,
	name: string,
	depth: number,
	icon: Icon,
	colour: Service,
];

const luauDisk: DiskRow[] = [
	["src/", 0],
	["Inventory/", 1],
	["client/", 2, "", "client"],
	["InventoryController.luau", 3, "ctrl", "client"],
	["InventoryHud.luau", 3, "hud", "client"],
	["InventoryInput.luau", 3, "input", "client"],
	["ItemTooltip.luau", 3, "tip", "client"],
	["InventoryService@server.luau", 2, "svc", "server"],
	["InventoryStore@server.luau", 2, "store", "server"],
	["InventoryTypes.luau", 2, "types", "replicated"],
	["ItemCatalog.luau", 2, "cat", "replicated"],
	["ItemIcons.rbxm", 2, "icons", "replicated"],
];

const tsDisk: DiskRow[] = [
	["src/", 0],
	["inventory/", 1],
	["client/", 2, "", "client"],
	["inventory-controller.ts", 3, "ctrl", "client"],
	["inventory-hud.tsx", 3, "hud", "client"],
	["inventory-input.ts", 3, "input", "client"],
	["item-tooltip.tsx", 3, "tip", "client"],
	["inventory-service@server.ts", 2, "svc", "server"],
	["inventory-store@server.ts", 2, "store", "server"],
	["inventory-types.ts", 2, "types", "replicated"],
	["item-catalog.ts", 2, "cat", "replicated"],
	["item-icons.ts", 2, "icons", "replicated"],
];

const luauStudio: StudioRow[] = [
	["", "ReplicatedStorage", 0, "service", "replicated"],
	["", "Shared", 1, "folder", "replicated"],
	["", "Inventory", 2, "folder", "replicated"],
	["types", "InventoryTypes", 3, "script", "replicated"],
	["cat", "ItemCatalog", 3, "script", "replicated"],
	["icons", "ItemIcons", 3, "model", "replicated"],
	["", "ServerScriptService", 0, "service", "server"],
	["", "Inventory", 1, "folder", "server"],
	["svc", "InventoryService", 2, "script", "server"],
	["store", "InventoryStore", 2, "script", "server"],
	["", "StarterPlayer", 0, "service", "client"],
	["", "StarterPlayerScripts", 1, "service", "client"],
	["", "Inventory", 2, "folder", "client"],
	["ctrl", "InventoryController", 3, "script", "client"],
	["hud", "InventoryHud", 3, "script", "client"],
	["input", "InventoryInput", 3, "script", "client"],
	["tip", "ItemTooltip", 3, "script", "client"],
];

const tsStudio: StudioRow[] = [
	["", "ReplicatedStorage", 0, "service", "replicated"],
	["", "shared", 1, "folder", "replicated"],
	["", "inventory", 2, "folder", "replicated"],
	["types", "inventory-types", 3, "script", "replicated"],
	["cat", "item-catalog", 3, "script", "replicated"],
	["icons", "item-icons", 3, "script", "replicated"],
	["", "ServerScriptService", 0, "service", "server"],
	["", "inventory", 1, "folder", "server"],
	["svc", "inventory-service", 2, "script", "server"],
	["store", "inventory-store", 2, "script", "server"],
	["", "StarterPlayer", 0, "service", "client"],
	["", "StarterPlayerScripts", 1, "service", "client"],
	["", "inventory", 2, "folder", "client"],
	["ctrl", "inventory-controller", 3, "script", "client"],
	["hud", "inventory-hud", 3, "script", "client"],
	["input", "inventory-input", 3, "script", "client"],
	["tip", "item-tooltip", 3, "script", "client"],
];

export const disk: Record<Lang, DiskRow[]> = { luau: luauDisk, ts: tsDisk };
export const studio: Record<Lang, StudioRow[]> = {
	luau: luauStudio,
	ts: tsStudio,
};

export function L({ luau, ts }: { luau: ReactNode; ts: ReactNode }) {
	return (
		<>
			<span data-only="luau">{luau}</span>
			<span data-only="ts">{ts}</span>
		</>
	);
}

export function Name({
	name,
	colour,
	folder,
}: {
	name: string;
	colour?: Service;
	folder?: boolean;
}) {
	if (folder && (colour === "server" || colour === "client"))
		return <span className={`nm c-${colour}`}>{name}</span>;
	const at = name.indexOf("@");
	if (at < 0) return <span className="nm">{name}</span>;
	const dot = name.lastIndexOf(".");
	return (
		<span className="nm">
			{name.slice(0, at)}
			<span className={`c-${colour}`}>{name.slice(at, dot)}</span>
			{name.slice(dot)}
		</span>
	);
}

export function studioClass(icon: Icon, name: string): string {
	if (icon === "service") return name;
	if (icon === "folder") return "Folder";
	return icon === "model" ? "Model" : "ModuleScript";
}
