// Organic Hub: every Hub video's timeline is saved to the Hub (a moment after each change), so anyone
// who opens the video, on any computer, gets the same timeline. Last save wins.
// Media isn't uploaded again: Hub clips / shared music are referenced by id; only files someone added
// themselves are uploaded once (media/editor-files/<assetId>.<ext>).
import { upload } from "@vercel/blob/client";
import { toast } from "sonner";
import type { MediaAsset } from "@/media/types";
import { storageService } from "@/services/storage/service";
import type { SerializedProject } from "@/services/storage/types";
import {
	keyForProject,
	langFromKey,
	readProjectMap,
	videoIdFromKey,
	writeProjectMap,
} from "@/hub/project-map";

export type HubMediaSource =
	| { kind: "clip"; clipId: string }
	| { kind: "music"; trackId: string }
	| { kind: "file"; url: string };

export interface HubMediaEntry {
	id: string;
	name: string;
	type: string;
	source: HubMediaSource;
}

export interface HubSavedProject {
	project: SerializedProject;
	media: HubMediaEntry[];
}

const FILES_KEY = "organic-hub-editor:files"; // assetId -> /media/editor-files/<assetId>.<ext>
const SAVE_DELAY_MS = 1500;
const FILE_EXT = /^(mp4|mov|webm|mp3|m4a|aac|wav|ogg|png|jpg|jpeg|webp|gif)$/;
const MIME_EXT: Record<string, string> = {
	"video/mp4": "mp4",
	"video/quicktime": "mov",
	"video/webm": "webm",
	"audio/mpeg": "mp3",
	"audio/mp4": "m4a",
	"audio/x-m4a": "m4a",
	"audio/aac": "aac",
	"audio/wav": "wav",
	"audio/x-wav": "wav",
	"audio/ogg": "ogg",
	"image/png": "png",
	"image/jpeg": "jpg",
	"image/webp": "webp",
	"image/gif": "gif",
};

const timers = new Map<string, ReturnType<typeof setTimeout>>();
const running = new Map<string, Promise<void>>();
const again = new Set<string>();
let lastErrorToast = 0;

function readFiles(): Record<string, string> {
	try {
		return JSON.parse(localStorage.getItem(FILES_KEY) ?? "{}") as Record<string, string>;
	} catch {
		return {};
	}
}

/** Called after every local save of a project: saves it to the Hub shortly after (Hub videos only). */
export function scheduleHubSync(projectId: string): void {
	if (!videoIdFromKey(keyForProject(projectId))) return;
	const existing = timers.get(projectId);
	if (existing) clearTimeout(existing);
	timers.set(
		projectId,
		setTimeout(() => {
			timers.delete(projectId);
			void pushToHub(projectId);
		}, SAVE_DELAY_MS),
	);
}

/** Save everything that's waiting right now (tab hidden / closing, or before translating). */
export function flushHubSync(): Promise<void> {
	const waits: Promise<void>[] = [...running.values()];
	for (const [projectId, timer] of timers) {
		clearTimeout(timer);
		timers.delete(projectId);
		waits.push(pushToHub(projectId));
	}
	return Promise.all(waits).then(() => undefined);
}

if (typeof document !== "undefined") {
	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState === "hidden") void flushHubSync();
	});
}

/** Every media id the timeline uses. */
export function usedMediaIds(project: SerializedProject): Set<string> {
	const ids = new Set<string>();
	for (const scene of project.scenes ?? []) {
		const t = scene.tracks;
		for (const track of [t.main, ...(t.overlay ?? []), ...(t.audio ?? [])]) {
			for (const element of track?.elements ?? []) {
				const mediaId = (element as unknown as { mediaId?: string }).mediaId;
				if (mediaId) ids.add(mediaId);
			}
		}
	}
	return ids;
}

const EXT_MIME: Record<string, string> = {
	...Object.fromEntries(Object.entries(MIME_EXT).map(([mime, ext]) => [ext, mime])),
	mp3: "audio/mpeg",
	jpeg: "image/jpeg",
};
const TYPE_EXT: Record<string, string> = { video: "mp4", audio: "mp3", image: "png" };

