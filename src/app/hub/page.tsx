"use client";

// Organic Hub entry: /editor/hub?video=<id>  (or ?clips=<url1>,<url2>&title=... for testing)
import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import {
	fetchHubVideo,
	hubVideoFromClipUrls,
	openHubVideo,
} from "@/hub/open-hub-video";

function HubEntry() {
	const router = useRouter();
	const searchParams = useSearchParams();
	const [status, setStatus] = useState("Loading video...");
	const [error, setError] = useState<string | null>(null);
	const started = useRef(false);

	useEffect(() => {
		if (started.current) return;
		started.current = true;

		const videoId = searchParams.get("video");
		const clipsParam = searchParams.get("clips");
		const title = searchParams.get("title");

		(async () => {
			try {
				const video = videoId
					? await fetchHubVideo({ videoId, lang: searchParams.get("lang") })
					: clipsParam
						? hubVideoFromClipUrls({
								clipsParam,
								productParam: searchParams.get("product"),
								title,
							})
						: null;
				if (!video) {
					throw new Error("Open this page from a video in Organic Hub (missing ?video=).");
				}
				const projectId = await openHubVideo({ video, onStatus: setStatus });
				setStatus("Opening editor...");
				router.replace(`/editor/${projectId}`);
			} catch (err) {
				console.error(err);
				setError(err instanceof Error ? err.message : String(err));
			}
		})();
	}, [router, searchParams]);

	return (
		<div className="bg-background flex h-screen w-screen items-center justify-center p-6">
			<div className="flex max-w-md flex-col items-center gap-4 text-center">
				{error ? (
					<>
						<p className="text-destructive text-sm">{error}</p>
						<button
							type="button"
							className="text-muted-foreground text-xs underline"
							onClick={() => window.location.reload()}
						>
							Try again
						</button>
					</>
				) : (
					<>
						<Loader2 className="text-muted-foreground size-8 animate-spin" />
						<p className="text-muted-foreground text-sm">{status}</p>
					</>
				)}
			</div>
		</div>
	);
}

export default function HubPage() {
	return (
		<Suspense fallback={null}>
			<HubEntry />
		</Suspense>
	);
}
