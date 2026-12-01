import { isWindows } from "../platform.js";
import path from "path";
import {
	PathSet,
	ancestors,
	commonAncestor,
	commonFolderPosix,
	contains,
	containsPath,
	containsPosix,
	dirnamePosixOrEmpty,
	isBelowPosix,
	isInside,
	joinPosix,
	normalizeDir,
	outermostDirs,
	relativeTo,
	shownFrom,
	samePath,
	selfAndAncestors,
	stemOf,
	toNative,
	toShellWord,
	toPosix,
} from "../path.js";

const describeOnPosix = isWindows ? describe.skip : describe;

describe("PathSet", () => {
	it("should find a path written with either kind of separator", () => {
		const files = new PathSet(["C:\\repo\\default.rogen.json"]);

		expect(files.has("C:/repo/default.rogen.json")).toBe(true);
		expect(files.has("C:\\repo\\default.rogen.json")).toBe(true);
	});

	it("should not find a path it was not given", () => {
		expect(new PathSet(["/repo/a.json"]).has("/repo/b.json")).toBe(false);
	});

	it("should tell paths apart by letter case where the file system does", () => {
		expect(new PathSet(["/repo/A.json"], false).has("/repo/a.json")).toBe(
			false
		);
	});

	it("should take paths that differ only in letter case as one where the file system does", () => {
		expect(new PathSet(["/repo/A.json"], true).has("/repo/a.JSON")).toBe(
			true
		);
	});
});

describe("Path", () => {
	describe("letter case", () => {
		it("should take Src and src for one folder when the file system ignores case", () => {
			expect(samePath("/repo/Src", "/repo/src", true)).toBe(true);
			expect(isInside("/repo/Src/a", "/repo/src", true)).toBe(true);
		});

		describeOnPosix("where it can run", () => {
			it("should tell Src and src apart where the file system does", () => {
				expect(samePath("/repo/Src", "/repo/src", false)).toBe(false);
				expect(isInside("/repo/Src/a", "/repo/src", false)).toBe(false);
			});
		});
	});

	describe("samePath", () => {
		it("should accept paths that resolve to one place", () => {
			expect(samePath("/repo/src", "/repo/src/")).toBe(true);
			expect(samePath("/repo/src", "/repo/other/../src")).toBe(true);
		});

		it("should refuse another path", () => {
			expect(samePath("/repo/src", "/repo/src/a")).toBe(false);
		});
	});

	describe("toPosix", () => {
		it("should convert Windows backslashes to forward slashes", () => {
			const mockWindowsPath = `src${path.sep}core${path.sep}module.ts`;
			expect(toPosix(mockWindowsPath)).toEqual("src/core/module.ts");
		});

		it("should return POSIX paths unmodified", () => {
			expect(toPosix("src/core/module.ts")).toEqual("src/core/module.ts");
		});
	});

	describe("joinPosix", () => {
		it("should join segments and write the result with forward slashes", () => {
			expect(joinPosix("/repo/src", "Inventory", "Save.luau")).toEqual(
				"/repo/src/Inventory/Save.luau"
			);
		});

		it("should resolve dot segments", () => {
			expect(joinPosix("/repo/src", "./Net/../Save.luau")).toEqual(
				"/repo/src/Save.luau"
			);
		});
	});

	describe("dirnamePosixOrEmpty", () => {
		it("should give the directory of a relative path", () => {
			expect(dirnamePosixOrEmpty("Net/server/Remote.luau")).toEqual(
				"Net/server"
			);
		});

		it("should give an empty directory for a path at the top", () => {
			expect(dirnamePosixOrEmpty("Remote.luau")).toBe("");
		});
	});

	describe("isInside", () => {
		const abs = (...segments: string[]) =>
			path.resolve("/repo", ...segments);

		it("should accept a nested dir", () => {
			expect(isInside(abs("src/shared"), abs("src"))).toBe(true);
		});

		it("should reject the same dir", () => {
			expect(isInside(abs("src"), abs("src"))).toBe(false);
		});

		it("should reject a sibling that shares a name prefix", () => {
			expect(isInside(abs("src-extra"), abs("src"))).toBe(false);
		});

		it("should reject a parent", () => {
			expect(isInside(abs("src"), abs("src/shared"))).toBe(false);
		});

		it("should accept a dir whose name starts with two dots", () => {
			expect(isInside(abs("src/..hidden"), abs("src"))).toBe(true);
		});
	});
});

