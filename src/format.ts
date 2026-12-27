import { convertFileSrc } from "@tauri-apps/api/core";
import type { FolderTreeNode, MediaTrack, SortState, VideoItem, VirtualFolder } from "./types";

/** Resolves either a remote http(s)/data URL or a local file path into an <img>/<video> src. */
export function resolveMediaSrc(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith("http://") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("data:") ||
    trimmed.startsWith("blob:")
  ) {
    return trimmed;
  }
  return convertFileSrc(trimmed);
}

const naturalCollator = new Intl.Collator("zh-CN", {
  numeric: true,
  sensitivity: "base",
});

export function naturalCompare(a: string, b: string): number {
  return naturalCollator.compare(a, b);
}

export function displayTitle(video: Pick<VideoItem, "title" | "customTitle">): string {
  return video.customTitle?.trim() || video.title;
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value >= 100 || i === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[i]}`;
}

export function formatDateTime(ts: number | null): string {
  if (!ts) return "—";
  const d = new Date(ts * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatClockTime(ts: number): string {
  if (!ts) return "—";
  const d = new Date(ts * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function localDateKey(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function formatWatchDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0 分钟";
  const totalMin = Math.round(seconds / 60);
  if (totalMin < 1) return `${Math.max(1, Math.round(seconds))} 秒`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m} 分钟`;
  if (m === 0) return `${h} 小时`;
  return `${h}h ${m}m`;
}

