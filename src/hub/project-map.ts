// Organic Hub: which local editor project belongs to which Hub video ("video:<id>"),
// and the Hub save time this browser last loaded or saved for it.
const PROJECT_MAP_KEY = "organic-hub-editor:projects";

export type ProjectMap = Record<string, { projectId: string; syncedAt?: string }>;

export function readProjectMap(): ProjectMap {
	try {
		return JSON.parse(localStorage.getItem(PROJECT_MAP_KEY) ?? "{}") as ProjectMap;
	} catch {
		return {};
	}
}

export function writeProjectMap(map: ProjectMap): void {
	localStorage.setItem(PROJECT_MAP_KEY, JSON.stringify(map));
}

export function keyForProject(projectId: string): string | null {
	if (typeof localStorage === "undefined") return null;
	const entry = Object.entries(readProjectMap()).find(([, v]) => v.projectId === projectId);
	return entry ? entry[0] : null;
}

// "video:<id>" = the main (English) timeline, "video:<id>:<lang>" = a language version (DE, FR…)
export function videoIdFromKey(key: string | null): string | null {
	const match = key ? /^video:(\d+)(?::[a-z]{2})?$/.exec(key) : null;
	return match ? match[1] : null;
}

export function langFromKey(key: string | null): string | null {
	const match = key ? /^video:\d+:([a-z]{2})$/.exec(key) : null;
	return match ? match[1] : null;
}

export function keyForVideo(videoId: string | number, lang?: string | null): string {
	return lang && lang !== "en" ? `video:${videoId}:${lang}` : `video:${videoId}`;
}
