import { useEffect, useMemo, useRef, useState } from "react";
import { isPreviewVideo } from "../format";
import Icon from "../icons";
import type { ScrapeBatchMode, ScrapeProgress, VideoItem, VideoMetadata } from "../types";

interface Props {
  videos: VideoItem[];
  metadataMap: Map<string, VideoMetadata>;
  scrapeProgress: ScrapeProgress | null;
  onRunBatch: (paths: string[], mode: ScrapeBatchMode) => void;
  onCancel: () => void;
  primary?: boolean;
}

function isMetadataIncomplete(meta: VideoMetadata | undefined): boolean {
  if (!meta) return true;
  const hasCover = Boolean(meta.coverPath?.trim());
  const hasPlot = Boolean(meta.plot?.trim());
  const hasActors = meta.actors.length > 0;
  const hasTitle = Boolean(meta.title?.trim());
  const hasUncachedPreviews =
    meta.previewPics.length > 0 &&
    meta.previewPics.every((p) => p.startsWith("http://") || p.startsWith("https://"));
  return !hasCover || !hasPlot || !hasActors || !hasTitle || hasUncachedPreviews;
}

const MODE_DESCRIPTIONS: Record<ScrapeBatchMode, string> = {
  missing: "默认补缺模式：仅抓取从未刮削过的正片（自动跳过 <10 分钟预览短片），优先复用本地缓存。",
  incomplete: "自动找出缺封面、缺剧情、无演员或预览图尚未缓存到本地的正片重新补齐（只增不减安全合并，不丢旧数据）。",
  merge_refresh: "绕过缓存重抓当前列表全部正片，仅补充/更新非空字段，保留已有旧数据不退化。",
  overwrite: "绕过缓存以最新结果完整覆盖旧元数据（适合换代理或换站点后修正错配）。",
};

export default function MetadataBatchButton({
  videos,
  metadataMap,
  scrapeProgress,
  onRunBatch,
  onCancel,
  primary = false,
}: Props) {
  const [open, setOpen] = useState(false);
  const [hoveredMode, setHoveredMode] = useState<ScrapeBatchMode | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setHoveredMode(null);
      return;
    }
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const { validPaths, missingPaths, incompletePaths } = useMemo(() => {
    const valid: string[] = [];
    const missing: string[] = [];
    const incomplete: string[] = [];
    for (const v of videos) {
      // Skip broken files and <10min preview clips from metadata scraping
      if (v.broken || isPreviewVideo(v)) continue;
      valid.push(v.path);
      const m = metadataMap.get(v.path);
      if (!m) {
        missing.push(v.path);
        incomplete.push(v.path);
      } else if (isMetadataIncomplete(m)) {
        incomplete.push(v.path);
      }
    }
    return { validPaths: valid, missingPaths: missing, incompletePaths: incomplete };
  }, [videos, metadataMap]);

  if (scrapeProgress?.running) {
    return (
      <button
        className="chip-toggle danger-chip"
        onClick={onCancel}
        title="立即停止当前的批量元数据任务"
      >
        <Icon name="stop" size={13} />
        停止 ({scrapeProgress.done}/{scrapeProgress.total})
      </button>
    );
  }

  if (validPaths.length === 0) return null;

  const trigger = (mode: ScrapeBatchMode) => {
    setOpen(false);
    if (mode === "missing") {
      onRunBatch(missingPaths, "missing");
    } else if (mode === "incomplete") {
      onRunBatch(incompletePaths, "incomplete");
    } else {
      onRunBatch(validPaths, mode);
    }
  };

  return (
    <div ref={wrapRef} className={`split-meta-btn ${primary ? "is-primary" : ""}`}>
      <button
        type="button"
        className="split-main"
        disabled={missingPaths.length === 0}
        onClick={() => trigger("missing")}
        title={
          missingPaths.length > 0
            ? MODE_DESCRIPTIONS.missing
            : "当前列表正片均已具备元数据，可点击右侧箭头选择「补全残缺内容」或「增量刷新全部」"
        }
      >
        <Icon name="download" size={14} />
        <span>下载缺失元数据{missingPaths.length > 0 ? ` (${missingPaths.length})` : ""}</span>
      </button>
      <button
        type="button"
        className="split-caret"
        onClick={() => setOpen((v) => !v)}
        aria-label="选择批量元数据操作模式"
        title="展开全部 4 种元数据操作模式"
      >
        <Icon name="chevronDown" size={13} />
      </button>

      {open && (
        <div
          className="split-meta-menu compact"
          onMouseLeave={() => setHoveredMode(null)}
        >
          <button
            type="button"
            className="split-meta-item"
            disabled={missingPaths.length === 0}
            title={MODE_DESCRIPTIONS.missing}
            onMouseEnter={() => setHoveredMode("missing")}
            onClick={() => trigger("missing")}
          >
            <div className="split-meta-item-head">
              <strong>下载缺失元数据</strong>
              <span className="split-meta-count">{missingPaths.length} 部</span>
            </div>
          </button>

          <button
            type="button"
            className="split-meta-item"
            disabled={incompletePaths.length === 0}
            title={MODE_DESCRIPTIONS.incomplete}
            onMouseEnter={() => setHoveredMode("incomplete")}
            onClick={() => trigger("incomplete")}
          >
            <div className="split-meta-item-head">
              <strong>补全残缺内容</strong>
              <span className="split-meta-count">{incompletePaths.length} 部</span>
            </div>
          </button>

          <button
            type="button"
            className="split-meta-item"
            title={MODE_DESCRIPTIONS.merge_refresh}
            onMouseEnter={() => setHoveredMode("merge_refresh")}
            onClick={() => trigger("merge_refresh")}
          >
            <div className="split-meta-item-head">
              <strong>增量刷新全部</strong>
              <span className="split-meta-count">{validPaths.length} 部</span>
            </div>
          </button>

          <div className="menu-sep" />

          <button
            type="button"
            className="split-meta-item danger"
            title={MODE_DESCRIPTIONS.overwrite}
            onMouseEnter={() => setHoveredMode("overwrite")}
            onClick={() => trigger("overwrite")}
          >
            <div className="split-meta-item-head">
              <strong>完全重抓覆盖</strong>
              <span className="split-meta-count">{validPaths.length} 部</span>
            </div>
          </button>

          {hoveredMode && (
            <div className="split-meta-hover-tip">
              {MODE_DESCRIPTIONS[hoveredMode]}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