export function parseTags(raw: string): string[] {
  return raw
    .split(/[,，\n#]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export type TextSegment =
  | { type: "text"; value: string }
  | { type: "time"; label: string; seconds: number };

/** Parses `[MM:SS]`, `[HH:MM:SS]`, or standalone `MM:SS` / `HH:MM:SS` timestamps into clickable tokens. */
export function parseTimestampTokens(text: string): TextSegment[] {
  if (!text) return [];
  const re = /\[?(\d{1,2}):([0-5]\d)(?::([0-5]\d))?\]?/g;
  const out: TextSegment[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const start = match.index;
    const raw = match[0];
    // Avoid matching dates like 2026-12-25 or numbers attached to digits
    const before = start > 0 ? text[start - 1] : "";
    const after = start + raw.length < text.length ? text[start + raw.length] : "";
    if (/\d/.test(before) || /\d/.test(after)) continue;

    if (start > lastIdx) {
      out.push({ type: "text", value: text.slice(lastIdx, start) });
    }
    const a = Number(match[1]);
    const b = Number(match[2]);
    const c = match[3] !== undefined ? Number(match[3]) : null;
    const seconds = c !== null ? a * 3600 + b * 60 + c : a * 60 + b;
    const label = c !== null ? `${a}:${match[2]}:${match[3]}` : `${a}:${match[2]}`;
    out.push({ type: "time", label, seconds });
    lastIdx = start + raw.length;
  }
  if (lastIdx < text.length) {
    out.push({ type: "text", value: text.slice(lastIdx) });
  }
  return out;
}

export function resolutionBadge(width: number, height: number): string {
  if (!width || !height) return "";
  if (height >= 2000 || width >= 3800) return "4K";
  if (height >= 1400) return "2K";
  if (height >= 1000) return "1080P";
  if (height >= 700) return "720P";
  if (height >= 450) return "480P";
  return `${height}P`;
}

export function resolutionTier(width: number, height: number): "4K" | "1080P" | "720P" | "SD" | "UNKNOWN" {
  if (!width || !height) return "UNKNOWN";
  if (height >= 2000 || width >= 3800) return "4K";
  if (height >= 1000) return "1080P";
  if (height >= 700) return "720P";
  return "SD";
}

export const PREVIEW_DURATION_SECS = 600;

export function isPreviewVideo(video: { duration: number }): boolean {
  return video.duration > 0 && video.duration < PREVIEW_DURATION_SECS;
}

export function progressPercent(video: VideoItem): number {
  if (video.completed) return 100;
  if (video.duration <= 0 || video.position <= 1) return 0;
  return Math.min(100, Math.round((video.position / video.duration) * 100));
}

export function sortVideos(
  videos: VideoItem[],
  sort: SortState,
  ratingMap?: Map<string, number>,
): VideoItem[] {
  const dir = sort.asc ? 1 : -1;
  return [...videos].sort((a, b) => {
    switch (sort.key) {
      case "title":
        return naturalCompare(displayTitle(a), displayTitle(b)) * dir;
      case "addedAt":
        return (a.addedAt - b.addedAt) * dir;
      case "modifiedAt":
        return (a.modifiedAt - b.modifiedAt) * dir;
      case "duration":
        return (a.duration - b.duration) * dir;
      case "fileSize":
        return (a.fileSize - b.fileSize) * dir;
      case "lastPlayedAt":
        return ((a.lastPlayedAt ?? 0) - (b.lastPlayedAt ?? 0)) * dir;
      case "playCount":
        if (a.playCount === b.playCount) return naturalCompare(displayTitle(a), displayTitle(b));
        return (a.playCount - b.playCount) * dir;
      case "rating": {
        const ra = ratingMap?.get(a.path) ?? -1;
        const rb = ratingMap?.get(b.path) ?? -1;
        if (ra === rb) return naturalCompare(displayTitle(a), displayTitle(b));
        return (ra - rb) * dir;
      }
    }
  });
}

export function isVirtualRoot(root: { path: string } | undefined | null): boolean {
  return Boolean(root?.path.startsWith("virtual://"));
}

export function effectiveRootId(video: Pick<VideoItem, "rootId" | "virtualRootId">): number {
  return video.virtualRootId ?? video.rootId;
}

export function effectiveRelDir(video: Pick<VideoItem, "relDir" | "virtualDir">): string {
  return video.virtualDir ?? video.relDir;
}

export function isVirtualMoved(
  video: Pick<VideoItem, "rootId" | "relDir" | "virtualRootId" | "virtualDir">,
): boolean {
  return (
    (video.virtualRootId !== null && video.virtualRootId !== video.rootId) ||
    (video.virtualDir !== null && video.virtualDir !== video.relDir)
  );
}

export function buildFolderTree(
  rootId: number,
  videos: VideoItem[],
  virtualFolders?: VirtualFolder[],
): FolderTreeNode[] {
  const nodeMap = new Map<string, FolderTreeNode>();
  const roots: FolderTreeNode[] = [];

  const ensureNode = (relDir: string): FolderTreeNode => {
    const existing = nodeMap.get(relDir);
    if (existing) return existing;
    const parts = relDir.split("/");
    const name = parts[parts.length - 1];
    const node: FolderTreeNode = {
      name,
      relDir,
      rootId,
      directCount: 0,
      totalCount: 0,
      children: [],
    };
    nodeMap.set(relDir, node);
    if (parts.length === 1) {
      roots.push(node);
    } else {
      const parentDir = parts.slice(0, -1).join("/");
      const parent = ensureNode(parentDir);
      parent.children.push(node);
    }
    return node;
  };

  if (virtualFolders) {
    for (const vf of virtualFolders) {
      if (vf.rootId === rootId && vf.relDir) {
        ensureNode(vf.relDir);
      }
    }
  }

  for (const v of videos) {
    const effRoot = effectiveRootId(v);
    const effDir = effectiveRelDir(v);
    if (effRoot !== rootId || !effDir) continue;
    const leaf = ensureNode(effDir);
    leaf.directCount += 1;
    const parts = effDir.split("/");
    for (let i = 1; i <= parts.length; i++) {
      const ancestor = ensureNode(parts.slice(0, i).join("/"));
      ancestor.totalCount += 1;
    }
  }

  const sortTree = (nodes: FolderTreeNode[]) => {
    nodes.sort((a, b) => naturalCompare(a.name, b.name));
    for (const n of nodes) sortTree(n.children);
  };
  sortTree(roots);
  return roots;
}

export function channelLabel(channels: number): string {
  if (!channels || channels <= 0) return "";
  if (channels === 6) return "5.1";
  if (channels === 8) return "7.1";
  if (channels === 2) return "2.0";
  return `${channels}ch`;
}

export function trackDisplayName(t: MediaTrack): string {
  const parts: string[] = [];
  if (t.title) {
    parts.push(t.title);
  } else if (t.external && t.externalFilename) {
    const base = t.externalFilename.split(/[/\\]/).pop() ?? t.externalFilename;
    parts.push(base);
  }
  if (t.lang && !parts.some((p) => p.toLowerCase().includes(t.lang.toLowerCase()))) {
    parts.push(t.lang.toUpperCase());
  }
  if (t.codec) {
    parts.push(t.codec.toUpperCase());
  }
  if (t.trackType === "audio" && t.channels > 0) {
    parts.push(channelLabel(t.channels));
  }
  if (t.external) {
    parts.push("外挂");
  }
  return parts.length ? `#${t.id} ${parts.join(" · ")}` : `轨道 #${t.id}`;
}
