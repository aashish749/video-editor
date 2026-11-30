// Hub clip links (clip number -> file URL), remembered for this tab so the timeline can show
// a clip's first frame even when its file isn't loaded in this browser.
const KEY = "hub-clip-urls";

function read(): Record<string, string> {
	if (typeof sessionStorage === "undefined") return {};
	try {
		return JSON.parse(sessionStorage.getItem(KEY) ?? "{}") as Record<string, string>;
	} catch {
		return {};
	}
}

export function rememberHubClipUrls(clips: { id: number | string; url: string }[]): void {
	if (typeof sessionStorage === "undefined") return;
	const map = read();
	for (const clip of clips) if (clip.url) map[String(clip.id)] = clip.url;
	try {
		sessionStorage.setItem(KEY, JSON.stringify(map));
	} catch {
		// storage full: thumbnails just stay names
	}
}

/** "clip 89 - name.mp4 (left) (right)" -> clip 89's Hub URL, if this tab knows it. */
export function hubClipUrlForName(name: string | undefined): string | null {
	if (!name) return null;
	const match = /^clip (\S+) - /.exec(name);
	return match ? (read()[match[1]] ?? null) : null;
}
