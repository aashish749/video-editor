import type { Metadata } from "next";

export const baseMetaData: Metadata = {
	title: "Organic Hub Editor",
	description: "Video editor for the Organic Hub team (based on OpenCut, MIT).",
	robots: { index: false, follow: false },
	icons: { icon: [{ url: "/editor/favicon.ico" }] },
};
