import type { NextConfig } from "next";

const nextConfig: NextConfig = {
	// Served inside Organic Hub through a rewrite: everything lives under /editor.
	basePath: "/editor",
	compiler: {
		removeConsole: process.env.NODE_ENV === "production",
	},
	reactStrictMode: true,
	images: {
		unoptimized: true,
	},
};

export default nextConfig;
