import { useEffect, useState } from "react";
import { DraggableItem } from "@/components/editor/panels/assets/draggable-item";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { DEFAULTS } from "@/timeline/defaults";
import { buildTextElement } from "@/timeline/element-utils";
import type { MediaTime } from "@/wasm";
import {
	buildTikTokCaptionParams,
	ensureTikTokCaptionFont,
	fitDefaultTextFontSize,
} from "@/text/tiktok-caption";

const TIKTOK_SAMPLE_TEXT = "Your caption here";

export function TextView() {
	const editor = useEditor();
	const selectedTextCount = useEditor(
		(e) =>
			e.timeline
				.getElementsWithTracks({ elements: e.selection.getSelectedElements() })
				.filter(({ element }) => element.type === "text").length,
	);
	const [fontReady, setFontReady] = useState(false);

	useEffect(() => {
		ensureTikTokCaptionFont().then(() => setFontReady(true));
	}, []);

	const getCanvasSize = () => editor.project.getActive().settings.canvasSize;

	// Organic Hub: plain text sized to fit the frame (the stock size 15 is huge on 9:16)
	const defaultTextParams = () => {
		const params = DEFAULTS.text.element.params;
		return {
			...params,
			fontSize: fitDefaultTextFontSize({
				text: String(params.content ?? ""),
				fontFamily: String(params.fontFamily ?? "Arial"),
				fontWeight: String(params.fontWeight ?? "normal"),
				canvasSize: getCanvasSize(),
			}),
		};
	};

	const handleAddToTimeline = ({ currentTime }: { currentTime: MediaTime }) => {
		const activeScene = editor.scenes.getActiveScene();
		if (!activeScene) return;

		const element = buildTextElement({
			raw: { ...DEFAULTS.text.element, params: defaultTextParams() },
			startTime: currentTime,
		});

		editor.timeline.insertElement({
			element,
			placement: { mode: "auto" },
		});
	};

	// Organic Hub: one-click TikTok caption
	const handleAddTikTokCaption = async ({
		currentTime,
	}: {
		currentTime: MediaTime;
	}) => {
		await ensureTikTokCaptionFont();
		const element = buildTextElement({
			raw: {
				name: "TikTok caption",
				params: buildTikTokCaptionParams({
					text: TIKTOK_SAMPLE_TEXT,
					canvasSize: getCanvasSize(),
				}),
			},
			startTime: currentTime,
		});
		editor.timeline.insertElement({
			element,
			placement: { mode: "auto" },
		});
	};

	const handleApplyToSelected = async () => {
		await ensureTikTokCaptionFont();
		const canvasSize = getCanvasSize();
		const targets = editor.timeline
			.getElementsWithTracks({
				elements: editor.selection.getSelectedElements(),
			})
			.filter(({ element }) => element.type === "text");
		editor.timeline.updateElements({
			updates: targets.map(({ track, element }) => ({
				trackId: track.id,
				elementId: element.id,
				patch: {
					params: buildTikTokCaptionParams({
						text: String(element.params.content ?? ""),
						canvasSize,
					}),
				},
			})),
		});
	};

	const tikTokDragParams = fontReady
		? buildTikTokCaptionParams({
				text: TIKTOK_SAMPLE_TEXT,
				canvasSize: getCanvasSize(),
			})
		: undefined;

	return (
		<PanelView title="Text">
			<div className="flex flex-col gap-3">
				<div className="grid grid-cols-2 gap-2">
					<DraggableItem
						name="TikTok caption"
						preview={
							<div className="flex size-full items-center justify-center rounded bg-gradient-to-br from-zinc-600 to-zinc-800 p-1">
								<span
									className="text-center text-[13px] leading-tight text-white select-none"
									style={{
										fontFamily: "\"TikTok Sans\", sans-serif",
										fontWeight: 700,
										WebkitTextStroke: "0.6px #000",
										paintOrder: "stroke fill",
									}}
								>
									TikTok caption
								</span>
							</div>
						}
						dragData={{
							id: "temp-tiktok-text-id",
							type: "text",
							name: "TikTok caption",
							content: TIKTOK_SAMPLE_TEXT,
							params: tikTokDragParams,
						}}
						aspectRatio={1}
						onAddToTimeline={handleAddTikTokCaption}
						shouldShowLabel={false}
					/>
					<DraggableItem
						name="Default text"
						preview={
							<div className="bg-accent flex size-full items-center justify-center rounded">
								<span className="text-xs select-none">Default text</span>
							</div>
						}
						dragData={{
							id: "temp-text-id",
							type: DEFAULTS.text.element.type,
							name: DEFAULTS.text.element.name,
							content: "Default text",
							params: defaultTextParams(),
						}}
						aspectRatio={1}
						onAddToTimeline={handleAddToTimeline}
						shouldShowLabel={false}
					/>
				</div>
				<Button
					variant="secondary"
					size="sm"
					className="w-full"
					onClick={() =>
						handleAddTikTokCaption({
							currentTime: editor.playback.getCurrentTime(),
						})
					}
				>
					+ TikTok caption at playhead
				</Button>
				<Button
					variant="outline"
					size="sm"
					className="w-full"
					disabled={selectedTextCount === 0}
					onClick={handleApplyToSelected}
				>
					Apply TikTok style to selected text
					{selectedTextCount > 0 ? ` (${selectedTextCount})` : ""}
				</Button>
				<p className="text-muted-foreground text-[11px] leading-relaxed">
					TikTok style: white bold TikTok Sans, thin black outline, max 2
					lines, ~23% from the top. Change a caption&apos;s text in the right
					panel and it re-wraps by itself.
				</p>
			</div>
		</PanelView>
	);
}
