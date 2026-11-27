"use client";

// Organic Hub: Transitions tab. Four transitions only (Zoom in, Zoom out, Fade, Slide left).
// Click one to put it on the cut nearest the playhead (main track), or apply to all cuts.
import { useMemo, useState } from "react";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { cn } from "@/utils/ui";
import { mediaTimeFromSeconds, mediaTimeToSeconds, type MediaTime } from "@/wasm";
import {
	DEFAULT_TRANSITION_DURATION,
	TRANSITIONS,
	getTransitionLabel,
	type ClipTransition,
	type TransitionType,
} from "@/transitions";

interface Cut {
	time: number;
	trackId: string;
	elementId: string;
	fromName: string;
	toName: string;
	transition?: ClipTransition;
}

const ADJACENT_TOLERANCE_SECONDS = 1 / 30;

function formatSeconds(seconds: number): string {
	const m = Math.floor(seconds / 60);
	const s = seconds - m * 60;
	return `${m}:${s.toFixed(1).padStart(4, "0")}`;
}

function TransitionIcon({ type }: { type: TransitionType }) {
	const box = "absolute rounded-[3px] border border-white/80";
	return (
		<div className="relative size-full overflow-hidden rounded bg-gradient-to-br from-zinc-700 to-zinc-900">
			{type === "zoom-in" && (
				<>
					<div className={cn(box, "inset-[30%] bg-sky-400/50")} />
					<div className={cn(box, "inset-[12%] border-dashed")} />
				</>
			)}
			{type === "zoom-out" && (
				<>
					<div className={cn(box, "inset-[12%] bg-sky-400/50")} />
					<div className={cn(box, "inset-[30%] border-dashed")} />
				</>
			)}
			{type === "fade" && (
				<div className="absolute inset-0 bg-gradient-to-r from-amber-400/70 to-sky-400/70" />
			)}
			{type === "slide-left" && (
				<>
					<div className={cn(box, "inset-y-[20%] left-[-20%] w-[55%] bg-amber-400/60")} />
					<div className={cn(box, "inset-y-[20%] left-[40%] w-[55%] bg-sky-400/60")} />
				</>
			)}
		</div>
	);
}

export function TransitionsView() {
	const editor = useEditor();
	const mainTrack = useEditor((e) => e.scenes.getActiveSceneOrNull()?.tracks.main ?? null);
	const currentTime = useEditor((e) => e.playback.getCurrentTime());
	const [duration, setDuration] = useState(DEFAULT_TRANSITION_DURATION);

	const cuts = useMemo<Cut[]>(() => {
		if (!mainTrack) return [];
		const visual = mainTrack.elements
			.filter((e) => e.type === "video" || e.type === "image")
			.slice()
			.sort((a, b) => a.startTime - b.startTime);
		const result: Cut[] = [];
		for (let i = 1; i < visual.length; i++) {
			const prev = visual[i - 1];
			const el = visual[i];
			const prevEnd = mediaTimeToSeconds({ time: (prev.startTime + prev.duration) as MediaTime });
			const start = mediaTimeToSeconds({ time: el.startTime });
			if (Math.abs(start - prevEnd) > ADJACENT_TOLERANCE_SECONDS) continue;
			result.push({
				time: start,
				trackId: mainTrack.id,
				elementId: el.id,
				fromName: prev.name,
				toName: el.name,
				transition: el.transitionIn,
			});
		}
		return result;
	}, [mainTrack]);

	const now = mediaTimeToSeconds({ time: currentTime });
	const targetCut = useMemo(() => {
		let best: Cut | null = null;
		for (const cut of cuts) {
			if (!best || Math.abs(cut.time - now) < Math.abs(best.time - now)) best = cut;
		}
		return best;
	}, [cuts, now]);

	const setTransition = (targets: Cut[], transition: ClipTransition | undefined) => {
		if (targets.length === 0) return;
		editor.timeline.updateElements({
			updates: targets.map((cut) => ({
				trackId: cut.trackId,
				elementId: cut.elementId,
				patch: { transitionIn: transition },
			})),
		});
	};

	const apply = (type: TransitionType) => {
		if (targetCut) setTransition([targetCut], { type, duration });
	};

	return (
		<PanelView title="Transitions">
			<div className="flex flex-col gap-3 pb-4">
				<p className="text-muted-foreground text-xs leading-relaxed">
					{cuts.length === 0
						? "Put at least two clips next to each other on the main track to add a transition."
						: targetCut
							? `Click a transition to put it on the cut at ${formatSeconds(targetCut.time)} (the cut nearest the playhead).`
							: ""}
				</p>
				<div className="grid grid-cols-2 gap-2">
					{TRANSITIONS.map((t) => (
						<button
							key={t.type}
							type="button"
							title={t.hint}
							disabled={!targetCut}
							onClick={() => apply(t.type)}
							className={cn(
								"group flex flex-col gap-1 rounded-md border p-1.5 text-left transition-colors hover:bg-accent disabled:opacity-50",
								targetCut?.transition?.type === t.type && "border-primary",
							)}
						>
							<div className="aspect-video w-full">
								<TransitionIcon type={t.type} />
							</div>
							<span className="text-xs font-medium">{t.label}</span>
						</button>
					))}
				</div>

				<div className="flex items-center gap-2 text-xs">
					<span className="text-muted-foreground">Length</span>
					<input
						type="range"
						min={0.2}
						max={1.5}
						step={0.1}
						value={duration}
						onChange={(e) => setDuration(Number(e.target.value))}
						className="flex-1"
						aria-label="Transition length"
					/>
					<span className="w-9 text-right tabular-nums">{duration.toFixed(1)}s</span>
				</div>

				{cuts.length > 0 && (
					<div className="flex flex-wrap gap-1.5">
						{TRANSITIONS.map((t) => (
							<Button
								key={t.type}
								variant="outline"
								size="sm"
								className="h-7 px-2 text-xs"
								onClick={() => setTransition(cuts, { type: t.type, duration })}
							>
								{t.label} on all cuts
							</Button>
						))}
						<Button
							variant="ghost"
							size="sm"
							className="h-7 px-2 text-xs"
							onClick={() => setTransition(cuts.filter((c) => c.transition), undefined)}
						>
							Remove all
						</Button>
					</div>
				)}

				{cuts.length > 0 && (
					<div className="flex flex-col gap-1">
						<span className="text-muted-foreground text-xs">Cuts on the main track</span>
						{cuts.map((cut, index) => (
							<div
								key={cut.elementId}
								className={cn(
									"flex items-center gap-2 rounded border px-2 py-1 text-xs",
									cut === targetCut && "border-primary/60 bg-accent/50",
								)}
							>
								<button
									type="button"
									className="flex-1 truncate text-left hover:underline"
									title="Move the playhead to this cut"
									onClick={() =>
										editor.playback.seek({ time: mediaTimeFromSeconds({ seconds: cut.time }) })
									}
								>
									{index + 1}. {formatSeconds(cut.time)}{" "}
									<span className="text-muted-foreground">
										{cut.transition
											? `${getTransitionLabel(cut.transition.type)} ${cut.transition.duration.toFixed(1)}s`
											: "hard cut"}
									</span>
								</button>
								{cut.transition && (
									<button
										type="button"
										className="text-muted-foreground hover:text-foreground"
										onClick={() => setTransition([cut], undefined)}
										aria-label="Remove transition"
									>
										✕
									</button>
								)}
							</div>
						))}
					</div>
				)}
			</div>
		</PanelView>
	);
}
