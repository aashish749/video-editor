// Organic Hub: CapCut/TikTok caption look.
// White TikTok Sans bold (the font CapCut/TikTok captions use), slightly tight
// letter spacing, black outline (or a CapCut black box per line), centred,
// max 2 lines, block centred ~23% from the top, never wider than the frame.
import { loadFullFont } from "@/fonts/google-fonts";
import type { ParamValues } from "@/params";
import { FONT_SIZE_SCALE_REFERENCE } from "@/text/typography";

export const TIKTOK_CAPTION = {
	fontFamily: "TikTok Sans",
	fontWeight: "bold" as const,
	color: "#ffffff",
	strokeColor: "#000000",
	/** outline width as % of font size (half of it shows outside the letters) */
	strokeWidthPercent: 10,
	/** Organic Hub: CapCut "background" caption: black rounded box behind each line */
	box: {
		color: "#000000",
		/** % of half the box height */
		cornerRadius: 30,
		/** in text param units (scaled by font size): ~0.28em sideways, ~0.05em up/down */
		paddingX: 90,
		paddingY: 17,
		lineHeight: 1.2,
	},
	/** letter spacing as a fraction of font size (negative = tighter, like CapCut) */
	letterSpacingEm: -0.015,
	lineHeight: 1.15,
	/** vertical centre of the caption block, as a fraction of the frame height */
	centerYRatio: 0.23,
	/** max text width as a fraction of the frame width */
	maxWidthRatio: 0.84,
	maxLines: 2,
	/** font size in px on a 1080x1920 frame */
	fontPx1080: 74,
	minFontPx1080: 38,
};

let fontReady: Promise<void> | null = null;

/** Load TikTok Sans (400 + 700) so measuring and drawing use the real font. */
export function ensureTikTokCaptionFont(): Promise<void> {
	if (!fontReady) {
		fontReady = loadFullFont({ family: TIKTOK_CAPTION.fontFamily }).catch(
			() => undefined,
		);
	}
	return fontReady;
}

let measureCtx: CanvasRenderingContext2D | null = null;
function getMeasureContext(): CanvasRenderingContext2D | null {
	if (typeof document === "undefined") return null;
	if (!measureCtx) {
		measureCtx = document.createElement("canvas").getContext("2d");
	}
	return measureCtx;
}

function wrapWords({
	ctx,
	words,
	maxWidth,
}: {
	ctx: CanvasRenderingContext2D;
	words: string[];
	maxWidth: number;
}): { lines: string[]; widest: number } {
	const lines: string[] = [];
	let current = "";
	for (const word of words) {
		const candidate = current ? `${current} ${word}` : word;
		if (!current || ctx.measureText(candidate).width <= maxWidth) {
			current = candidate;
		} else {
			lines.push(current);
			current = word;
		}
	}
	if (current) lines.push(current);
	const widest = Math.max(0, ...lines.map((l) => ctx.measureText(l).width));
	return { lines, widest };
}

/**
 * Returns text element params for a TikTok-style caption: wrapped to max 2 lines
 * (font shrinks until it fits), placed ~23% from the top, centred.
 */
