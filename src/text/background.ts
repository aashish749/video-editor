export const CORNER_RADIUS_MIN = 0;
export const CORNER_RADIUS_MAX = 100;

export interface TextBackground {
	enabled: boolean;
	color: string;
	cornerRadius?: number;
	paddingX?: number;
	paddingY?: number;
	offsetX?: number;
	offsetY?: number;
	/** Organic Hub: CapCut/TikTok look, one rounded box per line instead of one box for the block */
	perLine?: boolean;
	/** Organic Hub: background see-through level, 0-100 (100 = solid) */
	opacity?: number;
}
