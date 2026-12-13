import type { Metadata } from "next";
import { RootProvider } from "fumadocs-ui/provider/next";
import "./global.css";
import localFont from "next/font/local";
import { Analytics } from "@vercel/analytics/next";
import { DarkReaderSync } from "@/components/dark-reader";
import { appName, siteDescription, siteUrl } from "@/lib/shared";

const geistSans = localFont({
	src: "./fonts/geist.woff2",
	weight: "100 900",
	variable: "--font-geist-sans",
});

const geistMono = localFont({
	src: "./fonts/geist-mono.woff2",
	weight: "100 900",
	variable: "--font-geist-mono",
});

const studioSans = localFont({
	src: "./fonts/source-sans-3.woff2",
	weight: "200 900",
	variable: "--font-studio",
	preload: false,
});

const seti = localFont({
	src: "./fonts/seti.woff",
	variable: "--font-seti",
	preload: false,
});

export const metadata: Metadata = {
	metadataBase: new URL(siteUrl),
	title: {
		default: "Rogen - Each feature in one folder",
		template: "%s | Rogen",
	},
	description: siteDescription,
	openGraph: {
		siteName: appName,
		type: "website",
		url: siteUrl,
	},
};

export default function Layout({ children }: LayoutProps<"/">) {
	return (
		<html
			lang="en"
			className={`${geistSans.variable} ${geistMono.variable} ${studioSans.variable} ${seti.variable}`}
			suppressHydrationWarning
		>
			<body className="flex flex-col min-h-screen">
				<RootProvider>
					{children}
					<DarkReaderSync />
				</RootProvider>
				<Analytics />
			</body>
		</html>
	);
}
