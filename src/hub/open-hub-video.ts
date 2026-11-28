// Organic Hub entry: turn a Hub video (or a plain list of clip URLs) into an OpenCut
// project: 1080x1920, every clip imported and laid out back to back on the main track.
import { EditorCore } from "@/core";
import { processMediaAssets } from "@/media/processing";
import type { MediaAsset } from "@/media/types";
import { storageService } from "@/services/storage/service";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { DEFAULT_NEW_ELEMENT_DURATION } from "@/timeline/creation";
import { addMediaTime, mediaTimeFromSeconds, ZERO_MEDIA_TIME } from "@/wasm";

export interface HubClip {
	id: number | string;
	name: string;
	url: string;
	kind?: string;
	durationS?: number;
}

export interface HubVideo {
	/** key for the videoId -> projectId map */
	key: string;
	title: string;
	projectName: string;
	/** picked clips: go on the timeline */
	clips: HubClip[];
	/** every clip of the product: media panel only, loaded in the background */
	productClips: HubClip[];
	/** Duplicate / variation in the Hub: keys of the videos it was copied from, nearest first
	 * (the nearest one with a timeline in this browser gets copied) */
	copyOfKeys?: string[];
}

const PROJECT_MAP_KEY = "organic-hub-editor:projects";
const HUB_CANVAS = { width: 1080, height: 1920 };

type ProjectMap = Record<string, { projectId: string }>;

function readProjectMap(): ProjectMap {
	try {
		return JSON.parse(localStorage.getItem(PROJECT_MAP_KEY) ?? "{}") as ProjectMap;
	} catch {
		return {};
	}
}

function writeProjectMap(map: ProjectMap): void {
	localStorage.setItem(PROJECT_MAP_KEY, JSON.stringify(map));
}

