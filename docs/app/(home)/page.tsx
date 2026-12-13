import { Agents } from "@/components/home/agents";
import { Cta } from "@/components/home/cta";
import { Faq } from "@/components/home/faq";
import { Features } from "@/components/home/features";
import { Footer } from "@/components/home/footer";
import { Hero } from "@/components/home/hero";
import { Places } from "@/components/home/places";
import { Reveals } from "@/components/home/reveals";
import { Routing } from "@/components/home/routing";
import { Testimonials } from "@/components/home/testimonials";
import type { Metadata } from "next";
import { AGENTS, FAQ, INSTALLS, plain, WHY } from "@/components/home/copy";
import { siteDescription, siteUrl, socials } from "@/lib/shared";

const jsonLd = [
	{
		"@context": "https://schema.org",
		"@type": "SoftwareApplication",
		name: "Rogen",
		description: siteDescription,
		url: siteUrl,
		applicationCategory: "DeveloperApplication",
		applicationSubCategory: "Roblox development tool",
		operatingSystem: "Windows, macOS, Linux",
		softwareVersion: INSTALLS.rokit.command.split("@").pop(),
		license: "https://opensource.org/licenses/MIT",
		isAccessibleForFree: true,
		offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
		featureList: [...WHY.items, ...AGENTS.items].map(
			(item) => `${item.title}: ${plain(item.text)}`
		),
		softwareHelp: `${siteUrl}/docs/v2`,
		sameAs: [socials.github, socials.devforum],
	},
	{
		"@context": "https://schema.org",
		"@type": "FAQPage",
		mainEntity: FAQ.items.map(([question, answer]) => ({
			"@type": "Question",
			name: question,
			acceptedAnswer: { "@type": "Answer", text: plain(answer) },
		})),
	},
];

export const metadata: Metadata = {
	alternates: {
		canonical: "/",
		types: {
			"text/markdown": "/index.md",
			"text/plain": "/llms.txt",
		},
	},
};

export default function HomePage() {
	return (
		<>
			<script
				type="application/ld+json"
				dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
			/>
			<main>
				<Hero />
				<Features />
				<div className="dz ide-dark">
					<Routing />
					<Agents />
				</div>
				<Places />
				<Testimonials />
				<Faq />
				<Cta />
			</main>
			<Footer />
			<Reveals />
		</>
	);
}
