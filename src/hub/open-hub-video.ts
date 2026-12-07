// Organic Hub entry: turn a Hub video (or a plain list of clip URLs) into an OpenCut
// project: 1080x1920, every clip imported and laid out back to back on the main track.
import { EditorCore } from "@/core";
import { processMediaAssets } from "@/media/processing";
import type { MediaAsset } from "@/media/types";
import { storageService } from "@/services/storage/service";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { DEFAULT_NEW_ELEMENT_DURATION } from "@/timeline/creation";
import { addMediaTime, mediaTimeFromSeconds, ZERO_MEDIA_TIME } from "@/wasm";
import { generateUUID } from "@/utils/id";
import { toast } from "sonner";
import { keyForVideo, readProjectMap, writeProjectMap } from "@/hub/project-map";
import { rememberHubClipUrls } from "@/hub/clip-urls";
import {
	rememberHubMedia,
	scheduleHubSync,
	type HubMediaEntry,
	type HubSavedProject,
} from "@/hub/sync";

export interface HubClip {
	id: number | string;
	name: string;
	url: string;
	kind?: string;
	durationS?: number;
	/** changes when the Hub replaces the clip's file (the upscaled version) */
	version?: string;
	width?: number | null;
	height?: number | null;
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
	/** the timeline saved in the Hub (savedAt null = an original's, not saved for this video yet) */
	saved?: { data: HubSavedProject; savedAt: string | null } | null;
	/** which language version this is (en = the main video) */
	lang?: string;
}

export interface HubLanguage {
	code: string;
	short: string;
	name: string;
	main: boolean;
	exists: boolean;
	outdated: boolean;
}

const HUB_CANVAS = { width: 1080, height: 1920 };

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

/* ---- upscaled clips: the Hub replaces a raw clip's file (same clip number, same length);
   every project that has the old file gets the new one in place (same media id, so the
   timeline, trims and captions stay as they are). ---- */

const VERSIONS_KEY = "organic-hub-editor:clip-versions"; // "<projectId>:<mediaId>" -> Hub file version

function readVersions(): Record<string, string> {
	try {
		return JSON.parse(localStorage.getItem(VERSIONS_KEY) ?? "{}") as Record<string, string>;
	} catch {
		return {};
	}
}

/** Remember which Hub file version a project's media item was downloaded from. */
export function rememberClipVersion({
	projectId,
	mediaId,
	clip,
}: {
	projectId: string;
	mediaId: string;
	clip: HubClip | undefined;
}): void {
	if (!clip?.version) return;
	localStorage.setItem(
		VERSIONS_KEY,
		JSON.stringify({ ...readVersions(), [`${projectId}:${mediaId}`]: clip.version }),
	);
}

/**
 * Swaps the project's Hub clips whose file was replaced in the Hub (upscaled) for the new file.
 * Runs before the project is loaded. Returns how many were swapped.
 */
async function swapReplacedClips({
	projectId,
	clips,
	onStatus,
}: {
	projectId: string;
	clips: HubClip[];
	onStatus: (status: string) => void;
}): Promise<number> {
	const byId = new Map(clips.map((clip) => [String(clip.id), clip]));
	const versions = readVersions();
	const assets = await storageService.loadAllMediaAssets({ projectId }).catch(() => []);
	const stale: { assetId: string; assetName: string; clip: HubClip }[] = [];
	for (const asset of assets) {
		if (asset.url) URL.revokeObjectURL(asset.url);
		const clipId = clipIdFromAssetName(asset.name);
		const clip = clipId ? byId.get(clipId) : undefined;
		if (!clip?.version) continue;
		const known = versions[`${projectId}:${asset.id}`];
		// downloaded before versions were remembered: a different size = it's the old file
		const old = known
			? known !== clip.version
			: !!asset.width &&
				!!asset.height &&
				!!clip.width &&
				!!clip.height &&
				(asset.width !== clip.width || asset.height !== clip.height);
		if (old) stale.push({ assetId: asset.id, assetName: asset.name, clip });
		else if (!known) rememberClipVersion({ projectId, mediaId: asset.id, clip });
	}
	let swapped = 0;
	for (let i = 0; i < stale.length; i++) {
		const { assetId, assetName, clip } = stale[i];
		onStatus(`Swapping in the upscaled clip ${i + 1} of ${stale.length}: ${clip.name}`);
		try {
			const file = await downloadClip({ clip, index: 0 });
			const [processed] = await processMediaAssets({
				files: [new File([file], assetName, { type: file.type })],
			});
			if (!processed) throw new Error("could not read it");
			await storageService.saveMediaAsset({
				projectId,
				mediaAsset: { ...processed, id: assetId, name: assetName },
			});
			rememberClipVersion({ projectId, mediaId: assetId, clip });
			swapped++;
		} catch (error) {
			console.error(`Couldn't swap in the upscaled clip ${clip.id}`, error);
		}
	}
	return swapped;
}

