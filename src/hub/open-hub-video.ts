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
}

export interface HubVideo {
	/** key for the videoId -> projectId map */
	key: string;
	title: string;
	projectName: string;
	clips: HubClip[];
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

function clipIdFromAssetName(name: string): string | null {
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
	};
	const title = data.title ?? "";
	return {
		key: `video:${data.id ?? videoId}`,
		title,
		projectName: `#${data.id ?? videoId} ${title}`.trim(),
		clips: data.clips ?? [],
	};
}

export function hubVideoFromClipUrls({
	clipsParam,
	title,
}: {
	clipsParam: string;
	title: string | null;
}): HubVideo {
	const urls = clipsParam
		.split(",")
		.map((u) => u.trim())
		.filter(Boolean);
	const clips = urls.map((url, index) => {
		const last = decodeURIComponent(url.split("?")[0].split("/").pop() ?? "");
		return { id: `u${index + 1}`, name: last || `clip ${index + 1}`, url };
	});
	const name = title?.trim() || "Clips";
	return {
		key: `clips:${name}:${urls.join(",")}`,
		title: name,
		projectName: name,
		clips,
	};
}

async function downloadClip({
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

	if (existingId) {
		const stored = await storageService.loadProject({ id: existingId }).catch(() => null);
		if (stored) {
			onStatus("Opening your project...");
			await editor.project.loadProject({ id: existingId });
			const haveIds = new Set(
				editor.media
					.getAssets()
					.map((asset) => clipIdFromAssetName(asset.name))
					.filter((id): id is string => id !== null),
			);
			const missing = video.clips
				.map((clip, index) => ({ clip, index }))
				.filter(({ clip }) => !haveIds.has(String(clip.id)));
			if (missing.length > 0) {
				// New clips in the Hub: add them to the media panel only, timeline untouched.
				await importClips({ editor, projectId: existingId, clips: missing, onStatus });
			}
			return existingId;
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
	return projectId;
}
