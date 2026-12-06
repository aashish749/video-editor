import type { TextCanvasContext, TextBlockMeasurement } from "@/text/layout";
import { DEFAULTS } from "@/timeline/defaults";
import { clamp } from "@/utils/math";
import { CORNER_RADIUS_MAX, CORNER_RADIUS_MIN } from "./background";
import {
	drawTextDecoration,
	getTextBackgroundRect,
	measureTextBlock,
	setCanvasLetterSpacing,
} from "./layout";
import { FONT_SIZE_SCALE_REFERENCE } from "./typography";

export type TextAlign = "left" | "center" | "right";
export type TextFontWeight = "normal" | "bold";
export type TextFontStyle = "normal" | "italic";
export type TextDecoration = "none" | "underline" | "line-through";

export interface TextLayoutParams {
	content: string;
	fontSize: number;
	fontFamily: string;
	fontWeight: TextFontWeight;
	fontStyle: TextFontStyle;
	textAlign: TextAlign;
	textDecoration?: TextDecoration;
	letterSpacing?: number;
	lineHeight?: number;
	/** Organic Hub: box width in canvas px (before scale). Words wrap to fit it; 0 = no wrapping. */
	wrapWidth?: number;
}

export interface ResolvedTextLayout {
	scaledFontSize: number;
	fontString: string;
	letterSpacing: number;
	lineHeightPx: number;
	fontSizeRatio: number;
	textAlign: TextAlign;
	textDecoration: TextDecoration;
}

export interface MeasuredTextLayout extends ResolvedTextLayout {
	lines: string[];
	lineMetrics: TextMetrics[];
	block: TextBlockMeasurement;
}

export interface ResolvedTextBackgroundLike {
	enabled: boolean;
	color: string;
	paddingX: number;
	paddingY: number;
	offsetX: number;
	offsetY: number;
	cornerRadius: number;
	perLine?: boolean;
	/** Organic Hub: 0-100, 100 = solid */
	opacity?: number;
}

export function quoteFontFamily({ fontFamily }: { fontFamily: string }): string {
	return `"${fontFamily.replace(/"/g, '\\"')}"`;
}

export function buildTextFontString({
	fontFamily,
	fontWeight,
	fontStyle,
	scaledFontSize,
}: {
	fontFamily: string;
	fontWeight: TextFontWeight;
	fontStyle: TextFontStyle;
	scaledFontSize: number;
}): string {
	return `${fontStyle} ${fontWeight} ${scaledFontSize}px ${quoteFontFamily({ fontFamily })}, sans-serif`;
}

export function resolveTextLayout({
	text,
	canvasHeight,
}: {
	text: TextLayoutParams;
	canvasHeight: number;
}): ResolvedTextLayout {
	const scaledFontSize =
		text.fontSize * (canvasHeight / FONT_SIZE_SCALE_REFERENCE);
	const fontWeight = text.fontWeight === "bold" ? "bold" : "normal";
	const fontStyle = text.fontStyle === "italic" ? "italic" : "normal";
	const letterSpacing = text.letterSpacing ?? DEFAULTS.text.letterSpacing;
	const lineHeightPx =
		scaledFontSize * (text.lineHeight ?? DEFAULTS.text.lineHeight);
	const fontSizeRatio = text.fontSize / 15;

	return {
		scaledFontSize,
		fontString: buildTextFontString({
			fontFamily: text.fontFamily,
			fontWeight,
			fontStyle,
			scaledFontSize,
		}),
		letterSpacing,
		lineHeightPx,
		fontSizeRatio,
		textAlign: text.textAlign,
		textDecoration: text.textDecoration ?? "none",
	};
}

export function measureTextLayout({
	text,
	canvasHeight,
	ctx,
}: {
	text: TextLayoutParams;
	canvasHeight: number;
	ctx: TextCanvasContext;
}): MeasuredTextLayout {
	const resolvedLayout = resolveTextLayout({ text, canvasHeight });
	let lines = text.content.split("\n");

	ctx.save();
	ctx.font = resolvedLayout.fontString;
	ctx.textBaseline = "middle";
	setCanvasLetterSpacing({
		ctx,
		letterSpacingPx: resolvedLayout.letterSpacing,
	});
	if (text.wrapWidth && text.wrapWidth > 0) {
		lines = wrapLinesToWidth({ ctx, lines, maxWidth: text.wrapWidth });
	}
	const lineMetrics = lines.map((line) => ctx.measureText(line));
	ctx.restore();

	const measuredBlock = measureTextBlock({
		lineMetrics,
		lineHeightPx: resolvedLayout.lineHeightPx,
	});
	// Organic Hub: with a box width set, the box is exactly that wide (follows the drag
	// smoothly); the words wrap inside it instead of the box snapping to the longest line
	const block =
		text.wrapWidth && text.wrapWidth > 0
			? {
					...measuredBlock,
					maxWidth: Math.max(measuredBlock.maxWidth, text.wrapWidth),
				}
			: measuredBlock;

	return {
		...resolvedLayout,
		lines,
		lineMetrics,
		block,
	};
}

// Organic Hub: word-wrap each typed line to the box width (a word wider than the box stays whole).
function wrapLinesToWidth({
	ctx,
	lines,
	maxWidth,
}: {
	ctx: TextCanvasContext;
	lines: string[];
	maxWidth: number;
}): string[] {
	const out: string[] = [];
	for (const line of lines) {
		const words = line.split(" ").filter((w, i, all) => w || all.length === 1);
		let current = "";
		for (const word of words) {
			const candidate = current ? `${current} ${word}` : word;
			if (!current || ctx.measureText(candidate).width <= maxWidth) {
				current = candidate;
			} else {
				out.push(current);
				current = word;
			}
		}
		out.push(current);
	}
	return out;
}