describe("normalizeDir", () => {
	it.each([
		["src", "src"],
		["./src/", "src"],
		["src\\shared", "src/shared"],
		["src//shared/", "src/shared"],
		[".", "."],
	])("should write %j as %j", (entry, expected) => {
		expect(normalizeDir(entry)).toBe(expected);
	});

	describe("selfAndAncestors", () => {
		it("should yield the folder, then each folder above it up to the root", () => {
			const root = path.parse(path.resolve("/")).root;

			expect([...selfAndAncestors(path.resolve("/repo/src"))]).toEqual([
				path.resolve("/repo/src"),
				path.resolve("/repo"),
				root,
			]);
		});

		it("should yield only the root for the root", () => {
			const root = path.resolve("/");

			expect([...selfAndAncestors(root)]).toEqual([root]);
		});
	});

	describe("ancestors", () => {
		it("should yield each parent folder up to the root, nearest first", () => {
			const root = path.parse(path.resolve("/")).root;

			expect([...ancestors(path.resolve("/repo/src/Save.luau"))]).toEqual(
				[path.resolve("/repo/src"), path.resolve("/repo"), root]
			);
		});

		it("should yield nothing for the root", () => {
			expect([...ancestors(path.resolve("/"))]).toEqual([]);
		});

		it("should walk a POSIX path written with forward slashes", () => {
			expect([...ancestors("/repo/src/Save.luau")].slice(0, 2)).toEqual([
				"/repo/src",
				"/repo",
			]);
		});
	});

	describe("contains", () => {
		const abs = (...segments: string[]) =>
			path.resolve("/repo", ...segments);

		it("should accept the same folder and one inside it", () => {
			expect(contains(abs("src"), abs("src"))).toBe(true);
			expect(contains(abs("src"), abs("src/shared"))).toBe(true);
		});

		it("should take the same folder written another way as the same", () => {
			expect(contains(abs("src"), `${abs("src")}${path.sep}`)).toBe(true);
			expect(contains(`${abs("src")}${path.sep}`, abs("src"))).toBe(true);
		});

		it("should reject a sibling and a parent", () => {
			expect(contains(abs("src"), abs("src-extra"))).toBe(false);
			expect(contains(abs("src/shared"), abs("src"))).toBe(false);
		});
	});

	describe("containsPosix", () => {
		it("should accept the same path and one under it", () => {
			expect(containsPosix("src", "src")).toBe(true);
			expect(containsPosix("src", "src/shared")).toBe(true);
		});

		it("should reject a sibling that shares a prefix, and a parent", () => {
			expect(containsPosix("src", "src-extra")).toBe(false);
			expect(containsPosix("src/shared", "src")).toBe(false);
		});
	});

	describe("containsPath", () => {
		it("should compare as text where the file system tells letter cases apart", () => {
			expect(containsPath("/repo/Src", "/repo/Src/a", false)).toBe(true);
			expect(containsPath("/repo/Src", "/repo/src/a", false)).toBe(false);
		});

		it("should ignore letter case where the file system does", () => {
			expect(containsPath("C:/Repo/Src", "c:/repo/src/a", true)).toBe(
				true
			);
			expect(containsPath("C:/Repo/Src", "c:/repo/src", true)).toBe(true);
			expect(containsPath("C:/Repo/Src", "c:/repo/src-extra", true)).toBe(
				false
			);
		});
	});

	describe("isBelowPosix", () => {
		it("should hold a folder below the one it is relative to", () => {
			expect(isBelowPosix("src")).toBe(true);
			expect(isBelowPosix("src/..lib")).toBe(true);
		});

		it("should not hold the folder itself or one above it", () => {
			expect(isBelowPosix(".")).toBe(false);
			expect(isBelowPosix("..")).toBe(false);
			expect(isBelowPosix("../lib")).toBe(false);
		});
	});

	describe("commonFolderPosix", () => {
		it("should find the folder that holds every one", () => {
			expect(commonFolderPosix(["/a/x", "/a/y/z"])).toBe("/a");
			expect(commonFolderPosix(["a/x", "b"])).toBe(".");
		});

		it("should stop at the root when only the root is shared", () => {
			expect(commonFolderPosix(["/a/x", "/b/y"])).toBe("/");
		});

		it("should read no folders as the current one", () => {
			expect(commonFolderPosix([])).toBe(".");
		});
	});

	describe("outermostDirs", () => {
		const abs = (...segments: string[]) =>
			path.resolve("/repo", ...segments);

		it("should drop repeats and dirs inside another, whichever comes first", () => {
			expect(
				outermostDirs([
					abs("src/shared"),
					abs("src"),
					abs("src"),
					abs("src-extra"),
				])
			).toEqual([abs("src"), abs("src-extra")]);
		});
	});

	describe("shownFrom", () => {
		const abs = (...segments: string[]) =>
			path.resolve("/repo", ...segments);

		it("should show a path inside the folder relative to it, with forward slashes", () => {
			expect(shownFrom(abs(), abs("src", "Save.luau"))).toEqual(
				"src/Save.luau"
			);
		});

		it("should show the folder itself, one above it and one beside it as given", () => {
			expect(shownFrom(abs(), abs())).toEqual(abs());
			expect(shownFrom(abs("src"), abs())).toEqual(abs());
			expect(shownFrom(abs("src"), abs("srcs", "a.luau"))).toEqual(
				abs("srcs", "a.luau")
			);
		});

		it("should show a folder whose name starts with two dots relative to the folder", () => {
			expect(shownFrom(abs(), abs("..shared", "a.luau"))).toEqual(
				"..shared/a.luau"
			);
		});
	});

	describe("relativeTo", () => {
		const abs = (...segments: string[]) =>
			path.resolve("/repo", ...segments);

		it("should give the path from the folder", () => {
			expect(relativeTo(abs(), abs("src/Save.luau"))).toEqual(
				path.join("src", "Save.luau")
			);
		});

		it("should name the folder itself with a dot", () => {
			expect(relativeTo(abs("src"), abs("src"))).toBe(".");
		});
	});

	describe("stemOf", () => {
		it("should drop the extension", () => {
			expect(stemOf("Save.luau")).toBe("Save");
			expect(stemOf("Save.server.luau")).toBe("Save.server");
		});

		it("should keep a name that has no extension", () => {
			expect(stemOf("Save")).toBe("Save");
		});
	});

	describe("commonAncestor", () => {
		const abs = (...segments: string[]) =>
			path.resolve("/repo", ...segments);

		it("should be the directory itself when there is one", () => {
			expect(commonAncestor([abs("src")])).toEqual(abs("src"));
		});

		it("should be the shared parent of sibling directories", () => {
			expect(commonAncestor([abs("core"), abs("lobby")])).toEqual(
				abs(".")
			);
		});

		it("should tell letter cases apart unless asked not to", () => {
			expect(
				commonAncestor([abs("Core/a"), abs("core/b")], false)
			).toEqual(abs("."));
			expect(
				commonAncestor([abs("Core/a"), abs("core/b")], true)
			).toEqual(abs("Core"));
		});

		it("should be the deepest directory containing every one", () => {
			expect(
				commonAncestor([
					abs("places/main/src"),
					abs("places/common/src"),
				])
			).toEqual(abs("places"));
		});

		it("should not match on a shared name prefix that is not a whole segment", () => {
			expect(commonAncestor([abs("src"), abs("src-extra")])).toEqual(
				abs(".")
			);
		});

		it("should throw when there are no directories", () => {
			expect(() => commonAncestor([])).toThrow();
		});
	});
});