/** Media files are named "clip <id> - <name>.mp4" so we can tell which Hub clips a project already has. */
function clipFileName(clip: HubClip, index: number): string {
	const base = (clip.name || `clip-${index + 1}`).replace(/\.[a-z0-9]{2,4}$/i, "");
	const safe = base.replace(/[\\/:*?"<>|]+/g, "-").slice(0, 80);
	return `clip ${clip.id} - ${safe}.mp4`;
}

export function clipIdFromAssetName(name: string): string | null {
	const match = /^clip (\S+) - /.exec(name);
	return match ? match[1] : null;
}

export async function fetchHubVideo({ videoId }: { videoId: string }): Promise<HubVideo> {
	const response = await fetch(`/api/editor/video/${encodeURIComponent(videoId)}`, {
		credentials: "include",
		headers: { accept: "application/json" },
	});
	if (response.status === 401 || response.status === 403) {
		throw new Error("You're not signed in to Organic Hub (or can't open this video).");
	}
	if (!response.ok) {
		throw new Error(`Couldn't load video #${videoId} from the Hub (HTTP ${response.status}).`);
	}
	const data = (await response.json()) as {
		id: number;
		title?: string;
		productName?: string;
		clips?: HubClip[];
		productClips?: HubClip[];
		duplicateOf?: number | null;
		copyOf?: number[];
	};
	const title = data.title ?? "";
	return {
		key: `video:${data.id ?? videoId}`,
		title,
		projectName: `#${data.id ?? videoId} ${title}`.trim(),
		clips: data.clips ?? [],
		productClips: data.productClips ?? [],
		copyOfKeys: (data.copyOf ?? (data.duplicateOf != null ? [data.duplicateOf] : [])).map(
			(id) => `video:${id}`,
		),
	};
}

function clipsFromUrlList(param: string | null, prefix: string): HubClip[] {
	return (param ?? "")
		.split(",")
		.map((u) => u.trim())
		.filter(Boolean)
		.map((url, index) => {
			const last = decodeURIComponent(url.split("?")[0].split("/").pop() ?? "");
			return { id: `${prefix}${index + 1}`, name: last || `clip ${index + 1}`, url };
		});
}

/** Local testing without the Hub: ?clips=<urls>&product=<urls>&title=... */
export function hubVideoFromClipUrls({
	clipsParam,
	productParam,
	title,
}: {
	clipsParam: string;
	productParam?: string | null;
	title: string | null;
}): HubVideo {
	const clips = clipsFromUrlList(clipsParam, "u");
	const urls = clips.map((clip) => clip.url);
	const name = title?.trim() || "Clips";
	return {
		key: `clips:${name}:${urls.join(",")}`,
		title: name,
		projectName: name,
		clips,
		productClips: clipsFromUrlList(productParam ?? null, "p"),
	};
}

export async function downloadClip({
	clip,
	index,
}: {
	clip: HubClip;
	index: number;
}): Promise<File> {
	// Same-origin /media/... links redirect to a signed Blob URL; default credentials
	// (same-origin) sends the Hub cookie on the first hop only.
	const response = await fetch(clip.url);
	if (!response.ok) {
		throw new Error(`Couldn't download "${clip.name}" (HTTP ${response.status}).`);
	}
	const blob = await response.blob();
	const type = blob.type && /^(video|image|audio)\//.test(blob.type) ? blob.type : "video/mp4";
	return new File([blob], clipFileName(clip, index), { type });
}

async function importClips({
	editor,
	projectId,
	clips,
	onStatus,
}: {
	editor: EditorCore;
	projectId: string;
	clips: { clip: HubClip; index: number }[];
	onStatus: (status: string) => void;
}): Promise<MediaAsset[]> {
	const added: MediaAsset[] = [];
	for (let i = 0; i < clips.length; i++) {
		const { clip, index } = clips[i];
		onStatus(`Downloading clip ${i + 1} of ${clips.length}: ${clip.name}`);
		const file = await downloadClip({ clip, index });
		onStatus(`Importing clip ${i + 1} of ${clips.length}: ${clip.name}`);
		const [processed] = await processMediaAssets({ files: [file] });
		if (!processed) {
			throw new Error(`Couldn't import "${clip.name}".`);
		}
		const asset = await editor.media.addMediaAsset({ projectId, asset: processed });
		if (!asset) {
			throw new Error(`Couldn't save "${clip.name}" (browser storage full?).`);
		}
		added.push(asset);
	}
	return added;
}

/**
 * Opens (or creates) the project for this Hub video and returns its project id.
 */
export async function openHubVideo({
	video,
	onStatus,
}: {
	video: HubVideo;
	onStatus: (status: string) => void;
}): Promise<string> {
	const editor = EditorCore.getInstance();
	const map = readProjectMap();
	const existingId = map[video.key]?.projectId;
	const isStored = async (id: string | undefined) =>
		!!id && !!(await storageService.loadProject({ id }).catch(() => null));
	// nothing on any track (a variation / duplicate opened before it could copy the original)
	const isEmpty = async (id: string | undefined) => {
		if (!id) return true;
		const stored = await storageService.loadProject({ id }).catch(() => null);
		return !stored?.project.scenes.some(
			(scene) =>
				scene.tracks.main.elements.length > 0 ||
				scene.tracks.overlay.some((t) => t.elements.length > 0) ||
				scene.tracks.audio.some((t) => t.elements.length > 0),
		);
	};
	let sourceId: string | undefined;
	for (const key of video.copyOfKeys ?? []) {
		const id = map[key]?.projectId;
		if (id && (await isStored(id)) && !(await isEmpty(id))) {
			sourceId = id;
			break;
		}
	}
	const canCopySource = !!sourceId;

	const openExisting = async (projectId: string) => {
		await editor.project.loadProject({ id: projectId });
		const haveIds = new Set(
			editor.media
				.getAssets()
				.map((asset) => clipIdFromAssetName(asset.name))
				.filter((id): id is string => id !== null),
		);
		// New clips in the Hub: media panel only (timeline untouched), in the background.
		setPendingClips({
			projectId,
			clips: uniqueClips([...video.clips, ...video.productClips]).filter(
				(clip) => !haveIds.has(String(clip.id)),
			),
		});
		return projectId;
	};

	if ((await isStored(existingId)) && !(canCopySource && (await isEmpty(existingId)))) {
		onStatus("Opening your project...");
		return openExisting(existingId as string);
	}

	// A Hub "Duplicate" opened for the first time: copy the original video's project
	// (timeline, trims, captions, media) when it's in this browser; otherwise start from the clips.
	if (canCopySource) {
		onStatus("Copying the original video's project...");
		const [copyId] = await editor.project.duplicateProjects({ ids: [sourceId as string] });
		if (copyId) {
			await editor.project.renameProject({ id: copyId, name: video.projectName });
			writeProjectMap({ ...readProjectMap(), [video.key]: { projectId: copyId } });
			return openExisting(copyId);
		}
	}

	onStatus("Creating project...");
	const projectId = await editor.project.createNewProject({ name: video.projectName });
	const assets = await importClips({
		editor,
		projectId,
		clips: video.clips.map((clip, index) => ({ clip, index })),
		onStatus,
	});

	onStatus("Placing clips on the timeline...");
	const mainTrackId = editor.scenes.getActiveScene().tracks.main.id;
	let startTime = ZERO_MEDIA_TIME;
	for (const asset of assets) {
		const duration =
			asset.duration != null
				? mediaTimeFromSeconds({ seconds: asset.duration })
				: DEFAULT_NEW_ELEMENT_DURATION;
		const element = buildElementFromMedia({
			mediaId: asset.id,
			mediaType: asset.type,
			name: asset.name,
			duration,
			startTime,
		});
		editor.timeline.insertElement({
			element,
			placement: { mode: "explicit", trackId: mainTrackId },
		});
		startTime = addMediaTime({ a: startTime, b: duration });
	}

	// Set 9:16 AFTER placing clips: OpenCut resizes the canvas to the first clip it gets.
	await editor.project.updateSettings({
		settings: {
			canvasSize: HUB_CANVAS,
			canvasSizeMode: "preset",
		},
		pushHistory: false,
	});

	await editor.project.saveCurrentProject();
	writeProjectMap({ ...readProjectMap(), [video.key]: { projectId } });
	const pickedIds = new Set(video.clips.map((clip) => String(clip.id)));
	setPendingClips({
		projectId,
		clips: uniqueClips(video.productClips).filter(
			(clip) => !pickedIds.has(String(clip.id)),
		),
	});
	return projectId;
}

function uniqueClips(clips: HubClip[]): HubClip[] {
	const seen = new Set<string>();
	return clips.filter((clip) => {
		const id = String(clip.id);
		if (seen.has(id)) return false;
		seen.add(id);
		return true;
	});
}

/* ---- background import of the rest of the product clips (runs on the editor page) ---- */

const PENDING_KEY = (projectId: string) => `organic-hub-editor:pending:${projectId}`;

export function setPendingClips({
	projectId,
	clips,
}: {
	projectId: string;
	clips: HubClip[];
}): void {
	if (clips.length === 0) {
		sessionStorage.removeItem(PENDING_KEY(projectId));
		return;
	}
	sessionStorage.setItem(PENDING_KEY(projectId), JSON.stringify(clips));
}

export function getPendingClips({ projectId }: { projectId: string }): HubClip[] {
	try {
		return JSON.parse(sessionStorage.getItem(PENDING_KEY(projectId)) ?? "[]") as HubClip[];
	} catch {
		return [];
	}
}

/**
 * Downloads clips (3 at a time) and adds them to the project's media, one by one.
 * Stops when `shouldStop()` turns true (user left the project).
 */
export async function importPendingClips({
	projectId,
	onProgress,
	shouldStop,
}: {
	projectId: string;
	onProgress: (done: number, total: number, failed: number) => void;
	shouldStop: () => boolean;
}): Promise<{ added: number; failed: number }> {
	const editor = EditorCore.getInstance();
	const have = () =>
		new Set(
			editor.media
				.getAssets()
				.map((asset) => clipIdFromAssetName(asset.name))
				.filter((id): id is string => id !== null),
		);
	const queue = getPendingClips({ projectId }).filter((clip) => !have().has(String(clip.id)));
	const total = queue.length;
	let done = 0;
	let failed = 0;
	let added = 0;
	if (total === 0) {
		setPendingClips({ projectId, clips: [] });
		return { added, failed };
	}
	onProgress(0, total, 0);

	const remaining = new Map(queue.map((clip) => [String(clip.id), clip]));
	const downloads = queue.map((clip, index) => ({ clip, index, file: null as Promise<File> | null }));
	const CONCURRENCY = 3;
	const start = (i: number) => {
		const item = downloads[i];
		if (item && !item.file) {
			item.file = downloadClip({ clip: item.clip, index: item.index });
			item.file.catch(() => undefined);
		}
	};
	for (let i = 0; i < CONCURRENCY; i++) start(i);

	for (let i = 0; i < downloads.length; i++) {
		if (shouldStop()) break;
		start(i);
		const { clip } = downloads[i];
		try {
			const file = await (downloads[i].file as Promise<File>);
			start(i + CONCURRENCY);
			if (shouldStop()) break;
			if (!have().has(String(clip.id))) {
				const [processed] = await processMediaAssets({ files: [file] });
				if (shouldStop()) break;
				if (!processed) throw new Error("could not process");
				const asset = await editor.media.addMediaAsset({ projectId, asset: processed });
				if (!asset) throw new Error("could not save");
				added++;
			}
			remaining.delete(String(clip.id));
		} catch (error) {
			console.error(`Background import failed for clip ${clip.id}`, error);
			start(i + CONCURRENCY);
			failed++;
			remaining.delete(String(clip.id));
		}
		done++;
		setPendingClips({ projectId, clips: [...remaining.values()] });
		onProgress(done, total, failed);
	}
	return { added, failed };
}
