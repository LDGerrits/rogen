export function groupBy<T, K>(
	items: Iterable<T>,
	keyOf: (item: T) => K
): Map<K, T[]>;
export function groupBy<T, K, V>(
	items: Iterable<T>,
	keyOf: (item: T) => K,
	valueOf: (item: T) => V
): Map<K, V[]>;
export function groupBy<T, K, V>(
	items: Iterable<T>,
	keyOf: (item: T) => K,
	valueOf: (item: T) => V = (item) => item as unknown as V
): Map<K, V[]> {
	const groups = new Map<K, V[]>();
	for (const item of items) {
		const key = keyOf(item);
		const group = groups.get(key);
		if (group) group.push(valueOf(item));
		else groups.set(key, [valueOf(item)]);
	}
	return groups;
}

export function compareByCodePoint(a: string, b: string): number {
	const shared = Math.min(a.length, b.length);
	for (let at = 0; at < shared; at++) {
		const first = a.charCodeAt(at);
		const second = b.charCodeAt(at);
		if (first !== second) {
			const difference = surrogatesLast(first) - surrogatesLast(second);
			return difference < 0 ? -1 : 1;
		}
	}
	return a.length < b.length ? -1 : a.length > b.length ? 1 : 0;
}

const SURROGATES_START = 0xd800;
const SURROGATES_END = 0xe000;
const PAST_BASIC_PLANE = 0x10000;

function surrogatesLast(unit: number): number {
	if (unit >= SURROGATES_END)
		return unit - (SURROGATES_END - SURROGATES_START);
	if (unit >= SURROGATES_START)
		return unit + (PAST_BASIC_PLANE - SURROGATES_END);
	return unit;
}