export async function fetchHubVideo({
	videoId,
	lang,
}: {
	videoId: string;
	lang?: string | null;
}): Promise<HubVideo> {
	const query = lang && lang !== "en" ? `?lang=${encodeURIComponent(lang)}` : "";
	const response = await fetch(`/api/editor/video/${encodeURIComponent(videoId)}${query}`, {
		credentials: "include",
		headers: { accept: "application/json" },
	});
	if (response.status === 401 || response.status === 403) {
		throw new Error("You're not signed in to Organic Hub (or can't open this video).");
	}
	if (response.status === 404 && query) {
		throw new Error((await response.text()) || `No ${lang?.toUpperCase()} version of #${videoId} yet.`);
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
		saved?: { data: HubSavedProject; savedAt: string | null } | null;
		lang?: string;
	};
	const title = data.title ?? "";
	const isVersion = !!data.lang && data.lang !== "en";
	return {
		key: keyForVideo(data.id ?? videoId, data.lang),
		lang: data.lang ?? "en",
		title,
		projectName: `#${data.id ?? videoId} ${title}${isVersion ? ` · ${data.lang?.toUpperCase()}` : ""}`.trim(),
		clips: data.clips ?? [],
		productClips: data.productClips ?? [],
		saved: data.saved?.data?.project ? data.saved : null,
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
		rememberClipVersion({ projectId, mediaId: asset.id, clip });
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
	rememberHubClipUrls([...video.clips, ...video.productClips]);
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
		// timeline clips missing in this browser (e.g. refused by a full browser storage): fetch again
		const media = [
			...(video.saved?.data.media ?? []),
			...(await clipsOnTimelineByName({
				projectId,
				known: video.saved?.data.media ?? [],
			})),
		];
		rememberHubMedia(projectId, media);
		if (media.length) {
			await downloadMissingMedia({ video, media, projectId, onStatus });
		}
		const swapped = await swapReplacedClips({
			projectId,
			clips: uniqueClips([...video.clips, ...video.productClips]),
			onStatus,
		});
		if (swapped > 0) {
			toast.success(
				`${swapped} clip${swapped === 1 ? "" : "s"} swapped for the upscaled version`,
				{ description: "Same length, same place on the timeline." },
			);
		}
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

	// The Hub's saved timeline wins when it's newer than what this browser last loaded / saved
	// (someone else edited it), or when this browser has nothing (yet) for this video.
	const saved = video.saved;
	const localStored = await isStored(existingId);
	if (saved) {
		const synced = map[video.key]?.syncedAt;
		const hubIsNewer = saved.savedAt
			? !synced || new Date(saved.savedAt) > new Date(synced)
			: !localStored || (await isEmpty(existingId));
		if (!localStored || hubIsNewer) {
			const projectId = localStored ? (existingId as string) : generateUUID();
			await pullSavedProject({ video, saved: saved.data, projectId, onStatus });
			writeProjectMap({
				...readProjectMap(),
				[video.key]: { projectId, syncedAt: saved.savedAt ?? undefined },
			});
			onStatus("Opening the project...");
			const opened = await openExisting(projectId);
			if (!saved.savedAt) scheduleHubSync(projectId); // a copy's first save of its own
			return opened;
		}
	}

	if (localStored && !(canCopySource && (await isEmpty(existingId)))) {
		onStatus("Opening your project...");
		const opened = await openExisting(existingId as string);
		scheduleHubSync(opened); // edits made here while offline go up too
		return opened;
	}

	// A Hub "Duplicate" opened for the first time: copy the original video's project
	// (timeline, trims, captions, media) when it's in this browser; otherwise start from the clips.
	if (canCopySource) {
		onStatus("Copying the original video's project...");
		const [copyId] = await editor.project.duplicateProjects({ ids: [sourceId as string] });
		if (copyId) {
			await editor.project.renameProject({ id: copyId, name: video.projectName });
			writeProjectMap({ ...readProjectMap(), [video.key]: { projectId: copyId } });
			const opened = await openExisting(copyId);
			scheduleHubSync(opened);
			return opened;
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

	writeProjectMap({ ...readProjectMap(), [video.key]: { projectId } });
	await editor.project.saveCurrentProject(); // (also saves it to the Hub: the map entry exists now)
	const pickedIds = new Set(video.clips.map((clip) => String(clip.id)));
	setPendingClips({
		projectId,
		clips: uniqueClips(video.productClips).filter(
			(clip) => !pickedIds.has(String(clip.id)),
		),
	});
	return projectId;
}

/**
 * Puts the Hub's saved timeline into this browser as `projectId` and downloads the media it uses
 * that this browser doesn't have yet (Hub clips, shared music, files someone added).
 */
async function pullSavedProject({
	video,
	saved,
	projectId,
	onStatus,
}: {
	video: HubVideo;
	saved: HubSavedProject;
	projectId: string;
	onStatus: (status: string) => void;
}): Promise<void> {
	onStatus("Loading the saved timeline...");
	const now = new Date().toISOString();
	await storageService.importSerializedProject({
		project: {
			...saved.project,
			metadata: {
				...saved.project.metadata,
				id: projectId,
				name: video.projectName,
				updatedAt: now,
			},
		},
	});

	await downloadMissingMedia({ video, media: saved.media, projectId, onStatus });
}

/**
 * Timeline clips the Hub's media list doesn't know (an older save dropped them): recognise the
 * Hub clip from the element's name ("clip 89 - ...") so it can be downloaded again.
 */
async function clipsOnTimelineByName({
	projectId,
	known,
}: {
	projectId: string;
	known: HubMediaEntry[];
}): Promise<HubMediaEntry[]> {
	const stored = await storageService
		.exportSerializedProject({ id: projectId })
		.catch(() => null);
	if (!stored) return [];
	const knownIds = new Set(known.map((entry) => entry.id));
	const found = new Map<string, HubMediaEntry>();
	for (const scene of stored.scenes ?? []) {
		const t = scene.tracks;
		for (const track of [t.main, ...(t.overlay ?? []), ...(t.audio ?? [])]) {
			for (const element of track?.elements ?? []) {
				const { mediaId, name, type } = element as unknown as {
					mediaId?: string;
					name?: string;
					type?: string;
				};
				if (!mediaId || !name || knownIds.has(mediaId) || found.has(mediaId)) continue;
				const cleanName = name.replace(/( \((left|right)\))+$/, "");
				const clipId = clipIdFromAssetName(cleanName);
				if (!clipId) continue;
				found.set(mediaId, {
					id: mediaId,
					name: cleanName,
					type: type === "image" ? "image" : "video",
					source: { kind: "clip", clipId },
				});
			}
		}
	}
	return [...found.values()];
}

/**
 * Downloads the saved timeline's media that this browser doesn't have (never got it, or the
 * browser refused to store it). Same media id, so the timeline finds it again.
 */
export async function downloadMissingMedia({
	video,
	media,
	projectId,
	onStatus,
}: {
	video: HubVideo;
	media: HubSavedProject["media"];
	projectId: string;
	onStatus: (status: string) => void;
}): Promise<number> {
	const need: NonNullable<HubSavedProject["media"]> = [];
	for (const entry of media ?? []) {
		const have = await storageService
			.loadMediaAsset({ projectId, id: entry.id })
			.catch(() => null);
		if (!have) need.push(entry);
	}
	const hubClips = new Map(
		[...video.clips, ...video.productClips].map((clip) => [String(clip.id), clip]),
	);
	let music: Map<string, string> | null = null;
	let missing = 0;
	// a language version: the English project in this browser usually has the same files already
	const sibling =
		video.lang && video.lang !== "en"
			? readProjectMap()[video.key.replace(/:[a-z]{2}$/, "")]?.projectId
			: undefined;
	for (let i = 0; i < need.length; i++) {
		const entry = need[i];
		if (sibling) {
			const have = await storageService
				.loadMediaAsset({ projectId: sibling, id: entry.id })
				.catch(() => null);
			if (have) {
				if (have.url) URL.revokeObjectURL(have.url);
				onStatus(`Copying ${i + 1} of ${need.length}: ${entry.name}`);
				const saved = await storageService
					.saveMediaAsset({ projectId, mediaAsset: { ...have, id: entry.id, name: entry.name } })
					.then(() => true)
					.catch(() => false);
				if (saved) {
					if (entry.source.kind === "clip")
						rememberClipVersion({ projectId, mediaId: entry.id, clip: hubClips.get(entry.source.clipId) });
					continue;
				}
			}
		}
		onStatus(`Downloading ${i + 1} of ${need.length}: ${entry.name}`);
		try {
			let url: string | undefined;
			if (entry.source.kind === "clip") url = hubClips.get(entry.source.clipId)?.url;
			else if (entry.source.kind === "music") {
				music ??= await fetchMusicUrls();
				url = music.get(entry.source.trackId);
			} else url = entry.source.url;
			if (!url) throw new Error("not in the Hub any more");
			const response = await fetch(url);
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			const blob = await response.blob();
			const file = new File([blob], entry.name, { type: blob.type || undefined });
			const [processed] = await processMediaAssets({ files: [file] });
			if (!processed) throw new Error("could not read it");
			await storageService.saveMediaAsset({
				projectId,
				mediaAsset: { ...processed, name: entry.name, id: entry.id },
			});
			if (entry.source.kind === "clip")
				rememberClipVersion({
					projectId,
					mediaId: entry.id,
					clip: hubClips.get(entry.source.clipId),
				});
		} catch (error) {
			missing++;
			console.error(`Couldn't download "${entry.name}" for the timeline`, error);
		}
	}
	if (missing > 0) {
		onStatus(`${missing} file(s) of the timeline couldn't be downloaded...`);
	}
	return missing;
}

async function fetchMusicUrls(): Promise<Map<string, string>> {
	try {
		const response = await fetch("/api/editor/audio", { credentials: "include" });
		if (!response.ok) return new Map();
		const data = (await response.json()) as { audio?: { id: string | number; url: string }[] };
		return new Map((data.audio ?? []).map((a) => [String(a.id), a.url]));
	} catch {
		return new Map();
	}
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

	// let the preview get its video decoders first, and never decode in the background while playing
	const previewFirst = async () => {
		await new Promise((resolve) => setTimeout(resolve, 150));
		while (!shouldStop() && editor.playback.getIsPlaying()) {
			await new Promise((resolve) => setTimeout(resolve, 500));
		}
	};
	await new Promise((resolve) => setTimeout(resolve, 3000));

	for (let i = 0; i < downloads.length; i++) {
		if (shouldStop()) break;
		start(i);
		const { clip } = downloads[i];
		try {
			const file = await (downloads[i].file as Promise<File>);
			start(i + CONCURRENCY);
			if (shouldStop()) break;
			await previewFirst();
			if (shouldStop()) break;
			if (!have().has(String(clip.id))) {
				const [processed] = await processMediaAssets({ files: [file], quiet: true });
				if (shouldStop()) break;
				if (!processed) throw new Error("could not process");
				const asset = await editor.media.addMediaAsset({ projectId, asset: processed });
				if (!asset) throw new Error("could not save");
				rememberClipVersion({ projectId, mediaId: asset.id, clip });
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
