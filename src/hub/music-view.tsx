"use client";

// Organic Hub: "Music" tab. One shared list of songs for the whole team (lives in the Hub).
// Add puts the song on an audio track at the playhead (imported as a normal media file).
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { upload } from "@vercel/blob/client";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { processMediaAssets } from "@/media/processing";
import type { MediaAsset } from "@/media/types";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { mediaTimeFromSeconds } from "@/wasm";
import { cn } from "@/utils/ui";

interface HubAudio {
	id: number | string;
	name: string;
	durationS: number | null;
	url: string;
}

type ListState =
	| { status: "loading" }
	| { status: "ready"; audio: HubAudio[] }
	| { status: "signed-out" }
	| { status: "unavailable" };

const EXT_BY_TYPE: Record<string, string> = {
	"audio/mpeg": "mp3",
	"audio/mp3": "mp3",
	"audio/mp4": "m4a",
	"audio/x-m4a": "m4a",
	"audio/m4a": "m4a",
	"audio/aac": "aac",
	"audio/wav": "wav",
	"audio/x-wav": "wav",
	"audio/wave": "wav",
	"audio/ogg": "ogg",
	"audio/webm": "webm",
};
const ALLOWED_EXT = new Set(["mp3", "m4a", "aac", "wav", "ogg", "webm"]);

function audioExtension(file: File): string | null {
	const fromName = file.name.split(".").pop()?.toLowerCase() ?? "";
	if (ALLOWED_EXT.has(fromName)) return fromName;
	return EXT_BY_TYPE[file.type] ?? null;
}

