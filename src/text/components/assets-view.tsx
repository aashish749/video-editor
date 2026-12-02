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
		box = false,
	}: {
		currentTime: MediaTime;
		box?: boolean;
	}) => {
		await ensureTikTokCaptionFont();
		const element = buildTextElement({
			raw: {
				name: "TikTok caption",
				params: buildTikTokCaptionParams({
					text: TIKTOK_SAMPLE_TEXT,
					canvasSize: getCanvasSize(),
					box,
				}),
			},
			startTime: currentTime,
		});
		editor.timeline.insertElement({
			element,
			placement: { mode: "auto" },
		});
	};

	const handleApplyToSelected = async ({ box = false }: { box?: boolean } = {}) => {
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
						box,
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
	const tikTokBoxDragParams = fontReady
		? buildTikTokCaptionParams({
				text: TIKTOK_SAMPLE_TEXT,
				canvasSize: getCanvasSize(),
				box: true,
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
						name="TikTok caption box"
						preview={
							<div className="flex size-full items-center justify-center rounded bg-gradient-to-br from-zinc-400 to-zinc-600 p-1">
								<span
									className="rounded-[4px] bg-black px-1.5 py-0.5 text-center text-[12px] leading-tight text-white select-none"
									style={{
										fontFamily: "\"TikTok Sans\", sans-serif",
										fontWeight: 700,
									}}
								>
									Caption box
								</span>
							</div>
						}
						dragData={{
							id: "temp-tiktok-box-text-id",
							type: "text",
							name: "TikTok caption",
							content: TIKTOK_SAMPLE_TEXT,
							params: tikTokBoxDragParams,
						}}
						aspectRatio={1}
						onAddToTimeline={({ currentTime }) =>
							handleAddTikTokCaption({ currentTime, box: true })
						}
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
					variant="secondary"
					size="sm"
					className="w-full"
					onClick={() =>
						handleAddTikTokCaption({
							currentTime: editor.playback.getCurrentTime(),
							box: true,
						})
					}
				>
					+ Caption with black box at playhead
				</Button>
				<Button
					variant="outline"
					size="sm"
					className="w-full"
					disabled={selectedTextCount === 0}
					onClick={() => handleApplyToSelected()}
				>
					Apply TikTok style to selected text
					{selectedTextCount > 0 ? ` (${selectedTextCount})` : ""}
				</Button>
				<Button
					variant="outline"
					size="sm"
					className="w-full"
					disabled={selectedTextCount === 0}
					onClick={() => handleApplyToSelected({ box: true })}
				>
					Apply black box style to selected text
					{selectedTextCount > 0 ? ` (${selectedTextCount})` : ""}
				</Button>
				<p className="text-muted-foreground text-[11px] leading-relaxed">
					TikTok style: white bold TikTok Sans, black outline, max 2 lines,
					~23% from the top. Black box style: same text on a rounded black box
					per line (CapCut &quot;background&quot;). Any caption: right panel →
					Background Enabled. Change a caption&apos;s text in the right
					panel and it re-wraps by itself.
				</p>
			</div>
		</PanelView>
	);
}
