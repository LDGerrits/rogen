import { jest } from "@jest/globals";

jest.unstable_mockModule("../../../base/platform.js", () => ({
	isWindows: true,
	ignoresPathCase: true,
}));

const { PlainLogService } = await import("../plain-log-service.js");

describe("PlainLogService on Windows", () => {
	afterEach(() => {
		jest.restoreAllMocks();
	});

	it("should separate the parts of a line with a hyphen, which every console decodes", () => {
		const out: string[] = [];
		jest.spyOn(console, "info").mockImplementation((line) => {
			out.push(String(line));
		});

		new PlainLogService().result("default.project.json · unchanged");

		expect(out).toEqual(["default.project.json - unchanged"]);
	});
});
