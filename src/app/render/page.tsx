"use client";

// Organic Hub: /editor/render. Opened by the Hub in a hidden frame to render scheduled videos
// (see src/hub/render-queue.ts). Opening it directly works too: it renders whatever is waiting.
import { useEffect, useState } from "react";
import { runRenderQueue } from "@/hub/render-queue";

export default function RenderPage() {
	const [status, setStatus] = useState("Starting…");
	useEffect(() => {
		void runRenderQueue(setStatus);
	}, []);
	return <p className="text-muted-foreground p-4 text-sm">{status}</p>;
}
