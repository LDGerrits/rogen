import fs from "fs";
import path from "path";
import ts from "typescript";

const IMPLEMENTATION_NAME =
	/^(Abstract|Console|Core|Disk|Memory|Native|Null|Plain|Terminal)/;
const ROLE_FOLDERS = [
	"helpers",
	"model",
	"models",
	"pipeline",
	"reports",
	"rules",
	"types",
	"utils",
];

const posix = (file: string) => file.split(path.sep).join("/");

const walk = (dir: string): string[] =>
	fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const full = path.join(dir, entry.name);
		return entry.isDirectory() ? [full, ...walk(full)] : [full];
	});

const everything = walk("src").map(posix);
const sources = everything
	.filter((file) => file.endsWith(".ts") && !file.includes("__tests__"))
	.map((file) =>
		ts.createSourceFile(
			file,
			fs.readFileSync(file, "utf8"),
			ts.ScriptTarget.Latest,
			true
		)
	);

const nodesOf = (root: ts.Node): ts.Node[] => {
	const nodes: ts.Node[] = [];
	const visit = (node: ts.Node) => {
		nodes.push(node);
		ts.forEachChild(node, visit);
	};
	visit(root);
	return nodes;
};
const nodes = sources.flatMap((source) =>
	nodesOf(source).map((node) => ({ file: source.fileName, node }))
);

const services = new Set(
	nodes.flatMap(({ node }) =>
		ts.isInterfaceDeclaration(node) &&
		node.name.text !== "BrandedService" &&
		node.members.some((m) => m.name?.getText() === "_serviceBrand")
			? [node.name.text]
			: []
	)
);

const implementations = new Set(
	nodes.flatMap(({ node }) =>
		ts.isClassDeclaration(node) &&
		node.name &&
		node.heritageClauses?.some(
			(clause) =>
				clause.token === ts.SyntaxKind.ImplementsKeyword &&
				clause.types.some((t) => services.has(t.expression.getText()))
		)
			? [node.name.text]
			: []
	)
);

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind) =>
	ts.canHaveModifiers(node) &&
	(ts.getModifiers(node)?.some((m) => m.kind === kind) ?? false);

// Each `allowed` list is what broke the rule when it was written. Shorten it
// when you fix one; don't add to it without a reason beside the entry. `fix` is
// compared with itself so that a failure prints it.
const expectOnly = (found: string[], allowed: string[], fix: string) =>
	expect({ fix, found: [...new Set(found)].sort() }).toEqual({
		fix,
		found: [...allowed].sort(),
	});