describe("toNative", () => {
	it("should turn every forward slash into the platform's separator", () => {
		expect(toNative("C:/repo/src\\Net/Http.luau", path.win32)).toBe(
			"C:\\repo\\src\\Net\\Http.luau"
		);
	});

	it("should leave a POSIX path as it is, backslashes and all", () => {
		expect(toNative("/repo/src/a\\b.luau", path.posix)).toEqual(
			"/repo/src/a\\b.luau"
		);
	});
});

describe("toShellWord", () => {
	it("should leave a plain path as it is", () => {
		expect(toShellWord("projects/game-2", path.posix)).toEqual(
			"projects/game-2"
		);
		expect(toShellWord("projects\\game", path.win32)).toBe(
			"projects\\game"
		);
	});

	it("should single-quote a word that a POSIX shell would split or expand", () => {
		expect(toShellWord("my game", path.posix)).toBe("'my game'");
		expect(toShellWord("it's $HOME", path.posix)).toBe("'it'\\''s $HOME'");
	});

	it("should double-quote a word for cmd.exe and PowerShell, with the path in Windows form", () => {
		expect(toShellWord("my game/sub", path.win32)).toBe('"my game\\sub"');
	});

	it("should single-quote a Windows word that PowerShell would expand", () => {
		expect(toShellWord("my$game", path.win32)).toBe("'my$game'");
		expect(toShellWord("it's `x`/sub", path.win32)).toBe(
			"'it''s `x`\\sub'"
		);
	});
});