function contentTypeFor(ext: string, file: File): string {
	if (file.type) return file.type;
	return (
		{ mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", wav: "audio/wav", ogg: "audio/ogg", webm: "audio/webm" }[ext] ??
		"application/octet-stream"
	);
}

function formatLength(seconds: number | null): string {
	if (seconds == null || !Number.isFinite(seconds)) return "";
	const s = Math.round(seconds);
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function readDuration(file: File): Promise<number | null> {
	return new Promise((resolve) => {
		const audio = document.createElement("audio");
		const url = URL.createObjectURL(file);
		const done = (value: number | null) => {
			URL.revokeObjectURL(url);
			resolve(value);
		};
		audio.preload = "metadata";
		audio.onloadedmetadata = () =>
			done(Number.isFinite(audio.duration) ? Math.round(audio.duration * 10) / 10 : null);
		audio.onerror = () => done(null);
		audio.src = url;
	});
}

const musicFileName = (track: HubAudio) =>
	`music ${track.id} - ${track.name.replace(/[\\/:*?"<>|]+/g, "-").slice(0, 80)}`;

export function MusicView() {
	const editor = useEditor();
	const [state, setState] = useState<ListState>({ status: "loading" });
	const [playingId, setPlayingId] = useState<string | null>(null);
	const [busyId, setBusyId] = useState<string | null>(null);
	const [uploading, setUploading] = useState<string | null>(null);
	const [renamingId, setRenamingId] = useState<string | null>(null);
	const [draftName, setDraftName] = useState("");
	const cancelRenameRef = useRef(false);
	const audioRef = useRef<HTMLAudioElement | null>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);

	const load = useCallback(async () => {
		try {
			const response = await fetch("/api/editor/audio", {
				credentials: "include",
				headers: { accept: "application/json" },
			});
			if (response.status === 401 || response.status === 403) {
				setState({ status: "signed-out" });
				return;
			}
			if (!response.ok || !response.headers.get("content-type")?.includes("json")) {
				setState({ status: "unavailable" });
				return;
			}
			const data = (await response.json()) as { audio?: HubAudio[] };
			setState({ status: "ready", audio: data.audio ?? [] });
		} catch {
			setState({ status: "unavailable" });
		}
	}, []);

	useEffect(() => {
		void load();
		return () => {
			audioRef.current?.pause();
		};
	}, [load]);

	// Song links are short-lived signed URLs: when one has expired, reload the list for a fresh link.
	const freshUrl = async (track: HubAudio): Promise<string | null> => {
		try {
			const response = await fetch("/api/editor/audio", {
				credentials: "include",
				headers: { accept: "application/json" },
				cache: "no-store",
			});
			if (!response.ok) return null;
			const data = (await response.json()) as { audio?: HubAudio[] };
			const audio = data.audio ?? [];
			setState({ status: "ready", audio });
			return audio.find((a) => String(a.id) === String(track.id))?.url ?? null;
		} catch {
			return null;
		}
	};

	const togglePlay = async (track: HubAudio) => {
		const id = String(track.id);
		if (!audioRef.current) audioRef.current = new Audio();
		const player = audioRef.current;
		if (playingId === id) {
			player.pause();
			setPlayingId(null);
			return;
		}
		player.onended = () => setPlayingId(null);
		const tryPlay = async (url: string) => {
			player.src = url;
			await player.play();
			setPlayingId(id);
		};
		try {
			await tryPlay(track.url);
		} catch (error) {
			// Clicked another song before this one started: not an error.
			if (error instanceof DOMException && error.name === "AbortError") return;
			const url = await freshUrl(track);
			try {
				if (!url) throw new Error("no link");
				await tryPlay(url);
			} catch (retryError) {
				if (retryError instanceof DOMException && retryError.name === "AbortError") return;
				toast.error("Couldn't play this song");
			}
		}
	};

	const addToTimeline = async (track: HubAudio) => {
		const project = editor.project.getActiveOrNull();
		if (!project) return;
		const id = String(track.id);
		setBusyId(id);
		try {
			const fileName = musicFileName(track);
			let asset: MediaAsset | null =
				editor.media.getAssets().find((a) => a.name.startsWith(`music ${track.id} - `)) ?? null;
			if (!asset) {
				let response = await fetch(track.url).catch(() => null);
				if (!response?.ok) {
					const url = await freshUrl(track);
					if (url) response = await fetch(url);
				}
				if (!response?.ok) throw new Error(`HTTP ${response?.status ?? "network error"}`);
				const blob = await response.blob();
				const type = blob.type.startsWith("audio/") ? blob.type : "audio/mpeg";
				const file = new File([blob], fileName, { type });
				const [processed] = await processMediaAssets({ files: [file] });
				if (!processed) throw new Error("could not read the audio file");
				asset = await editor.media.addMediaAsset({
					projectId: project.metadata.id,
					asset: processed,
				});
				if (!asset) throw new Error("could not save it (browser storage full?)");
			}
			const seconds = asset.duration ?? track.durationS ?? 10;
			const element = buildElementFromMedia({
				mediaId: asset.id,
				mediaType: "audio",
				name: track.name,
				duration: mediaTimeFromSeconds({ seconds }),
				startTime: editor.playback.getCurrentTime(),
			});
			editor.timeline.insertElement({
				element,
				placement: { mode: "auto", trackType: "audio" },
			});
		} catch (error) {
			toast.error(`Couldn't add "${track.name}"`, {
				description: error instanceof Error ? error.message : undefined,
			});
		} finally {
			setBusyId(null);
		}
	};

	const startRename = (track: HubAudio) => {
		cancelRenameRef.current = false;
		setRenamingId(String(track.id));
		setDraftName(track.name);
	};

	const saveRename = async (track: HubAudio) => {
		const name = draftName.trim();
		setRenamingId(null);
		if (cancelRenameRef.current) return;
		cancelRenameRef.current = true;
		if (!name || name === track.name) return;
		const setName = (value: string) =>
			setState((prev) =>
				prev.status === "ready"
					? {
							status: "ready",
							audio: prev.audio.map((a) => (a.id === track.id ? { ...a, name: value } : a)),
						}
					: prev,
			);
		setName(name);
		try {
			const response = await fetch(`/api/editor/audio/${encodeURIComponent(String(track.id))}`, {
				method: "PATCH",
				credentials: "include",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ name }),
			});
			if (response.status === 401) throw new Error("Sign in to the Hub first");
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
		} catch (error) {
			setName(track.name);
			toast.error("Couldn't rename it", {
				description: error instanceof Error ? error.message : undefined,
			});
		}
	};

	const remove = async (track: HubAudio) => {
		if (!window.confirm(`Delete "${track.name}" from the shared music list for everyone?`)) return;
		const response = await fetch(`/api/editor/audio/${encodeURIComponent(String(track.id))}`, {
			method: "DELETE",
			credentials: "include",
		});
		if (!response.ok) {
			toast.error(response.status === 401 ? "Sign in to the Hub first" : "Couldn't delete it");
			return;
		}
		if (playingId === String(track.id)) {
			audioRef.current?.pause();
			setPlayingId(null);
		}
		setState((prev) =>
			prev.status === "ready"
				? { status: "ready", audio: prev.audio.filter((a) => a.id !== track.id) }
				: prev,
		);
	};

	const handleFiles = async (files: FileList | null) => {
		const list = Array.from(files ?? []);
		for (const file of list) {
			const ext = audioExtension(file);
			if (!ext) {
				toast.error(`${file.name}: use mp3, m4a, aac, wav, ogg or webm`);
				continue;
			}
			setUploading(file.name);
			try {
				const durationS = await readDuration(file);
				const uuid = crypto.randomUUID();
				const pathname = `media/audio/${uuid}.${ext}`;
				await upload(pathname, file, {
					access: "private",
					handleUploadUrl: "/api/blob-upload",
					contentType: contentTypeFor(ext, file),
				});
				const name = file.name.replace(/\.[a-z0-9]{2,4}$/i, "");
				const response = await fetch("/api/editor/audio", {
					method: "POST",
					credentials: "include",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ name, fileUrl: `/${pathname}`, durationS }),
				});
				if (response.status === 401) throw new Error("Sign in to the Hub first");
				if (!response.ok) throw new Error(`HTTP ${response.status}`);
				const created = (await response.json()) as HubAudio;
				setState((prev) =>
					prev.status === "ready" ? { status: "ready", audio: [created, ...prev.audio] } : prev,
				);
			} catch (error) {
				toast.error(`Upload failed: ${file.name}`, {
					description: error instanceof Error ? error.message : undefined,
				});
			} finally {
				setUploading(null);
			}
		}
		if (fileInputRef.current) fileInputRef.current.value = "";
	};

	const canUpload = state.status === "ready" && !uploading;

	return (
		<PanelView
			title="Music"
			actions={
				<Button
					variant="text"
					size="sm"
					disabled={!canUpload}
					onClick={() => fileInputRef.current?.click()}
				>
					{uploading ? "Uploading..." : "Upload"}
				</Button>
			}
		>
			<input
				ref={fileInputRef}
				type="file"
				accept="audio/*,.mp3,.m4a,.aac,.wav,.ogg,.webm"
				multiple
				className="hidden"
				onChange={(e) => handleFiles(e.target.files)}
			/>
			<div className="flex flex-col gap-1 pb-4">
				{state.status === "loading" && (
					<p className="text-muted-foreground p-2 text-xs">Loading music...</p>
				)}
				{state.status === "signed-out" && (
					<p className="text-muted-foreground p-2 text-xs">
						Sign in to the Hub to see the team&apos;s music.
					</p>
				)}
				{state.status === "unavailable" && (
					<p className="text-muted-foreground p-2 text-xs">
						The shared music list is only available when the editor is opened from the Hub.
					</p>
				)}
				{state.status === "ready" && state.audio.length === 0 && (
					<p className="text-muted-foreground p-2 text-xs">
						No music yet. Upload an mp3/m4a/wav to share it with the team.
					</p>
				)}
				{uploading && (
					<p className="text-muted-foreground px-2 text-xs">Uploading {uploading}...</p>
				)}
				{state.status === "ready" &&
					state.audio.map((track) => {
						const id = String(track.id);
						const isPlaying = playingId === id;
						return (
							<div
								key={id}
								className={cn(
									"flex items-center gap-2 rounded-sm px-2 py-1.5 hover:bg-accent",
									isPlaying && "bg-accent",
								)}
							>
								<button
									type="button"
									onClick={() => togglePlay(track)}
									className="flex size-7 shrink-0 items-center justify-center rounded-full border text-xs"
									aria-label={isPlaying ? "Pause" : "Play"}
									title={isPlaying ? "Pause" : "Play"}
								>
									{isPlaying ? "❚❚" : "▶"}
								</button>
								<div className="min-w-0 flex-1">
									{renamingId === id ? (
										<input
											autoFocus
											value={draftName}
											maxLength={200}
											onChange={(e) => setDraftName(e.target.value)}
											onFocus={(e) => e.target.select()}
											onBlur={() => saveRename(track)}
											onKeyDown={(e) => {
												e.stopPropagation();
												if (e.key === "Enter") e.currentTarget.blur();
												if (e.key === "Escape") {
													cancelRenameRef.current = true;
													setRenamingId(null);
												}
											}}
											className="bg-background w-full rounded-sm border px-1 py-0.5 text-xs outline-none"
											aria-label="New song name"
										/>
									) : (
										<div
											className="truncate text-xs"
											title={`${track.name} (double-click to rename)`}
											onDoubleClick={() => startRename(track)}
										>
											{track.name}
										</div>
									)}
									<div className="text-muted-foreground text-[11px] tabular-nums">
										{formatLength(track.durationS)}
									</div>
								</div>
								<Button
									variant="outline"
									size="sm"
									className="h-7 px-2 text-xs"
									disabled={busyId === id}
									onClick={() => addToTimeline(track)}
									title="Add to an audio track at the playhead"
								>
									{busyId === id ? "..." : "+ Add"}
								</Button>
								<button
									type="button"
									className="text-muted-foreground hover:text-foreground text-xs"
									onClick={() => startRename(track)}
									aria-label={`Rename ${track.name}`}
									title="Rename (for everyone)"
								>
									✎
								</button>
								<button
									type="button"
									className="text-muted-foreground hover:text-foreground text-xs"
									onClick={() => remove(track)}
									aria-label={`Delete ${track.name}`}
									title="Delete for everyone"
								>
									✕
								</button>
							</div>
						);
					})}
			</div>
		</PanelView>
	);
}
