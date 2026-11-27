"use client";

// Organic Hub: after the editor opens, load the rest of the product's clips into Media
// in the background, with a small progress toast.
import { useEffect } from "react";
import { toast } from "sonner";
import { useEditor } from "@/editor/use-editor";
import { getPendingClips, importPendingClips } from "@/hub/open-hub-video";

const running = new Set<string>();

export function HubBackgroundImport() {
	const editor = useEditor();
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? null);

	useEffect(() => {
		if (!projectId || running.has(projectId)) return;
		if (getPendingClips({ projectId }).length === 0) return;
		running.add(projectId);
		const toastId = `hub-import-${projectId}`;
		const stillHere = () => editor.project.getActiveOrNull()?.metadata.id === projectId;

		importPendingClips({
			projectId,
			shouldStop: () => !stillHere(),
			onProgress: (done, total, failed) => {
				toast.loading(`Loading product clips into Media: ${done}/${total}`, {
					id: toastId,
					description: failed ? `${failed} could not be loaded` : undefined,
				});
			},
		})
			.then(({ added, failed }) => {
				if (!stillHere()) {
					toast.dismiss(toastId);
					return;
				}
				if (failed > 0) {
					toast.warning(`Product clips loaded: ${added}. ${failed} failed (reopen from the Hub to retry).`, { id: toastId });
				} else if (added > 0) {
					toast.success(`All product clips are in Media (${added} added)`, { id: toastId, duration: 3000 });
				} else {
					toast.dismiss(toastId);
				}
			})
			.finally(() => running.delete(projectId));
	}, [editor, projectId]);

	return null;
}
