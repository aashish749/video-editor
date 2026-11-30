import { toast } from "sonner";

let warned = false;

/** One gentle note per page load when the browser refuses to cache a clip. */
export function warnNotCached(): void {
	if (warned) return;
	warned = true;
	toast.warning("Browser storage is full", {
		description:
			"Clips still work, they just aren't saved offline. They reload from the Hub next time.",
	});
}