export function drawMeasuredTextLayout({
	ctx,
	layout,
	textColor,
	background,
	backgroundColor,
	textBaseline = "middle",
	stroke,
}: {
	ctx: TextCanvasContext;
	layout: MeasuredTextLayout;
	textColor: string;
	background?: ResolvedTextBackgroundLike | null;
	backgroundColor?: string;
	textBaseline?: CanvasTextBaseline;
	/** Organic Hub: outline drawn under the fill. width in px. */
	stroke?: { color: string; width: number } | null;
}): void {
	ctx.font = layout.fontString;
	ctx.textAlign = layout.textAlign;
	ctx.textBaseline = textBaseline;
	ctx.fillStyle = textColor;
	setCanvasLetterSpacing({ ctx, letterSpacingPx: layout.letterSpacing });

	if (
		background?.enabled &&
		backgroundColor &&
		backgroundColor !== "transparent" &&
		layout.lines.length > 0
	) {
		// Organic Hub: background opacity (0-100) on top of the colour's own alpha
		const bgAlpha =
			clamp({ value: background.opacity ?? 100, min: 0, max: 100 }) / 100;
		ctx.save();
		ctx.globalAlpha *= bgAlpha;
		const backgroundRect = getTextBackgroundRect({
			textAlign: layout.textAlign,
			block: layout.block,
			background: {
				...background,
				color: backgroundColor,
			},
			fontSizeRatio: layout.fontSizeRatio,
		});
		if (background.perLine) {
			// Organic Hub: CapCut/TikTok caption box. One rounded box per line, sized to
			// that line, stacked so they touch; drawn as one path so a see-through
			// colour doesn't get darker where the boxes overlap.
			const ratio = layout.fontSizeRatio;
			const padX = background.paddingX * ratio;
			const padY = background.paddingY * ratio;
			const p =
				clamp({
					value: background.cornerRadius,
					min: CORNER_RADIUS_MIN,
					max: CORNER_RADIUS_MAX,
				}) / 100;
			ctx.fillStyle = backgroundColor;
			ctx.beginPath();
			for (let index = 0; index < layout.lines.length; index++) {
				const lineWidth = layout.lineMetrics[index].width;
				if (!layout.lines[index].trim() || lineWidth <= 0) continue;
				const lineY =
					index * layout.lineHeightPx - layout.block.visualCenterOffset;
				const textLeft =
					layout.textAlign === "left"
						? 0
						: layout.textAlign === "right"
							? -lineWidth
							: -lineWidth / 2;
				const width = lineWidth + padX * 2;
				const height = layout.lineHeightPx + padY * 2;
				const radius = (Math.min(width, height) / 2) * p;
				ctx.roundRect(
					textLeft - padX + background.offsetX,
					lineY - height / 2 + background.offsetY,
					width,
					height,
					radius,
				);
			}
			ctx.fill("nonzero");
			ctx.fillStyle = textColor;
		} else if (backgroundRect) {
			const p =
				clamp({
					value: background.cornerRadius,
					min: CORNER_RADIUS_MIN,
					max: CORNER_RADIUS_MAX,
				}) / 100;
			const radius =
				(Math.min(backgroundRect.width, backgroundRect.height) / 2) * p;
			ctx.fillStyle = backgroundColor;
			ctx.beginPath();
			ctx.roundRect(
				backgroundRect.left,
				backgroundRect.top,
				backgroundRect.width,
				backgroundRect.height,
				radius,
			);
			ctx.fill();
			ctx.fillStyle = textColor;
		}
		ctx.restore();
		ctx.fillStyle = textColor;
	}

	if (stroke && stroke.width > 0) {
		ctx.save();
		ctx.strokeStyle = stroke.color;
		ctx.lineWidth = stroke.width;
		ctx.lineJoin = "round";
		ctx.miterLimit = 2;
		for (let index = 0; index < layout.lines.length; index++) {
			const lineY =
				index * layout.lineHeightPx - layout.block.visualCenterOffset;
			ctx.strokeText(layout.lines[index], 0, lineY);
		}
		ctx.restore();
	}

	for (let index = 0; index < layout.lines.length; index++) {
		const lineY = index * layout.lineHeightPx - layout.block.visualCenterOffset;
		ctx.fillText(layout.lines[index], 0, lineY);
		drawTextDecoration({
			ctx,
			textDecoration: layout.textDecoration,
			lineWidth: layout.lineMetrics[index].width,
			lineY,
			metrics: layout.lineMetrics[index],
			scaledFontSize: layout.scaledFontSize,
			textAlign: layout.textAlign,
		});
	}
}

export function strokeMeasuredTextLayout({
	ctx,
	layout,
	strokeColor,
	strokeWidth,
	textBaseline = "middle",
}: {
	ctx: TextCanvasContext;
	layout: MeasuredTextLayout;
	strokeColor: string;
	strokeWidth: number;
	textBaseline?: CanvasTextBaseline;
}): void {
	ctx.font = layout.fontString;
	ctx.textAlign = layout.textAlign;
	ctx.textBaseline = textBaseline;
	ctx.strokeStyle = strokeColor;
	ctx.lineWidth = strokeWidth;
	ctx.lineJoin = "round";
	ctx.lineCap = "round";
	setCanvasLetterSpacing({ ctx, letterSpacingPx: layout.letterSpacing });

	for (let index = 0; index < layout.lines.length; index++) {
		const lineY = index * layout.lineHeightPx - layout.block.visualCenterOffset;
		ctx.strokeText(layout.lines[index], 0, lineY);
	}
}
