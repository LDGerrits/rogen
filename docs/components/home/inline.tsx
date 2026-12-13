/** Renders text whose code sits between backticks, as in copy.ts. */
export function Inline({ text }: { text: string }) {
	return (
		<>
			{text
				.split(/`([^`]+)`/)
				.map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))}
		</>
	);
}