// A file read back from browser storage (OPFS) is named after its asset id and has no type,
// so the extension comes from the asset's own name (e.g. "hf_….mp4"), else its file, else its kind.
function extensionOf(asset: MediaAsset): string | null {
	for (const name of [asset.name, asset.file.name]) {
		const ext = /\.([a-z0-9]{2,4})$/i.exec(name ?? "")?.[1]?.toLowerCase();
		if (ext && FILE_EXT.test(ext)) return ext;
	}
	return MIME_EXT[asset.file.type] ?? TYPE_EXT[asset.type] ?? null;
}

async function sourceFor(asset: MediaAsset): Promise<HubMediaSource | null> {
	const clip = /^clip (\S+) - /.exec(asset.name);
	if (clip) return { kind: "clip", clipId: clip[1] };
	const music = /^music (\S+) - /.exec(asset.name);
	if (music) return { kind: "music", trackId: music[1] };
	const files = readFiles();
	if (files[asset.id]) return { kind: "file", url: files[asset.id] };
	const ext = extensionOf(asset);
	if (!ext || !/^[0-9a-f-]{36}$/.test(asset.id)) {
		console.warn("Not uploading an editor file the Hub can't store", asset.name);
		return null;
	}
	const pathname = `media/editor-files/${asset.id}.${ext}`;
	await upload(pathname, asset.file, {
		access: "private",
		handleUploadUrl: "/api/blob-upload",
		contentType: asset.file.type || EXT_MIME[ext] || undefined,
	});
	const url = `/${pathname}`;
	localStorage.setItem(FILES_KEY, JSON.stringify({ ...readFiles(), [asset.id]: url }));
	return { kind: "file", url };
}

/** The Hub's media list for each project as last opened, so a save never drops a clip this browser lacks. */
const knownHubMedia = new Map<string, Map<string, HubMediaEntry>>();

export function rememberHubMedia(projectId: string, media: HubMediaEntry[] | undefined): void {
	const known = knownHubMedia.get(projectId) ?? new Map<string, HubMediaEntry>();
	for (const entry of media ?? []) known.set(entry.id, entry);
	knownHubMedia.set(projectId, known);
}

async function pushToHub(projectId: string): Promise<void> {
	if (running.has(projectId)) {
		again.add(projectId);
		return;
	}
	const run = (async () => {
		const key = keyForProject(projectId);
		const videoId = videoIdFromKey(key);
		if (!key || !videoId) return;
		const stored = await storageService.exportSerializedProject({ id: projectId });
		if (!stored) return;
		// thumbnails are big data URLs and get rebuilt on open
		const project: SerializedProject = {
			...stored,
			metadata: { ...stored.metadata, thumbnail: undefined },
		};
		const media: HubMediaEntry[] = [];
		for (const id of usedMediaIds(project)) {
			const asset = await storageService.loadMediaAsset({ projectId, id });
			const source = asset ? await sourceFor(asset) : null;
			if (asset && source) media.push({ id, name: asset.name, type: asset.type, source });
			else {
				const known = knownHubMedia.get(projectId)?.get(id);
				if (known) media.push(known);
			}
		}
		const lang = langFromKey(key);
		const query = lang ? `?lang=${lang}` : "";
		const response = await fetch(`/api/editor/video/${videoId}/project${query}`, {
			method: "PUT",
			credentials: "include",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ data: { project, media } }),
		});
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		const { savedAt } = (await response.json()) as { savedAt: string };
		const map = readProjectMap();
		if (map[key]?.projectId === projectId) {
			map[key] = { ...map[key], syncedAt: savedAt };
			writeProjectMap(map);
		}
	})()
		.catch((error) => {
			console.error("Couldn't save the timeline to the Hub", error);
			if (Date.now() - lastErrorToast > 60_000) {
				lastErrorToast = Date.now();
				toast.error("Couldn't save the timeline to the Hub", {
					description: "It's saved in this browser; it will try again on the next change.",
				});
			}
		})
		.finally(() => {
			running.delete(projectId);
			if (again.delete(projectId)) void pushToHub(projectId);
		});
	running.set(projectId, run);
	await run;
}
