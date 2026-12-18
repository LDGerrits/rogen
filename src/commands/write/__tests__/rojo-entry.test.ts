import path from "path";
import { err } from "../../../base/result.js";
import {
	rojoEntry,
	rojoEntryShape,
	serverMessagesJson,
} from "../rojo-entry.js";

const cwd = path.resolve("/repo");

describe("rojoEntry", () => {
	it("should say Rojo failed, with no project, when it could not start", () => {
		expect(
			rojoEntry(
				{ command: "build", cwd, output: "game.rbxl" },
				err(new Error("no rojo"))
			)
		).toEqual({
			command: "build",
			output: path.join(cwd, "game.rbxl"),
			outcome: "failed",
			projectFile: null,
			messages: [],
			error: expect.objectContaining({
				message: expect.stringContaining("no rojo"),
			}),
		});
	});
});

describe("rojoEntryShape", () => {
	it("should list the keys in the order rojoEntry prints them", () => {
		const entry = rojoEntry(
			{ command: "build", cwd, output: "game.rbxl", plugin: "P.rbxm" },
			err(new Error("no rojo"))
		);
		const shape = rojoEntryShape("build");
		const declared =
			shape.kind === "named" && shape.shape.kind === "object"
				? Object.keys(shape.shape.fields)
				: [];

		expect(Object.keys(entry)).toEqual(
			declared.filter((key) => key in entry)
		);
	});
});

describe("serverMessagesJson", () => {
	it("should leave out the lines Rogen drops as noise", () => {
		expect(
			serverMessagesJson([
				{ severity: "noise", text: "Port: 34872" },
				{ severity: "unrecognised", text: "Something new" },
			])
		).toEqual([{ severity: "info", message: "Something new" }]);
	});
});
