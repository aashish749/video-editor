"use client";

// Organic Hub: Speed (0.25x-4x) and Volume (0-200%) sliders for the selected clip.
// They reuse OpenCut's own retime + volume (dB) params, so preview and export follow.
import { useEffect, useRef, useState } from "react";
import { Slider } from "@/components/ui/slider";
import { useEditor } from "@/editor/use-editor";
import { buildConstantRetime } from "@/retime";
import { DEFAULT_RETIME_RATE } from "@/retime/rate";
import type { AudioElement, VideoElement } from "@/timeline";
import { VOLUME_DB_MAX, VOLUME_DB_MIN } from "@/timeline/audio-constants";

const MIN_SPEED = 0.25;
const MAX_SPEED = 4;
const MAX_VOLUME_PERCENT = 200;

// Speed slider runs on a log2 scale so 1x sits in the middle (0.25 ... 1 ... 4).
const speedToSlider = (rate: number) =>
	Math.log2(Math.min(MAX_SPEED, Math.max(MIN_SPEED, rate)));
const sliderToSpeed = (value: number) =>
	Math.round(2 ** value * 100) / 100;

const percentToDb = (percent: number) =>
	percent <= 0
		? VOLUME_DB_MIN
		: Math.min(VOLUME_DB_MAX, Math.max(VOLUME_DB_MIN, 20 * Math.log10(percent / 100)));
const dbToPercent = (db: number) =>
	db <= VOLUME_DB_MIN ? 0 : Math.round(10 ** (db / 20) * 100);

function SliderRow({
	label,
	valueLabel,
	children,
}: {
	label: string;
	valueLabel: string;
	children: React.ReactNode;
}) {
	return (
		<div className="flex flex-col gap-2 px-3 pt-3 pb-1">
			<div className="flex items-center justify-between text-xs">
				<span className="text-muted-foreground">{label}</span>
				<span className="tabular-nums">{valueLabel}</span>
			</div>
			{children}
		</div>
	);
}

export function SpeedSlider({
	element,
	trackId,
}: {
	element: AudioElement | VideoElement;
	trackId: string;
}) {
	const editor = useEditor();
	const committedRate = element.retime?.rate ?? DEFAULT_RETIME_RATE;
	const maintainPitch = element.retime?.maintainPitch ?? false;
	const [draft, setDraft] = useState<number | null>(null);
	const rate = draft ?? committedRate;

	const buildRetime = (nextRate: number) =>
		nextRate === DEFAULT_RETIME_RATE && !maintainPitch
			? undefined
			: buildConstantRetime({ rate: nextRate, maintainPitch });

	return (
		<SliderRow label="Speed" valueLabel={`${rate.toFixed(2)}x`}>
			<Slider
				min={speedToSlider(MIN_SPEED)}
				max={speedToSlider(MAX_SPEED)}
				step={0.01}
				value={[speedToSlider(rate)]}
				onValueChange={([value]) => {
					const nextRate = sliderToSpeed(value);
					setDraft(nextRate);
					editor.timeline.previewElements({
						updates: [
							{ trackId, elementId: element.id, updates: { retime: buildRetime(nextRate) } },
						],
					});
				}}
				onValueCommit={([value]) => {
					const nextRate = sliderToSpeed(value);
					setDraft(null);
					editor.timeline.updateElementRetime({
						trackId,
						elementId: element.id,
						retime: buildRetime(nextRate),
					});
				}}
				aria-label="Speed"
			/>
		</SliderRow>
	);
}

export function VolumeSlider({
	element,
	trackId,
}: {
	element: AudioElement | VideoElement;
	trackId: string;
}) {
	const editor = useEditor();
	const committedDb = Number(element.params.volume ?? 0);
	const committedMuted = element.params.muted === true;
	const committedPercent = committedMuted ? 0 : dbToPercent(committedDb);
	const [draft, setDraft] = useState<number | null>(null);
	const percent = draft ?? committedPercent;
	const latest = useRef(element);
	useEffect(() => {
		latest.current = element;
	}, [element]);

	const paramsFor = (nextPercent: number) => ({
		...latest.current.params,
		volume: percentToDb(nextPercent),
		muted: nextPercent <= 0,
	});

	return (
		<SliderRow label="Volume" valueLabel={percent <= 0 ? "Muted" : `${percent}%`}>
			<Slider
				min={0}
				max={MAX_VOLUME_PERCENT}
				step={1}
				value={[percent]}
				onValueChange={([value]) => {
					setDraft(value);
					editor.timeline.previewElements({
						updates: [
							{ trackId, elementId: element.id, updates: { params: paramsFor(value) } },
						],
					});
				}}
				onValueCommit={([value]) => {
					setDraft(null);
					editor.timeline.updateElements({
						updates: [
							{
								trackId,
								elementId: element.id,
								patch: {
									params: { volume: percentToDb(value), muted: value <= 0 },
								},
							},
						],
					});
				}}
				aria-label="Volume"
			/>
		</SliderRow>
	);
}
