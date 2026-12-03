// Organic Hub: renders scheduled videos without anyone opening the editor.
// The Hub mounts /editor/render in a hidden frame when its queue has work. This takes jobs one by one
// (POST /api/schedule/render), loads the video's saved timeline from the Hub into a throwaway project,
// exports it with the editor's own export code (same result as the Export button), uploads the MP4 to
// Finished videos and reports back. Progress goes to the Hub page (postMessage) and the server (heartbeat).
import { upload } from "@vercel/blob/client";
import { mediaTimeToSeconds } from "opencut-wasm";
import { EditorCore } from "@/core";
import { DEFAULT_EXPORT_OPTIONS } from "@/export/defaults";
import { downloadMissingMedia, fetchHubVideo } from "@/hub/open-hub-video";
import { keyForVideo, readProjectMap } from "@/hub/project-map";
import {
	initializeGpuRenderer,
	isGpuAvailable,
} from "@/services/renderer/gpu-renderer";
import { storageService } from "@/services/storage/service";
import { generateUUID } from "@/utils/id";

type Job = {
	id: number;
	videoId: number;
	lang: string;
	productId: string;
	title: string;
	left: number;
};

const HEARTBEAT_MS = 5000;

function tell(message: Record<string, unknown>): void {
	if (window.parent === window) return;
	window.parent.postMessage({ type: "hub-render", ...message }, window.location.origin);
}

async function report(jobId: number, body: Record<string, unknown>): Promise<Response | null> {
	return fetch(`/api/schedule/render/${jobId}`, {
		method: "PATCH",
		credentials: "include",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	}).catch(() => null);
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", buffer);
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Media this browser already has for the video (someone edited it here): copy instead of downloading. */
async function copyLocalMedia({
	videoId,
	lang,
	projectId,
	mediaIds,
}: {
	videoId: number;
	lang: string;
	projectId: string;
	mediaIds: string[];
}): Promise<void> {
	const map = readProjectMap();
	const sources = [...new Set([map[keyForVideo(videoId, lang)]?.projectId, map[keyForVideo(videoId)]?.projectId])].filter(
		(id): id is string => !!id,
	);
	for (const id of mediaIds) {
		for (const source of sources) {
			const have = await storageService.loadMediaAsset({ projectId: source, id }).catch(() => null);
			if (!have) continue;
			if (have.url) URL.revokeObjectURL(have.url);
			const saved = await storageService
				.saveMediaAsset({ projectId, mediaAsset: have })
				.then(() => true)
				.catch(() => false);
			if (saved) break;
		}
	}
}

async function renderJob(job: Job): Promise<void> {
	const editor = EditorCore.getInstance();
	let progress = 0;
	let takenOver = false;
	const say = () =>
		tell({ state: "progress", videoId: job.videoId, lang: job.lang, title: job.title, progress, left: job.left });
	tell({ state: "start", videoId: job.videoId, lang: job.lang, title: job.title, progress: 0, left: job.left });

	// keeps the job ours; a 409 means another browser took it over (this one stalled)
	const heartbeat = setInterval(async () => {
		const res = await report(job.id, { progress });
		if (res?.status === 409) takenOver = true;
	}, HEARTBEAT_MS);

	const projectId = generateUUID();
	try {
		const video = await fetchHubVideo({ videoId: String(job.videoId), lang: job.lang });
		const saved = video.saved?.data;
		if (!saved?.project) throw new Error("This video has no timeline saved in the Hub.");
		await storageService.importSerializedProject({
			project: {
				...saved.project,
				metadata: {
					...saved.project.metadata,
					id: projectId,
					name: `Render ${video.projectName}`,
					updatedAt: new Date().toISOString(),
				},
			},
		});
		await copyLocalMedia({ videoId: job.videoId, lang: job.lang, projectId, mediaIds: saved.media.map((m) => m.id) });
		const missing = await downloadMissingMedia({ video, media: saved.media, projectId, onStatus: () => undefined });
		if (missing > 0) throw new Error(`${missing} file(s) of the timeline couldn't be downloaded.`);

		await editor.project.loadProject({ id: projectId });
		let lastSaid = 0;
		const result = await editor.renderer.exportProject({
			options: DEFAULT_EXPORT_OPTIONS,
			onProgress: ({ progress: p }) => {
				progress = p * 0.95; // the last 5% = upload
				if (Date.now() - lastSaid > 400) {
					lastSaid = Date.now();
					say();
				}
			},
			onCancel: () => takenOver,
		});
		if (takenOver) throw new Error("taken over");
		if (!result.success || !result.buffer) throw new Error(result.error ?? "The export didn't produce a file.");

		const durationS = mediaTimeToSeconds({ time: editor.timeline.getTotalDuration() });
		const sha256 = await sha256Hex(result.buffer);
		const pathname = `media/finished/${job.productId}/${sha256}.mp4`;
		const blob = new Blob([result.buffer], { type: "video/mp4" });
		await upload(pathname, blob, {
			access: "private",
			handleUploadUrl: "/api/blob-upload",
			contentType: "video/mp4",
			multipart: blob.size > 20 * 1024 * 1024,
		});
		const done = await report(job.id, { done: { url: `/${pathname}`, sha256, sizeBytes: blob.size, durationS } });
		if (!done?.ok) throw new Error(`The Hub didn't take the file (HTTP ${done?.status ?? "offline"}).`);
		progress = 1;
		say();
	} finally {
		clearInterval(heartbeat);
		editor.save.pause(); // the throwaway project is never saved (the next load resumes saving)
		editor.project.closeProject();
		await editor.project.deleteProjects({ ids: [projectId] }).catch(() => undefined);
	}
}

let running = false;

/** Takes and renders jobs until the queue is empty, then tells the Hub page it's idle. */
export async function runRenderQueue(onStatus: (status: string) => void): Promise<void> {
	if (running) return;
	running = true;
	try {
		await initializeGpuRenderer();
		EditorCore.getInstance().renderer.setDegraded(!isGpuAvailable());
		for (;;) {
			const res = await fetch("/api/schedule/render", { method: "POST", credentials: "include" }).catch(() => null);
			if (!res?.ok) break;
			const { job } = (await res.json()) as { job: Job | null };
			if (!job) break;
			onStatus(`Rendering #${job.videoId} ${job.lang.toUpperCase()}…`);
			try {
				await renderJob(job);
				tell({ state: "done", videoId: job.videoId, lang: job.lang });
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				console.error(`Render of #${job.videoId} ${job.lang} failed`, error);
				if (message !== "taken over") await report(job.id, { error: message });
				tell({ state: "error", videoId: job.videoId, lang: job.lang, error: message });
			}
		}
	} finally {
		running = false;
		onStatus("Nothing left to render.");
		tell({ state: "idle" });
	}
}
