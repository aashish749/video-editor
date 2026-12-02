"use client";

import { resolveAnimationPathValueAtTime } from "@/animation";
import { Section, SectionContent, SectionFields } from "@/components/section";
import { useElementPlayhead } from "@/components/editor/panels/properties/hooks/use-element-playhead";
import { useKeyframedParamProperty } from "@/components/editor/panels/properties/hooks/use-keyframed-param-property";
import { PropertyParamField } from "@/components/editor/panels/properties/components/property-param-field";
import type { ParamValue, ParamValues } from "@/params";
import {
	getElementParams,
	readElementParamValue,
	writeElementParamValue,
	type ElementParamDefinition,
} from "@/params/registry";
import type { TimelineElement } from "@/timeline";
import type { MediaTime } from "@/wasm";
import { useEditor } from "@/editor/use-editor";
import {
	TIKTOK_CAPTION,
	buildTikTokCaptionParams,
	ensureTikTokCaptionFont,
} from "@/text/tiktok-caption";

/** Organic Hub: a caption made with the TikTok caption button (or restyled with it). */
function isTikTokCaption(element: TimelineElement): boolean {
	if (element.type !== "text") return false;
	return (
		element.name === "TikTok caption" ||
		("params" in element &&
			element.params.fontFamily === TIKTOK_CAPTION.fontFamily)
	);
}

export function ElementParamsTab({
	element,
	trackId,
	paramKeys,
	sectionKey,
}: {
	element: TimelineElement;
	trackId: string;
	paramKeys?: readonly string[];
	sectionKey: string;
}) {
	const { localTime, isPlayheadWithinElementRange } = useElementPlayhead({
		startTime: element.startTime,
		duration: element.duration,
	});
	const params = getElementParams({ element }).filter(
		(param) => !paramKeys || paramKeys.includes(param.key),
	);
	const baseValues = buildValues({ element, params });

	return (
		<Section sectionKey={`${element.id}:${sectionKey}`}>
			<SectionContent className="pt-4">
				<SectionFields>
					{params
						.filter((param) => isVisible({ param, values: baseValues }))
						.map((param) => (
							<ElementParamField
								key={param.key}
								element={element}
								trackId={trackId}
								param={param}
								baseValue={baseValues[param.key] ?? param.default}
								localTime={localTime}
								isPlayheadWithinElementRange={isPlayheadWithinElementRange}
							/>
						))}
				</SectionFields>
			</SectionContent>
		</Section>
	);
}

function ElementParamField({
	element,
	trackId,
	param,
	baseValue,
	localTime,
	isPlayheadWithinElementRange,
}: {
	element: TimelineElement;
	trackId: string;
	param: ElementParamDefinition;
	baseValue: ParamValue;
	localTime: MediaTime;
	isPlayheadWithinElementRange: boolean;
}) {
	const editor = useEditor();
	const restyleTikTok = param.key === "content" && isTikTokCaption(element);
	if (restyleTikTok) void ensureTikTokCaptionFont();
	const resolvedValue = resolveAnimationPathValueAtTime({
		animations: element.animations,
		propertyPath: param.key,
		localTime,
		fallbackValue: baseValue,
	});
	const animatedParam = useKeyframedParamProperty({
		param,
		trackId,
		elementId: element.id,
		animations: element.animations,
		propertyPath: param.key,
		localTime,
		isPlayheadWithinElementRange,
		resolvedValue,
		buildBaseUpdates: ({ value }) => {
			const updated = writeElementParamValue({ element, param, value });
			// Organic Hub: older TikTok captions have no box settings yet; turning their
			// background on gives the CapCut black box per line instead of one big block.
			if (
				param.key === "background.enabled" &&
				value === true &&
				isTikTokCaption(element) &&
				"params" in updated &&
				element.params["background.perLine"] === undefined
			) {
				return {
					...updated,
					params: {
						...updated.params,
						"background.perLine": true,
						"background.color": TIKTOK_CAPTION.box.color,
						"background.cornerRadius": TIKTOK_CAPTION.box.cornerRadius,
						"background.paddingX": TIKTOK_CAPTION.box.paddingX,
						"background.paddingY": TIKTOK_CAPTION.box.paddingY,
					},
				} as TimelineElement;
			}
			// Organic Hub: new text in a TikTok caption is re-wrapped (max 2 lines) and
			// re-sized to fit, like the button does; colour, outline and position stay as set.
			if (!restyleTikTok || !("params" in updated)) return updated;
			// a caption whose box width was set by dragging its side re-wraps by itself
			if (Number(element.params.wrapWidth ?? 0) > 0) return updated;
			const tiktok = buildTikTokCaptionParams({
				text: String(value),
				canvasSize: editor.project.getActive().settings.canvasSize,
			});
			return {
				...updated,
				params: {
					...updated.params,
					content: tiktok.content,
					fontSize: tiktok.fontSize,
					letterSpacing: tiktok.letterSpacing,
				},
			} as TimelineElement;
		},
	});

	return (
		<PropertyParamField
			param={param}
			value={resolvedValue}
			onPreview={animatedParam.onPreview}
			onCommit={animatedParam.onCommit}
			keyframe={
				param.keyframable === false
					? undefined
					: {
							isActive: animatedParam.isKeyframedAtTime,
							isDisabled: !isPlayheadWithinElementRange,
							onToggle: animatedParam.toggleKeyframe,
						}
			}
		/>
	);
}

function buildValues({
	element,
	params,
}: {
	element: TimelineElement;
	params: readonly ElementParamDefinition[];
}): ParamValues {
	const values: ParamValues = {};
	for (const param of params) {
		const value = readElementParamValue({ element, param });
		if (value !== null) {
			values[param.key] = value;
		}
	}
	return values;
}

function isVisible({
	param,
	values,
}: {
	param: ElementParamDefinition;
	values: ParamValues;
}): boolean {
	return (param.dependencies ?? []).every((dependency) =>
		areParamValuesEqual({
			left: values[dependency.param],
			right: dependency.equals,
		}),
	);
}

function areParamValuesEqual({
	left,
	right,
}: {
	left: ParamValue | undefined;
	right: ParamValue;
}): boolean {
	return left === right;
}
