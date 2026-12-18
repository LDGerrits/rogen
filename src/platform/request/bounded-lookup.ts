import dns from "dns";
import net from "net";

/**
 * Node's own lookup hands the name to the system resolver, which can't be
 * cancelled: with a DNS server that never answers, it keeps the process alive
 * for ten seconds after the request that wanted it gave up. A resolver of
 * Node's own stops waiting at the timeout, so the process can end.
 */
export function boundedLookup(
	timeout: number,
	servers: readonly string[]
): net.LookupFunction {
	return (hostname, options, callback) => {
		if (net.isIP(hostname)) return dns.lookup(hostname, options, callback);
		const resolver = new dns.Resolver({ timeout, tries: 1 });
		resolver.setServers([...servers]);
		resolver.resolve4(hostname, (error, addresses) => {
			if (error?.code === dns.TIMEOUT) return callback(error, "", 4);
			if (error) return dns.lookup(hostname, options, callback);
			if (options.all)
				return callback(
					null,
					addresses.map((address) => ({ address, family: 4 }))
				);
			callback(null, addresses[0], 4);
		});
	};
}