export function buildTikTokCaptionParams({
	text,
	canvasSize,
	box = false,
}: {
	text: string;
	canvasSize: { width: number; height: number };
	/** CapCut "background" look: white text on a black box per line, no outline */
	box?: boolean;
}): ParamValues {
	const { width, height } = canvasSize;
	// scale relative to a 1080x1920 frame, limited by whichever side is tighter
	const frameScale = Math.min(width / 1080, height / 1920);
	const maxWidth = width * TIKTOK_CAPTION.maxWidthRatio;
	const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);

	let fontPx = TIKTOK_CAPTION.fontPx1080 * frameScale;
	const minFontPx = TIKTOK_CAPTION.minFontPx1080 * frameScale;
	let lines = words.length ? [words.join(" ")] : [""];

	const ctx = getMeasureContext();
	if (ctx && words.length) {
		for (;;) {
			ctx.font = `normal bold ${fontPx}px "${TIKTOK_CAPTION.fontFamily}", sans-serif`;
			ctx.letterSpacing = `${fontPx * TIKTOK_CAPTION.letterSpacingEm}px`;
			const wrapped = wrapWords({ ctx, words, maxWidth });
			lines = wrapped.lines;
			const fits =
				wrapped.lines.length <= TIKTOK_CAPTION.maxLines &&
				wrapped.widest <= maxWidth;
			if (fits || fontPx <= minFontPx) {
				// Too long even at the smallest size: keep max 2 lines by squeezing
				// the rest of the words onto the last line, then shrink to fit width.
				if (!fits && lines.length > TIKTOK_CAPTION.maxLines) {
					const head = lines.slice(0, TIKTOK_CAPTION.maxLines - 1);
					const tail = lines.slice(TIKTOK_CAPTION.maxLines - 1).join(" ");
					lines = [...head, tail];
				}
				const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
				if (widest > maxWidth) fontPx = (fontPx * maxWidth) / widest;
				break;
			}
			fontPx *= 0.94;
		}
	}

	const fontSize = (fontPx * FONT_SIZE_SCALE_REFERENCE) / height;
	const positionY = height * TIKTOK_CAPTION.centerYRatio - height / 2;

	return {
		content: lines.join("\n"),
		fontFamily: TIKTOK_CAPTION.fontFamily,
		fontWeight: TIKTOK_CAPTION.fontWeight,
		fontStyle: "normal",
		fontSize: Math.round(fontSize * 100) / 100,
		color: TIKTOK_CAPTION.color,
		textAlign: "center",
		textDecoration: "none",
		letterSpacing:
			Math.round(fontPx * TIKTOK_CAPTION.letterSpacingEm * 10) / 10,
		lineHeight: box ? TIKTOK_CAPTION.box.lineHeight : TIKTOK_CAPTION.lineHeight,
		"stroke.width": box ? 0 : TIKTOK_CAPTION.strokeWidthPercent,
		"stroke.color": TIKTOK_CAPTION.strokeColor,
		// box settings are always filled in, so ticking "Background Enabled" on any
		// TikTok caption gives the CapCut box straight away
		// auto-wrapped to max 2 lines here; a dragged box width (wrapWidth) is reset
		wrapWidth: 0,
		"background.enabled": box,
		"background.perLine": true,
		"background.color": TIKTOK_CAPTION.box.color,
		"background.cornerRadius": TIKTOK_CAPTION.box.cornerRadius,
		"background.paddingX": TIKTOK_CAPTION.box.paddingX,
		"background.paddingY": TIKTOK_CAPTION.box.paddingY,
		"background.offsetX": 0,
		"background.offsetY": 0,
		"transform.positionX": 0,
		"transform.positionY": Math.round(positionY),
		"transform.scaleX": 1,
		"transform.scaleY": 1,
		"transform.rotate": 0,
	};
}

/**
 * Organic Hub: the plain "Default text" came in at font size 15, which on a 9:16 frame
 * (size is relative to frame height) is ~320px tall and runs off both sides. Give it the
 * caption size instead, shrunk further if the text is wider than the frame allows.
 */
export function fitDefaultTextFontSize({
	text,
	fontFamily,
	fontWeight = "normal",
	canvasSize,
}: {
	text: string;
	fontFamily: string;
	fontWeight?: string;
	canvasSize: { width: number; height: number };
}): number {
	const { width, height } = canvasSize;
	const frameScale = Math.min(width / 1080, height / 1920);
	let fontPx = TIKTOK_CAPTION.fontPx1080 * frameScale;
	const ctx = getMeasureContext();
	if (ctx && text.trim()) {
		ctx.font = `normal ${fontWeight} ${fontPx}px "${fontFamily}", sans-serif`;
		ctx.letterSpacing = "0px";
		const widest = Math.max(
			...text.split("\n").map((line) => ctx.measureText(line).width),
		);
		const maxWidth = width * TIKTOK_CAPTION.maxWidthRatio;
		if (widest > maxWidth) fontPx = (fontPx * maxWidth) / widest;
	}
	return Math.round(((fontPx * FONT_SIZE_SCALE_REFERENCE) / height) * 100) / 100;
}
