import { useCallback, useEffect, useRef, useState } from "react";

export type PointerDragPayload =
  | { kind: "videos"; paths: string[]; label: string }
  | { kind: "folder"; rootId: number; relDir: string; name: string };

export interface DropTargetInfo {
  key: string;
  mode: "folder" | "promote_top";
  rootId: number;
  relDir: string;
  label: string;
}

export interface ActivePointerDrag {
  payload: PointerDragPayload;
  x: number;
  y: number;
  target: DropTargetInfo | null;
}

interface Options {
  onDropVideos: (paths: string[], targetRootId: number, targetRelDir: string) => void;
  onDropFolder: (srcRootId: number, srcRelDir: string, name: string, targetRootId: number, targetRelDir: string) => void;
  onPromoteFolderToTop: (srcRootId: number, srcRelDir: string, name: string) => void;
  onAutoExpand?: (dropKey: string) => void;
}

const DRAG_THRESHOLD_PX = 6;

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(target.closest("button, input, select, textarea, a, [data-no-drag='1']"));
}

function isValidDrop(payload: PointerDragPayload, candidate: DropTargetInfo): boolean {
  if (candidate.mode === "promote_top") {
    // Only subfolders (relDir !== "") can be promoted to a top-level virtual folder
    return payload.kind === "folder" && payload.relDir.length > 0;
  }
  if (payload.kind === "videos") {
    return candidate.rootId > 0;
  }
  // Folder onto folder/root validation
  if (payload.relDir === "") {
    // Moving a root's contents: cannot drop onto the same root or any subfolder inside itself
    return candidate.rootId !== payload.rootId;
  }
  if (candidate.rootId === payload.rootId) {
    if (candidate.relDir === payload.relDir) return false;
    if (candidate.relDir.startsWith(`${payload.relDir}/`)) return false;
    // Dropping directly onto its immediate parent is a no-op
    const currentParent = payload.relDir.includes("/")
      ? payload.relDir.slice(0, payload.relDir.lastIndexOf("/"))
      : "";
    if (candidate.relDir === currentParent) return false;
  }
  return candidate.rootId > 0;
}

function hitTestDropTarget(x: number, y: number): DropTargetInfo | null {
  const el = document.elementFromPoint(x, y);
  if (!el) return null;
  const row = el.closest<HTMLElement>("[data-drop-key]");
  if (!row) return null;
  const key = row.dataset.dropKey ?? "";
  const mode = row.dataset.dropMode === "promote_top" ? "promote_top" : "folder";
  const rootId = Number(row.dataset.dropRoot ?? "0");
  const relDir = row.dataset.dropDir ?? "";
  const label = row.dataset.dropLabel ?? "";
  if (!key) return null;
  return { key, mode, rootId, relDir, label };
}

export function usePointerDrag({
  onDropVideos,
  onDropFolder,
  onPromoteFolderToTop,
  onAutoExpand,
}: Options) {
  const [drag, setDrag] = useState<ActivePointerDrag | null>(null);
  const callbacksRef = useRef({ onDropVideos, onDropFolder, onPromoteFolderToTop, onAutoExpand });
  callbacksRef.current = { onDropVideos, onDropFolder, onPromoteFolderToTop, onAutoExpand };

  const activeRef = useRef<ActivePointerDrag | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const lastHoverKeyRef = useRef<string | null>(null);

  const clearHoverTimer = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    lastHoverKeyRef.current = null;
  };

  useEffect(() => {
    document.body.classList.toggle("is-pointer-dragging", drag !== null);
    return () => {
      document.body.classList.remove("is-pointer-dragging");
    };
  }, [drag !== null]);

  const begin = useCallback((e: React.MouseEvent, payload: PointerDragPayload) => {
    if (e.button !== 0 || isInteractiveTarget(e.target)) return;

    const startX = e.clientX;
    const startY = e.clientY;
    let started = false;

    const cleanup = () => {
      clearHoverTimer();
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onCancel);
    };

    const finishDrag = (commit: boolean) => {
      cleanup();
      const cur = activeRef.current;
      activeRef.current = null;
      setDrag(null);

      if (started) {
        // Suppress the trailing click fired right after mouseup so releasing a drag never triggers onClick
        const suppress = (ev: MouseEvent) => {
          ev.preventDefault();
          ev.stopPropagation();
        };
        window.addEventListener("click", suppress, { capture: true, once: true });
        window.setTimeout(() => {
          window.removeEventListener("click", suppress, { capture: true });
        }, 120);
      }

      if (!commit || !cur || !cur.target) return;
      const { target, payload: p } = cur;
      const cbs = callbacksRef.current;
      if (p.kind === "videos" && target.mode === "folder") {
        cbs.onDropVideos(p.paths, target.rootId, target.relDir);
      } else if (p.kind === "folder") {
        if (target.mode === "promote_top") {
          cbs.onPromoteFolderToTop(p.rootId, p.relDir, p.name);
        } else {
          cbs.onDropFolder(p.rootId, p.relDir, p.name, target.rootId, target.relDir);
        }
      }
    };

    const onMove = (ev: MouseEvent) => {
      if (!started) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD_PX) {
          return;
        }
        started = true;
      }
      const rawTarget = hitTestDropTarget(ev.clientX, ev.clientY);
      const validTarget = rawTarget && isValidDrop(payload, rawTarget) ? rawTarget : null;

      // Auto-expand collapsed folder after hovering over it for 550ms
      const nextKey = validTarget?.mode === "folder" ? validTarget.key : null;
      if (nextKey !== lastHoverKeyRef.current) {
        clearHoverTimer();
        lastHoverKeyRef.current = nextKey;
        if (nextKey) {
          hoverTimerRef.current = window.setTimeout(() => {
            callbacksRef.current.onAutoExpand?.(nextKey);
          }, 550);
        }
      }

      const state: ActivePointerDrag = {
        payload,
        x: ev.clientX,
        y: ev.clientY,
        target: validTarget,
      };
      activeRef.current = state;
      setDrag(state);
    };

    const onUp = () => finishDrag(true);
    const onCancel = () => finishDrag(false);
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") finishDrag(false);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", onCancel);
  }, []);

  const startVideoDrag = useCallback(
    (e: React.MouseEvent, paths: string[], label: string) => {
      if (paths.length === 0) return;
      begin(e, { kind: "videos", paths, label });
    },
    [begin],
  );

  const startFolderDrag = useCallback(
    (e: React.MouseEvent, rootId: number, relDir: string, name: string) => {
      begin(e, { kind: "folder", rootId, relDir, name });
    },
    [begin],
  );

  return {
    drag,
    activeDropKey: drag?.target?.key ?? null,
    startVideoDrag,
    startFolderDrag,
  };
}
