// The app is served under /editor (next.config basePath). Next prefixes <Link>/router
// paths itself, but raw fetch()/img/CSS paths to /public files need the prefix by hand.
export const BASE_PATH = "/editor";

export function withBasePath(path: string): string {
	return path.startsWith("/") ? `${BASE_PATH}${path}` : path;
}
