"use client";

// Organic Hub: the "EN ▾" menu in the editor header. Switches between a video's language versions
// (EN = the main video, DE / FR = copies with translated captions), makes a missing one, or brings
// English changes over to an out-of-date one. Changes made by hand in a version are kept.
// The captions are written by the person's own Claude Code (their Mac), not an API.
import { useEffect, useState } from "react";
import { ChevronDown, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useEditor } from "@/editor/use-editor";
import { keyForProject, langFromKey, videoIdFromKey } from "@/hub/project-map";
import { flushHubSync } from "@/hub/sync";
import type { HubLanguage } from "@/hub/open-hub-video";

type Conflict = { kind: string };
type JobStatus = {
	status: "pending" | "done" | "error";
	results?: { conflicts: Conflict[] }[];
	error?: string | null;
};

/** Polls a translation job until the person's Claude Code saved it (or it failed); max 10 minutes. */
async function waitForJob(videoId: string, jobId: number): Promise<JobStatus> {
	const until = Date.now() + 10 * 60_000;
	while (Date.now() < until) {
		await new Promise((resolve) => setTimeout(resolve, 2500));
		const response = await fetch(`/api/editor/video/${videoId}/translate?job=${jobId}`, {
			credentials: "include",
			cache: "no-store",
		}).catch(() => null);
		const status = response ? ((await response.json().catch(() => null)) as JobStatus | null) : null;
		if (status && status.status !== "pending") return status;
	}
	return { status: "error", error: "Your Claude Code didn't finish within 10 minutes. Is it running?" };
}

export function LanguageMenu() {
	const activeProject = useEditor((e) => e.project.getActive());
	const projectId = activeProject?.metadata.id;
	const [key, setKey] = useState<string | null>(null);
	const [languages, setLanguages] = useState<HubLanguage[]>([]);
	const [busy, setBusy] = useState<string | null>(null);

	useEffect(() => {
		setKey(projectId ? keyForProject(projectId) : null);
	}, [projectId]);

	const videoId = videoIdFromKey(key);
	const current = langFromKey(key) ?? "en";

	async function load(id: string) {
		try {
			const response = await fetch(`/api/editor/video/${id}/translate`, { credentials: "include" });
			if (!response.ok) return;
			const data = (await response.json()) as { languages?: HubLanguage[] };
			setLanguages(data.languages ?? []);
		} catch {
			// the menu just stays empty
		}
	}

	useEffect(() => {
		if (videoId) void load(videoId);
	}, [videoId]);

	if (!videoId || languages.length < 2) return null;

	const open = (code: string) => {
		window.location.href =
			code === "en" ? `/editor/hub?video=${videoId}` : `/editor/hub?video=${videoId}&lang=${code}`;
	};

	async function translate(code: string, name: string) {
		setBusy(code);
		try {
			await flushHubSync(); // the Hub translates the saved English timeline: save it first
			const response = await fetch(`/api/editor/video/${videoId}/translate`, {
				method: "POST",
				credentials: "include",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ langs: [code] }),
			});
			const start = (await response.json().catch(() => ({}))) as { jobId?: number; error?: string };
			if (!response.ok || !start.jobId) throw new Error(start.error ?? `HTTP ${response.status}`);
			// your own Claude Code (on your Mac) writes the captions: wait until it saved them
			const done = await waitForJob(videoId as string, start.jobId);
			if (done.status !== "done") throw new Error(done.error ?? "The translation didn't finish.");
			const kept = done.results?.[0]?.conflicts.length ?? 0;
			if (kept > 0)
				toast.message(`Kept ${kept} change${kept === 1 ? "" : "s"} you made by hand in ${name}`, {
					description: "English changed them too. To re-translate them, use the language tag on the video in the Hub.",
				});
			open(code);
		} catch (error) {
			toast.error(`Couldn't make the ${name} version`, {
				description: error instanceof Error ? error.message : String(error),
			});
			setBusy(null);
		}
	}

	const here = languages.find((l) => l.code === current);

	return (
		<DropdownMenu onOpenChange={(isOpen) => isOpen && void load(videoId)}>
			<DropdownMenuTrigger asChild>
				<Button variant="ghost" size="sm" className="relative h-8 gap-1 px-2 font-mono text-xs" disabled={!!busy}>
					{busy ? <Loader2 className="size-3.5 animate-spin" /> : (here?.short ?? current.toUpperCase())}
					<ChevronDown className="size-3 opacity-60" />
					{here?.outdated && <span className="absolute top-1 right-1 size-1.5 rounded-full bg-amber-500" />}
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="z-100 w-60">
				{languages.map((l) => (
					<DropdownMenuItem
						key={l.code}
						disabled={l.code === current}
						onClick={() => (l.exists ? open(l.code) : void translate(l.code, l.name))}
					>
						<span className="w-6 font-mono text-xs">{l.short}</span>
						<span className="flex-1">{l.exists ? l.name : `Make ${l.name} (translate)`}</span>
						{l.code === current && <span className="text-muted-foreground text-xs">open</span>}
						{l.outdated && <span className="size-1.5 rounded-full bg-amber-500" />}
					</DropdownMenuItem>
				))}
				{languages.some((l) => l.outdated) && <DropdownMenuSeparator />}
				{languages
					.filter((l) => l.outdated)
					.map((l) => (
						<DropdownMenuItem key={`u-${l.code}`} onClick={() => void translate(l.code, l.name)}>
							Update {l.short} from English
						</DropdownMenuItem>
					))}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
