// Organic Hub: a few basic clip-to-clip transitions (Zoom in, Zoom out, Fade, Slide left).
//
// A transition lives on the INCOMING clip (`element.transitionIn`) and plays at the cut
// between it and the clip directly before it on the same track. It is centred on the cut:
// the outgoing clip keeps showing (frozen on its last frame) for half the duration after
// the cut, and the incoming clip starts showing (frozen on its first frame) half the
// duration before it. Both are drawn by the normal renderer, so preview and export match.
import { TICKS_PER_SECOND } from "@/wasm";

export type TransitionType = "zoom-in" | "zoom-out" | "fade" | "slide-left";

export interface ClipTransition {
	type: TransitionType;
	/** seconds */
	duration: number;
}

export const TRANSITIONS: { type: TransitionType; label: string; hint: string }[] =
	[
		{ type: "zoom-in", label: "Zoom in", hint: "Pushes into the next clip" },
		{ type: "zoom-out", label: "Zoom out", hint: "Pulls back into the next clip" },
		{ type: "fade", label: "Fade", hint: "Cross-fades into the next clip" },
		{ type: "slide-left", label: "Slide left", hint: "Next clip pushes in from the right" },
	];

export const DEFAULT_TRANSITION_DURATION = 0.5;

export function getTransitionLabel(type: TransitionType): string {
	return TRANSITIONS.find((t) => t.type === type)?.label ?? type;
}

/** Per-node transition data computed by the scene builder (times in ticks). */
export interface NodeTransition {
	type: TransitionType;
	halfTicks: number;
}

export interface NodeTransitionParams {
	transitionIn?: NodeTransition;
	transitionOut?: NodeTransition;
}

export interface TransitionSample {
	/** clip time (ticks) to sample the source at, clamped inside the clip */
	sampleClipTime: number;
	scale: number;
	/** horizontal offset as a fraction of the canvas width */
	offsetX: number;
	opacity: number;
}

const IDENTITY = { scale: 1, offsetX: 0, opacity: 1 };

function ease(p: number): number {
	const t = Math.min(1, Math.max(0, p));
	return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

function outgoing(type: TransitionType, e: number) {
	switch (type) {
		case "zoom-in":
			return { scale: 1 + 0.5 * e, offsetX: 0, opacity: 1 };
		case "zoom-out":
			return { scale: 1 - 0.25 * e, offsetX: 0, opacity: 1 };
		case "slide-left":
			return { scale: 1, offsetX: -e, opacity: 1 };
		default:
			return IDENTITY;
	}
}

function incoming(type: TransitionType, e: number) {
	switch (type) {
		case "zoom-in":
			return { scale: 0.8 + 0.2 * e, offsetX: 0, opacity: e };
		case "zoom-out":
			return { scale: 1.4 - 0.4 * e, offsetX: 0, opacity: e };
		case "slide-left":
			return { scale: 1, offsetX: 1 - e, opacity: 1 };
		case "fade":
			return { scale: 1, offsetX: 0, opacity: e };
		default:
			return IDENTITY;
	}
}

/**
 * Returns null when the clip is not visible at `clipTime` (ticks relative to its start),
 * otherwise where to sample it and how to modify it.
 */
export function sampleTransition({
	params,
	clipTime,
	duration,
}: {
	params: NodeTransitionParams;
	clipTime: number;
	duration: number;
}): TransitionSample | null {
	const inHalf = params.transitionIn?.halfTicks ?? 0;
	const outHalf = params.transitionOut?.halfTicks ?? 0;
	if (clipTime < -inHalf || clipTime >= duration + outHalf) {
		return null;
	}
	const sampleClipTime = Math.min(Math.max(clipTime, 0), Math.max(0, duration - 1));

	if (params.transitionIn && inHalf > 0 && clipTime < inHalf) {
		const p = (clipTime + inHalf) / (2 * inHalf);
		return { sampleClipTime, ...incoming(params.transitionIn.type, ease(p)) };
	}
	if (params.transitionOut && outHalf > 0 && clipTime >= duration - outHalf) {
		const p = (clipTime - (duration - outHalf)) / (2 * outHalf);
		return { sampleClipTime, ...outgoing(params.transitionOut.type, ease(p)) };
	}
	return { sampleClipTime, ...IDENTITY };
}

/** Two clips count as touching when the gap is under ~1 frame. */
const ADJACENT_TOLERANCE_TICKS = Math.round(TICKS_PER_SECOND / 30);

/**
 * Pairs every clip that has `transitionIn` with the clip directly before it on the
 * same track. Returns per-element node params keyed by element id.
 */
export function computeTrackTransitions(
	elements: {
		id: string;
		type: string;
		startTime: number;
		duration: number;
		transitionIn?: ClipTransition;
	}[],
): Map<string, NodeTransitionParams> {
	const result = new Map<string, NodeTransitionParams>();
	const visual = elements
		.filter((e) => e.type === "video" || e.type === "image")
		.slice()
		.sort((a, b) => a.startTime - b.startTime);

	for (let i = 1; i < visual.length; i++) {
		const current = visual[i];
		const previous = visual[i - 1];
		const transition = current.transitionIn;
		if (!transition) continue;
		const gap = current.startTime - (previous.startTime + previous.duration);
		if (Math.abs(gap) > ADJACENT_TOLERANCE_TICKS) continue;

		const wanted = Math.round((transition.duration * TICKS_PER_SECOND) / 2);
		const halfTicks = Math.min(
			wanted,
			Math.floor(previous.duration / 2),
			Math.floor(current.duration / 2),
		);
		if (halfTicks <= 0) continue;

		const node = { type: transition.type, halfTicks };
		result.set(current.id, { ...result.get(current.id), transitionIn: node });
		result.set(previous.id, { ...result.get(previous.id), transitionOut: node });
	}
	return result;
}
