import fs from "fs";
import os from "os";
import path from "path";
import { VERSIONED_FILES, syncVersion } from "../sync-version.js";

const INSTALL_FILE = "docs/content/docs/v2/installation.mdx";
const HOME_FILE = "docs/components/home/copy.ts";
const README = "README.md";
const ALL_FILES = [INSTALL_FILE, HOME_FILE, README];
const REPO_ROOT = path.resolve(import.meta.dirname, "../..");

describe("scripts/sync-version", () => {
	describe("syncVersion", () => {
		let root: string;

		const write = (file: string, text: string) => {
			fs.mkdirSync(path.dirname(path.join(root, file)), {
				recursive: true,
			});
			fs.writeFileSync(path.join(root, file), text);
		};
		const read = (file: string) =>
			fs.readFileSync(path.join(root, file), "utf8");

		beforeEach(() => {
			root = fs.mkdtempSync(path.join(os.tmpdir(), "rogen-version-"));
			write(INSTALL_FILE, 'rogen = "ldgerrits/rogen@2.0.0"\n');
			write(HOME_FILE, 'command: "rokit add ldgerrits/rogen@2.0.0" },\n');
			write(README, "rokit add ldgerrits/rogen@2.0.0\n");
		});

		afterEach(() => {
			fs.rmSync(root, { recursive: true, force: true });
		});

		it("should move every file to a stable release", () => {
			expect(syncVersion(root, "2.1.0")).toEqual(ALL_FILES);
			expect(read(INSTALL_FILE)).toBe(
				'rogen = "ldgerrits/rogen@2.1.0"\n'
			);
			expect(read(HOME_FILE)).toContain('ldgerrits/rogen@2.1.0"');
			expect(read(README)).toBe("rokit add ldgerrits/rogen@2.1.0\n");
		});

		it("should keep the install docs on the stable release for a pre-release", () => {
			expect(syncVersion(root, "2.1.0-beta.1")).toEqual([]);
			expect(read(INSTALL_FILE)).toContain("ldgerrits/rogen@2.0.0");
		});

		it("should move install docs that name a pre-release to the next pre-release", () => {
			write(INSTALL_FILE, 'rogen = "ldgerrits/rogen@2.0.0-beta.1"\n');
			expect(syncVersion(root, "2.0.0-beta.2")).toEqual([INSTALL_FILE]);
			expect(read(README)).toContain("ldgerrits/rogen@2.0.0\n");
			expect(read(INSTALL_FILE)).toContain(
				"ldgerrits/rogen@2.0.0-beta.2"
			);
		});

		it("should move every version a file names", () => {
			write(
				INSTALL_FILE,
				'rogen = "ldgerrits/rogen@2.0.0"\nrogen = "ldgerrits/rogen@2.0.0"\n'
			);
			syncVersion(root, "2.1.0");
			expect(read(INSTALL_FILE)).not.toContain("@2.0.0");
		});

		it("should leave a dist-tag such as next alone", () => {
			write(
				HOME_FILE,
				'command: "rokit add ldgerrits/rogen@2.0.0-beta.1" },\nnpm: { command: "npm i @ldgerrits/rogen@next" },\n'
			);
			syncVersion(root, "2.0.0-beta.2");
			expect(read(HOME_FILE)).toContain('"npm i @ldgerrits/rogen@next"');
		});

		it("should switch the README badge and the npm installs to the stable release", () => {
			write(
				README,
				'<img alt="Release candidate" src="https://img.shields.io/npm/v/@ldgerrits/rogen/next?style=flat-square&label=rc" />\nnpm i @ldgerrits/rogen@next\nrokit add ldgerrits/rogen@2.0.0-rc.3\n'
			);
			write(
				HOME_FILE,
				'command: "rokit add ldgerrits/rogen@2.0.0-rc.3" },\nnpm: { command: "npm i @ldgerrits/rogen@next" },\n'
			);
			write(
				INSTALL_FILE,
				'npm i @ldgerrits/rogen@next\nrogen = "ldgerrits/rogen@2.0.0"\n'
			);

			syncVersion(root, "2.0.0");

			expect(read(README)).toBe(
				'<img alt="npm version" src="https://img.shields.io/npm/v/@ldgerrits/rogen/latest?style=flat-square&label=npm" />\nnpm i @ldgerrits/rogen\nrokit add ldgerrits/rogen@2.0.0\n'
			);
			expect(read(HOME_FILE)).toBe(
				'command: "rokit add ldgerrits/rogen@2.0.0" },\nnpm: { command: "npm i @ldgerrits/rogen" },\n'
			);
			expect(read(INSTALL_FILE)).toContain("npm i @ldgerrits/rogen\n");
		});

		it("should keep the badge and the npm installs on next for a pre-release", () => {
			const text =
				'<img alt="Release candidate" src="https://img.shields.io/npm/v/@ldgerrits/rogen/next?style=flat-square&label=rc" />\nnpm i @ldgerrits/rogen@next\nrokit add ldgerrits/rogen@2.0.0-rc.3\n';
			write(README, text);

			syncVersion(root, "2.0.0-rc.4");

			expect(read(README)).toBe(text.replace("rc.3", "rc.4"));
		});

		it("should report no files when they already name the version", () => {
			expect(syncVersion(root, "2.0.0")).toEqual([]);
		});

		it("should throw when a file no longer names a version", () => {
			write(INSTALL_FILE, "rokit add ldgerrits/rogen\n");
			expect(() => syncVersion(root, "2.1.0")).toThrow(INSTALL_FILE);
		});

		it("should throw for a pre-release when a file it leaves alone no longer names a version", () => {
			write(INSTALL_FILE, "rokit add ldgerrits/rogen\n");
			expect(() => syncVersion(root, "2.1.0-beta.1")).toThrow(
				INSTALL_FILE
			);
		});
	});

	describe("VERSIONED_FILES", () => {
		it("should each still hold what a stable release rewrites while it names a pre-release", () => {
			for (const file of VERSIONED_FILES) {
				const text = fs.readFileSync(
					path.join(REPO_ROOT, file.path),
					"utf8"
				);
				const prerelease = [...text.matchAll(file.pattern)].some(
					(match) => match[2].includes("-")
				);
				for (const [from] of prerelease ? (file.stableOnly ?? []) : [])
					expect(text).toMatch(from);
			}
		});

		it("should each still name a version in the repo", () => {
			for (const file of VERSIONED_FILES)
				expect(
					fs.readFileSync(path.join(REPO_ROOT, file.path), "utf8")
				).toMatch(file.pattern);
		});
	});
});
