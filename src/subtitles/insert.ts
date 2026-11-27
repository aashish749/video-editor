import type { EditorCore } from "@/core";
import {
	AddTrackCommand,
	BatchCommand,
	InsertElementCommand,
} from "@/commands";
import { buildSubtitleTextElement } from "./build-subtitle-text-element";
import { buildTikTokCaptionParams } from "@/text/tiktok-caption";
import type { SubtitleCue } from "./types";

export function insertCaptionChunksAsTextTrack({
	editor,
	captions,
}: {
	editor: EditorCore;
	captions: SubtitleCue[];
}): string | null {
	if (captions.length === 0) {
		return null;
	}

	const addTrackCommand = new AddTrackCommand({ type: "text", index: 0 });
	const trackId = addTrackCommand.getTrackId();
	const canvasSize = editor.project.getActive().settings.canvasSize;
	const insertCommands = captions.map(
		(caption, index) =>
			new InsertElementCommand({
				placement: { mode: "explicit", trackId },
				element: withTikTokStyle({
					element: buildSubtitleTextElement({
						index,
						caption,
						canvasSize,
					}),
					caption,
					canvasSize,
				}),
			}),
	);
	editor.command.execute({
		command: new BatchCommand([addTrackCommand, ...insertCommands]),
	});

	return trackId;
}

// Organic Hub: auto-captions and plain SRT cues (no own style) get the TikTok look.
function withTikTokStyle({
	element,
	caption,
	canvasSize,
}: {
	element: ReturnType<typeof buildSubtitleTextElement>;
	caption: SubtitleCue;
	canvasSize: { width: number; height: number };
}): ReturnType<typeof buildSubtitleTextElement> {
	if (caption.style) return element;
	return {
		...element,
		params: {
			...element.params,
			...buildTikTokCaptionParams({ text: caption.text, canvasSize }),
		},
	};
}