describe("architecture", () => {
	it("should find the services it checks", () => {
		expect(services.size).toBeGreaterThan(20);
		expect(implementations.size).toBeGreaterThan(20);
	});

	it("should give every service interface an identifier of the same name", () => {
		const missing = sources.flatMap((source) => {
			const consts = new Set(
				source.statements
					.filter(ts.isVariableStatement)
					.flatMap((s) => s.declarationList.declarations)
					.map((d) => d.name.getText())
			);
			return source.statements
				.filter(ts.isInterfaceDeclaration)
				.map((s) => s.name.text)
				.filter((name) => services.has(name) && !consts.has(name));
		});

		expectOnly(
			missing,
			[],
			'Add `export const FooService = createDecorator<FooService>("fooService")`.'
		);
	});

	it("should name an implementation for how it fulfils its service", () => {
		const unprefixed = [...implementations].filter(
			(name) => !IMPLEMENTATION_NAME.test(name)
		);

		expectOnly(
			unprefixed,
			["DraftFileReader", "JsonLogService"],
			"Prefix the class: Core (the only one), Disk, Memory, Native, Console, Terminal, Plain or Null."
		);
	});

	it("should construct services only in main.ts", () => {
		const constructed = nodes.flatMap(({ file, node }) =>
			file !== "src/main.ts" &&
			ts.isNewExpression(node) &&
			implementations.has(node.expression.getText())
				? [`${file} ${node.expression.getText()}`]
				: []
		);

		expectOnly(
			constructed,
			[],
			"Ask for the service's interface in the constructor instead."
		);
	});

	it("should give no exported function a service", () => {
		const taking = sources.flatMap((source) =>
			source.statements
				.filter(ts.isFunctionDeclaration)
				.filter((f) => hasModifier(f, ts.SyntaxKind.ExportKeyword))
				.filter((f) =>
					f.parameters.some((p) => {
						const type = p.type?.getText() ?? "";
						return (
							services.has(type) || type === "ServicesAccessor"
						);
					})
				)
				.map((f) => f.name!.text)
		);

		expectOnly(
			taking,
			[
				"bytesOf",
				"registerServices",
				"reportRojo",
				"reportRojoBesideFailure",
				"untilShutdown",
			],
			"Make it a method, or a class that gets the service in its constructor and is built with `createInstance`."
		);
	});

	it("should name every event onDid… or onWill…", () => {
		const misnamed = nodes.flatMap(({ file, node }) =>
			(ts.isPropertySignature(node) || ts.isPropertyDeclaration(node)) &&
			node.type &&
			ts.isTypeReferenceNode(node.type) &&
			node.type.typeName.getText() === "Event" &&
			!/^on(Did|Will)[A-Z]/.test(node.name.getText()) &&
			file !== "src/base/event.ts"
				? [`${file} ${node.name.getText()}`]
				: []
		);

		expectOnly(misnamed, [], "Name the event onDid… or onWill….");
	});

	it("should keep emitters private, prefixed and owned", () => {
		const emitters = nodes.flatMap(({ node }) =>
			ts.isPropertyDeclaration(node) &&
			node.initializer?.getText().includes("new Emitter")
				? [node]
				: []
		);

		const fix =
			"Declare it as `private readonly _onDidX = this._register(new Emitter<X>());`.";
		expectOnly(
			emitters
				.filter(
					(e) =>
						!hasModifier(e, ts.SyntaxKind.PrivateKeyword) ||
						!e.name.getText().startsWith("_")
				)
				.map((e) => e.name.getText()),
			[],
			fix
		);
		expectOnly(
			emitters
				.filter(
					(e) => !/_register\(|\.add\(/.test(e.initializer!.getText())
				)
				.map((e) => e.name.getText()),
			// It lives as long as the process does.
			["_onDidChangeRunning"],
			fix
		);
	});

	it("should keep what every event subscription returns", () => {
		const dropped = nodes.flatMap(({ file, node }) => {
			if (!ts.isExpressionStatement(node)) return [];
			const call = node.expression;
			return ts.isCallExpression(call) &&
				ts.isPropertyAccessExpression(call.expression) &&
				/^on(Did|Will)[A-Z]/.test(call.expression.name.text) &&
				call.arguments.length < 2
				? [`${file} ${call.expression.getText()}`]
				: [];
		});

		expectOnly(
			dropped,
			[
				// `rojo` is disposed a few lines down, and its emitters with it.
				"src/domain/runner/core-rojo-command-service.ts rojo.onDidMessage",
			],
			"Wrap it in `this._register(...)`, or pass a DisposableStore as the second argument."
		);
	});

	it("should hold every test in a __tests__ folder, where Jest looks", () => {
		const stray = everything.filter(
			(file) => file.endsWith(".test.ts") && !file.includes("/__tests__/")
		);

		expectOnly(
			stray,
			[],
			"Move it into a __tests__ folder, or it never runs."
		);
	});

	it("should name folders for features, not for the role of their files", () => {
		const roles = everything.filter(
			(file) =>
				ROLE_FOLDERS.includes(path.posix.basename(file)) &&
				fs.statSync(file).isDirectory()
		);

		expectOnly(
			roles,
			[],
			"Name the folder for the feature its files serve."
		);
	});
});
