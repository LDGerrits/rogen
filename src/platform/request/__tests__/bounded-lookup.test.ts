import dgram from "dgram";
import dns from "dns";
import { AddressInfo } from "net";
import { boundedLookup } from "../bounded-lookup.js";

describe("boundedLookup", () => {
	let server: dgram.Socket;
	let servers: string[];
	let reply: (query: Buffer) => Buffer | undefined;

	beforeEach(async () => {
		reply = () => undefined;
		server = dgram.createSocket("udp4");
		server.on("message", (query, remote) => {
			const answer = reply(query);
			if (answer) server.send(answer, remote.port, remote.address);
		});
		await new Promise<void>((resolve) =>
			server.bind(0, "127.0.0.1", resolve)
		);
		servers = [`127.0.0.1:${(server.address() as AddressInfo).port}`];
	});

	afterEach(() => {
		server.close();
	});

	const answerOf = (query: Buffer, code: number, address?: number[]) => {
		const header = Buffer.from(query.subarray(0, 12));
		header.writeUInt16BE(0x8180 | code, 2);
		header.writeUInt16BE(address ? 1 : 0, 6);
		const question = query.subarray(12);
		const record = address
			? Buffer.from([
					0xc0,
					0x0c,
					0,
					1,
					0,
					1,
					0,
					0,
					0,
					60,
					0,
					4,
					...address,
				])
			: Buffer.alloc(0);
		return Buffer.concat([header, question, record]);
	};

	const lookup = (hostname: string, all: boolean, timeout = 1_000) =>
		new Promise<{ error: unknown; address: unknown }>((resolve) =>
			boundedLookup(timeout, servers)(
				hostname,
				{ all },
				(error, address) => resolve({ error, address })
			)
		);

	it("should give up at the timeout when the server never answers", async () => {
		const started = Date.now();

		const { error } = await lookup("silent.example", false, 300);

		expect((error as NodeJS.ErrnoException).code).toBe(dns.TIMEOUT);
		expect(Date.now() - started).toBeLessThan(2_000);
	});

	it("should answer the address the server gives", async () => {
		reply = (query) => answerOf(query, 0, [10, 1, 2, 3]);

		expect(await lookup("game.example", false)).toEqual({
			error: null,
			address: "10.1.2.3",
		});
	});

	it("should answer every address when asked for all", async () => {
		reply = (query) => answerOf(query, 0, [10, 1, 2, 3]);

		expect(await lookup("game.example", true)).toEqual({
			error: null,
			address: [{ address: "10.1.2.3", family: 4 }],
		});
	});

	it("should ask the system for a name the server doesn't know", async () => {
		reply = (query) => answerOf(query, 3);

		const { error, address } = await lookup("localhost", false);

		expect(error).toBeNull();
		expect(typeof address).toBe("string");
	});

	it("should hand an address that is already one to the system", async () => {
		expect(await lookup("127.0.0.1", false)).toEqual({
			error: null,
			address: "127.0.0.1",
		});
	});
});
