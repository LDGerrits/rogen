import {
	formatJsonDocument,
	formatJsonFile,
	markBigInts,
	safeStringify,
	stringifyJson,
} from "../json.js";

describe("safeStringify", () => {
	it("should stringify standard objects and primitives normally", () => {
		const input = { name: "rogen", active: true, nodes: [1, 2, 3] };
		expect(safeStringify(input)).toBe(JSON.stringify(input));
	});

	it("should serialize BigInt safely without throwing an error", () => {
		const input = { id: 9007199254740991n };
		const result = safeStringify(input);

		expect(result).toBe('{"id":"[BigInt 9007199254740991]"}');
	});

	it("should handle circular references in objects gracefully", () => {
		const input: Record<string, unknown> = { name: "root" };
		input.self = input;

		const result = safeStringify(input);
		expect(result).toBe('{"name":"root","self":"[Circular]"}');
	});

	it("should handle circular references in arrays gracefully", () => {
		const input: unknown[] = [1, 2];
		input.push(input);

		const result = safeStringify(input);
		expect(result).toBe('[1,2,"[Circular]"]');
	});

	it("should mark duplicate references in the same tree as circular (known behavior)", () => {
		const duplicateNode = { val: 1 };
		const input = { a: duplicateNode, b: duplicateNode };

		const result = safeStringify(input);
		expect(result).toBe('{"a":{"val":1},"b":"[Circular]"}');
	});
});

describe("stringifyJson", () => {
	it("should write a BigInt as the whole number it holds", () => {
		expect(
			stringifyJson({ a: [9007199254740993n, -1n], b: "x" }, "\t")
		).toBe(
			'{\n\t"a": [\n\t\t9007199254740993,\n\t\t-1\n\t],\n\t"b": "x"\n}'
		);
		expect(formatJsonFile({ a: 1n })).toBe('{\n\t"a": 1\n}\n');
		expect(markBigInts({ ["__proto__"]: 2n })).toEqual(
			JSON.parse('{"__proto__": "\uf8ffbigint:2"}')
		);
	});
});

describe("formatJsonDocument", () => {
	it("should print one line without whitespace between tokens", () => {
		expect(formatJsonDocument({ a: [1, { b: "x y" }] })).toBe(
			'{"a":[1,{"b":"x y"}]}'
		);
	});
});
