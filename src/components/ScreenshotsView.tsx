import { useEffect, useMemo, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { displayTitle, formatBytes, formatDateTime, formatTime } from "../format";
import Icon from "../icons";
import type { ScreenshotItem, VideoItem } from "../types";

interface Props {
  screenshots: ScreenshotItem[];
  videos: VideoItem[];
  screenshotDir: string;
  onRefresh: () => void;
  onReveal: (path: string) => void;
  onDelete: (item: ScreenshotItem) => void;
  onCopyPath: (path: string) => void;
  onLinkMovie: (screenshotPath: string, video: VideoItem) => void;
  onOpenMovieDetail: (videoPath: string) => void;
  onJumpToMoment: (videoPath: string, timePos: number) => void;
}

export default function ScreenshotsView({
  screenshots,
  videos,
  screenshotDir,
  onRefresh,
  onReveal,
  onDelete,
  onCopyPath,
  onLinkMovie,
  onOpenMovieDetail,
  onJumpToMoment,
}: Props) {
  const [previewIdx, setPreviewIdx] = useState<number | null>(null);
  const [movieFilter, setMovieFilter] = useState("");
  const [search, setSearch] = useState("");
  const [linkingShot, setLinkingShot] = useState<ScreenshotItem | null>(null);
  const [linkSearch, setLinkSearch] = useState("");

  const movieOptions = useMemo(() => {
    const map = new Map<string, { title: string; count: number }>();
    for (const s of screenshots) {
      if (s.videoPath && s.videoTitle) {
        const cur = map.get(s.videoPath) ?? { title: s.videoTitle, count: 0 };
        cur.count += 1;
        map.set(s.videoPath, cur);
      }
    }
    return [...map.entries()].sort((a, b) => b[1].count - a[1].count);
  }, [screenshots]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return screenshots.filter((s) => {
      if (movieFilter === "__unlinked__") {
        if (s.videoPath) return false;
      } else if (movieFilter && s.videoPath !== movieFilter) {
        return false;
      }
      if (q) {
        const hay = `${s.videoTitle ?? ""} ${s.filename}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [screenshots, movieFilter, search]);

  const activeItem = previewIdx !== null ? filtered[previewIdx] ?? null : null;

  useEffect(() => {
    if (previewIdx === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPreviewIdx(null);
      else if (e.key === "ArrowLeft") {
        setPreviewIdx((i) => (i !== null && i > 0 ? i - 1 : i));
      } else if (e.key === "ArrowRight") {
        setPreviewIdx((i) => (i !== null && i < filtered.length - 1 ? i + 1 : i));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [previewIdx, filtered.length]);

  const linkCandidates = useMemo(() => {
    const q = linkSearch.trim().toLowerCase();
    return videos.filter((v) => !q || `${displayTitle(v)} ${v.relDir}`.toLowerCase().includes(q));
  }, [videos, linkSearch]);

  return (
    <main className="library-main">
      <header className="library-header">
        <div className="header-left">
          <span className="crumb-current">我的截图</span>
          <span className="count-pill">{filtered.length} 张</span>
        </div>

        <div className="header-tools">
          <div className="search-box">
            <Icon name="search" size={14} />
            <input
              placeholder="搜索所属影片或文件名…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button className="clear-search" onClick={() => setSearch("")}>
                <Icon name="close" size={12} />
              </button>
            )}
          </div>

          <select
            className="filter-select"
            value={movieFilter}
            onChange={(e) => {
              setMovieFilter(e.target.value);
              setPreviewIdx(null);
            }}
            aria-label="按所属影片筛选"
          >
            <option value="">全部影片</option>
            {movieOptions.map(([vp, info]) => (
              <option key={vp} value={vp}>
                {info.title} ({info.count})
              </option>
            ))}
            <option value="__unlinked__">未关联影片</option>
          </select>

          <button onClick={onRefresh}>
            <Icon name="refresh" size={14} />
            刷新
          </button>
          {screenshotDir && (
            <button onClick={() => onReveal(screenshotDir)}>
              <Icon name="folderOpen" size={14} />
              打开目录
            </button>
          )}
        </div>
      </header>

      <div className="library-content">
        {filtered.length === 0 ? (
          <div className="empty-state">
            <div className="empty-orb">
              <Icon name="camera" size={32} />
            </div>
            <h2>{screenshots.length === 0 ? "还没有保存过截图" : "没有符合筛选条件的截图"}</h2>
            <p>
              在播放视频时点击右上角相机按钮，或按下键盘 <kbd>S</kbd> 键即可一键截图，系统会自动记录截图来自哪部影片与对应时间点。
            </p>
          </div>
        ) : (
          <div className="screenshot-grid">
            {filtered.map((item, idx) => (
              <article key={item.path} className="screenshot-card">
                <div className="screenshot-thumb" onClick={() => setPreviewIdx(idx)}>
                  <img src={convertFileSrc(item.path)} alt={item.filename} loading="lazy" />
                  {item.videoTitle && (
                    <span className="shot-movie-badge" title={`来自：${item.videoTitle}`}>
                      <Icon name="film" size={11} />
                      <span>{item.videoTitle}</span>
                    </span>
                  )}
                  {item.videoTime != null && (
                    <span className="duration-pill">{formatTime(item.videoTime)}</span>
                  )}
                  <div className="screenshot-hover">
                    <span>点击查看大图</span>
                  </div>
                </div>
                <div className="screenshot-body">
                  {item.videoTitle ? (
                    <div className="screenshot-source">
                      <span className="source-prefix">来自</span>
                      <button
                        className="source-link"
                        title={`查看《${item.videoTitle}》详情`}
                        onClick={() => item.videoPath && onOpenMovieDetail(item.videoPath)}
                      >
                        《{item.videoTitle}》
                      </button>
                    </div>
                  ) : (
                    <div className="screenshot-source unlinked">
                      <strong title={item.filename}>{item.filename}</strong>
                      <button
                        className="mini-btn"
                        onClick={() => {
                          setLinkingShot(item);
                          setLinkSearch("");
                        }}
                      >
                        关联影片
                      </button>
                    </div>
                  )}
                  <div className="screenshot-meta">
                    <small>{formatDateTime(item.modifiedAt)}</small>
                    <small>{formatBytes(item.fileSize)}</small>
                  </div>
                  <div className="screenshot-actions">
                    {item.videoPath && (
                      <button
                        className="mini-btn"
                        onClick={() => onJumpToMoment(item.videoPath!, item.videoTime ?? 0)}
                        title={
                          item.videoTime != null
                            ? `从 ${formatTime(item.videoTime)} 开始播放`
                            : "播放该影片"
                        }
                      >
                        播放
                      </button>
                    )}
                    {item.videoPath && (
                      <button
                        className="mini-btn"
                        onClick={() => onOpenMovieDetail(item.videoPath!)}
                      >
                        影片详情
                      </button>
                    )}
                    <button className="mini-btn" onClick={() => onReveal(item.path)}>
                      访达
                    </button>
                    <button className="mini-btn" onClick={() => onCopyPath(item.path)}>
                      复制
                    </button>
                    <button className="mini-btn danger" onClick={() => onDelete(item)}>
                      删除
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {linkingShot && (
        <div className="modal-backdrop" onClick={() => setLinkingShot(null)}>
          <div className="modal-card picker-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h2>为截图关联所属影片</h2>
                <small className="modal-sub">{linkingShot.filename}</small>
              </div>
              <button className="icon-btn" onClick={() => setLinkingShot(null)}>
                <Icon name="close" size={16} />
              </button>
            </div>
            <div className="modal-body">
              <div className="picker-bar">
                <input
                  autoFocus
                  placeholder="搜索库内影片…"
                  value={linkSearch}
                  onChange={(e) => setLinkSearch(e.target.value)}
                />
              </div>
              <div className="picker-list">
                {linkCandidates.map((v) => (
                  <button
                    key={v.path}
                    className="picker-item"
                    onClick={() => {
                      onLinkMovie(linkingShot.path, v);
                      setLinkingShot(null);
                    }}
                  >
                    <span title={displayTitle(v)}>{displayTitle(v)}</span>
                    <small>{v.ext}</small>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {activeItem && (
        <div className="lightbox" onClick={() => setPreviewIdx(null)}>
          <div className="lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <div className="lightbox-bar">
              <div className="lightbox-title-col">
                <strong>
                  {activeItem.videoTitle ? `来自：《${activeItem.videoTitle}》` : activeItem.filename}
                </strong>
                <small>
                  {activeItem.videoTime != null ? `时间点 ${formatTime(activeItem.videoTime)} · ` : ""}
                  {(previewIdx ?? 0) + 1} / {filtered.length} · {formatBytes(activeItem.fileSize)}
                </small>
              </div>
              <div className="row-ops">
                {activeItem.videoPath && (
                  <button
                    className="small primary"
                    onClick={() => {
                      const vp = activeItem.videoPath!;
                      const t = activeItem.videoTime ?? 0;
                      setPreviewIdx(null);
                      onJumpToMoment(vp, t);
                    }}
                  >
                    <Icon name="play" size={13} />
                    从此处播放
                  </button>
                )}
                {activeItem.videoPath && (
                  <button
                    className="small"
                    onClick={() => {
                      const vp = activeItem.videoPath!;
                      setPreviewIdx(null);
                      onOpenMovieDetail(vp);
                    }}
                  >
                    查看影片详情
                  </button>
                )}
                <button className="small" onClick={() => onReveal(activeItem.path)}>
                  在访达显示
                </button>
                <button
                  className="small danger-btn"
                  onClick={() => {
                    onDelete(activeItem);
                    setPreviewIdx(null);
                  }}
                >
                  删除
                </button>
                <button className="icon-btn" onClick={() => setPreviewIdx(null)}>
                  <Icon name="close" size={16} />
                </button>
              </div>
            </div>
            <div className="lightbox-img-wrap">
              {previewIdx !== null && previewIdx > 0 && (
                <button className="lb-nav prev" onClick={() => setPreviewIdx(previewIdx - 1)}>
                  ‹
                </button>
              )}
              <img src={convertFileSrc(activeItem.path)} alt={activeItem.filename} />
              {previewIdx !== null && previewIdx < filtered.length - 1 && (
                <button className="lb-nav next" onClick={() => setPreviewIdx(previewIdx + 1)}>
                  ›
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
