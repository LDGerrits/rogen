import { isSameData, tomlData } from "../is-same-data.js";

describe("tomlData", () => {
	it("should read tables, keys and one-line values", () => {
		const text = [
			"# a comment",
			"",
			'name = "Golf \\"X\\"\\n"  # trailing',
			"literal = 'a\\b'",
			"price = 1_000",
			"ratio = -2.5e1",
			"on = true",
			"off = false",
			'list = ["a, b", "c"]',
			"empty = []",
			"trailing = [1, 2,]",
			'"quoted key" = 1',
			"",
			"[sub.deep]",
			"x = 1",
			"",
			"[sub]",
			"y = 2",
		].join("\r\n");

		expect(tomlData(text)).toEqual({
			value: {
				name: 'Golf "X"\n',
				literal: "a\\b",
				price: 1000,
				ratio: -25,
				on: true,
				off: false,
				list: ["a, b", "c"],
				empty: [],
				trailing: [1, 2],
				"quoted key": 1,
				sub: { deep: { x: 1 }, y: 2 },
			},
		});
	});

	it("should read an empty file as no data", () => {
		expect(tomlData("")).toEqual({ value: {} });
	});

	it.each([
		["a line that is no assignment", "just text"],
		["a dotted key", "a.b = 1"],
		["an unknown escape", 'a = "\\q"'],
		["a date", "a = 1979-05-27"],
		["a number with doubled underscores", "a = 1__0"],
		["an inline table", "a = { b = 1 }"],
		["an array with an inline table", "a = [{ b = 1 }]"],
		["a table with a bad name", "[a b]"],
		["a table over a value", "a = 1\n[a]"],
		["a multi-line string", 'a = """\nb"""'],
	])("should read nothing of %s", (_, text) => {
		expect(tomlData(text)).toBeUndefined();
	});
});

describe("isSameData", () => {
	const source = 'return {\n\tname = "Golf",\n\tprice = 5,\n}';

	it.each([
		["Data.json", '{"price":5,"name":"Golf"}', true],
		["Data.json", '{"price":6,"name":"Golf"}', false],
		["Data.toml", 'price = 5\nname = "Golf"', true],
		["Data.toml", 'price = 6\nname = "Golf"', false],
	])("should compare the data of %s with the module", (file, text, same) => {
		expect(isSameData(file, text, source)).toBe(same);
	});

	it.each([
		["a JSON file that isn't JSON", "Data.json", "{"],
		["a TOML file with more than it reads", "Data.toml", "a = { b = 1 }"],
		["a data file of another kind", "Data.yaml", "a: 1"],
	])("should not say for %s", (_, file, text) => {
		expect(isSameData(file, text, source)).toBeNull();
	});

	it("should not say when the module is no plain data", () => {
		expect(isSameData("Data.json", "{}", "return require(x)")).toBeNull();
	});
});
