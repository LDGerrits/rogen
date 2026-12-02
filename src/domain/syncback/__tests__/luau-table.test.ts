import { luauTable, sameAsLuau } from "../luau-table.js";

const ROJO_OUTPUT = `return {
	["a b"] = 3,
	arr = {1, "two", {
		k = nil,
	}},
	b = true,
	big = 100000000000000000000,
	n = nil,
	neg = -2,
	obj = {
		x = {
			y = {},
		},
	},
	s = "he said \\"hi\\"\\n\u00e9\\t\\r\\\\",
	z = 1.5e2,
	t = {true, false; nil},
}`;

describe("luauTable", () => {
	it("should read the table Rojo writes for a data file", () => {
		expect(luauTable(ROJO_OUTPUT)).toEqual({
			value: {
				"a b": 3,
				arr: [1, "two", {}],
				b: true,
				big: 100000000000000000000,
				neg: -2,
				obj: { x: { y: [] } },
				s: 'he said "hi"\n\u00e9\t\r\\',
				z: 150,
				t: [true, false, undefined],
			},
		});
	});

	it.each([
		["code that is no table", "return print()"],
		["a table with a call", "return { a = f() }"],
		["a table with a name that isn't a key", "return { a b }"],
		["a mixed table", "return { 1, a = 2 }"],
		["a missing comma", "return { a = 1 b = 2 }"],
		["an unknown escape", 'return { a = "\\q" }'],
		["an unfinished string", 'return { a = "x'],
		["an unfinished table", "return { a = 1"],
		["a bracket key that is no string", "return { [1] = 2 }"],
		["a bracket key without a value", 'return { ["a"] }'],
		["a key without a bracket end", 'return { ["a" = 1 }'],
		["text after the table", "return {} x"],
		["no return", "{}"],
		["a name that only starts like a keyword", "return { a = trueish }"],
	])("should read nothing of %s", (_, source) => {
		expect(luauTable(source)).toBeUndefined();
	});
});

describe("sameAsLuau", () => {
	it("should say whether the data is the data the source returns, whatever its layout", () => {
		const json = { price: 5, name: "Golf", tags: [1, null], gone: null };

		expect(
			sameAsLuau(
				json,
				'return {\n\tname = "Golf",\n\tprice = 5,\n\ttags = {1, nil},\n}'
			)
		).toBe(true);
		expect(
			sameAsLuau(json, 'return { name = "Golf", price = 6, tags = {1} }')
		).toBe(false);
	});

	it("should not say when the source is no plain data", () => {
		expect(sameAsLuau({}, "return require(script.Parent.X)")).toBeNull();
	});
});
