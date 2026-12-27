import { useEffect, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  displayTitle,
  effectiveRelDir,
  effectiveRootId,
  formatBytes,
  formatDateTime,
  formatTime,
  isVirtualMoved,
  parseTimestampTokens,
  progressPercent,
  resolutionBadge,
  resolveMediaSrc,
} from "../format";
import Icon from "../icons";
import type { MediaRoot, Playlist, ScreenshotItem, VideoBookmark, VideoItem, VideoMetadata, VideoReview } from "../types";
import StarRating from "./StarRating";

interface Props {
  video: VideoItem;
  root: MediaRoot | undefined;
  roots: MediaRoot[];
  playlists: Playlist[];
  review: VideoReview | null;
  metadata: VideoMetadata | null;
  scraping: boolean;
  bookmarks: VideoBookmark[];
  screenshots: ScreenshotItem[];
  inMonitorWall: boolean;
  watchCount: number;
  onClose: () => void;
  onPlay: (video: VideoItem, fromStart?: boolean, startPosOverride?: number) => void;
  onPopout: (video: VideoItem) => void;
  onToggleMonitorWall: (video: VideoItem) => void;
  onOpenReview: () => void;
  onScrape: (videoPath: string, manualNumber?: string, forceRefresh?: boolean) => void;
  onDeleteMetadata: (videoPath: string) => void;
  onSelectActor: (name: string) => void;
  onSelectStudio: (name: string) => void;
  onSelectSeries: (name: string) => void;
  onSelectTag: (tag: string) => void;
  onCopyText: (text: string, label: string) => void;
  onDeleteBookmark: (id: number) => void;
  onSaveTitle: (path: string, customTitle: string | null) => void;
  onSetProgress: (path: string, position: number) => void;
  onSetCompleted: (video: VideoItem, completed: boolean) => void;
  onToggleFavorite: (video: VideoItem) => void;
  onToggleWatchLater: (video: VideoItem) => void;
  onAddToPlaylist: (playlistId: number, path: string) => void;
  onReveal: (path: string) => void;
  onMoveVirtual: (video: VideoItem) => void;
  onResetVirtual: (video: VideoItem) => void;
  onRegenerateThumb: (path: string) => void;
  onRemoveIndex: (video: VideoItem) => void;
  onTrashFile: (video: VideoItem) => void;
}

export default function VideoDetailModal({
  video,
  root,
  roots,
  playlists,
  review,
  metadata,
  scraping,
  bookmarks,
  screenshots,
  inMonitorWall,
  watchCount,
  onClose,
  onPlay,
  onPopout,
  onToggleMonitorWall,
  onOpenReview,
  onScrape,
  onDeleteMetadata,
  onSelectActor,
  onSelectStudio,
  onSelectSeries,
  onSelectTag,
  onCopyText,
  onDeleteBookmark,
  onSaveTitle,
  onSetProgress,
  onSetCompleted,
  onToggleFavorite,
  onToggleWatchLater,
  onAddToPlaylist,
  onReveal,
  onMoveVirtual,
  onResetVirtual,
  onRegenerateThumb,
  onRemoveIndex,
  onTrashFile,
}: Props) {
  const [titleInput, setTitleInput] = useState(displayTitle(video));
  const [manualPos, setManualPos] = useState(video.position);
  const [selectedPl, setSelectedPl] = useState(playlists[0] ? String(playlists[0].id) : "");
  const [previewShot, setPreviewShot] = useState<ScreenshotItem | null>(null);
  const [manualNumber, setManualNumber] = useState(metadata?.number ?? "");
  const [previewPicIdx, setPreviewPicIdx] = useState<number | null>(null);
  const [trailerOpen, setTrailerOpen] = useState(false);
  const [trailerError, setTrailerError] = useState(false);
  const [showSources, setShowSources] = useState(false);

  const previewPics = (metadata?.previewPics ?? [])
    .map((p) => resolveMediaSrc(p))
    .filter((p): p is string => Boolean(p));

  useEffect(() => {
    if (previewPicIdx === null || previewPics.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPreviewPicIdx(null);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setPreviewPicIdx((i) => (i === null ? null : (i - 1 + previewPics.length) % previewPics.length));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setPreviewPicIdx((i) => (i === null ? null : (i + 1) % previewPics.length));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [previewPicIdx, previewPics.length]);

  const src = metadata?.coverPath
    ? convertFileSrc(metadata.coverPath)
    : video.thumbPath
      ? convertFileSrc(video.thumbPath)
      : metadata?.coverUrl ?? null;

  const resolveAvatar = (raw: string | undefined): string | null => {
    if (!raw) return null;
    if (raw.startsWith("http://") || raw.startsWith("https://")) return raw;
    return convertFileSrc(raw);
  };
  const res = resolutionBadge(video.width, video.height);
  const pct = progressPercent(video);
  const folderLabel = video.relDir ? `${root?.name ?? ""} / ${video.relDir}` : root?.name ?? "本地目录";
  const movedVirtual = isVirtualMoved(video);
  const virtualRoot = roots.find((r) => r.id === effectiveRootId(video));
  const virtualDir = effectiveRelDir(video);
  const virtualFolderLabel = virtualDir
    ? `${virtualRoot?.name ?? ""} / ${virtualDir}`
    : virtualRoot?.name ?? "根目录";

  const saveTitle = () => {
    const trimmed = titleInput.trim();
    onSaveTitle(video.path, trimmed && trimmed !== video.title ? trimmed : null);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card detail-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>视频详情</h2>
          <button className="icon-btn" onClick={onClose}>
            <Icon name="close" size={16} />
          </button>
        </div>

        <div className="modal-body detail-body">
          <div className="detail-hero">
            <div className="detail-poster">
              {src ? (
                <img src={src} alt={displayTitle(video)} />
              ) : (
                <div className="poster-placeholder">
                  <Icon name="film" size={32} />
                  <span>{video.ext}</span>
                </div>
              )}
              {video.duration > 0 && <span className="duration-pill">{formatTime(video.duration)}</span>}
              {pct > 0 && (
                <div className="card-progress">
                  <div className="card-progress-fill" style={{ width: `${pct}%` }} />
                </div>
              )}
            </div>

            <div className="detail-hero-info">
              <div className="detail-title-edit">
                <input
                  value={titleInput}
                  onChange={(e) => setTitleInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") saveTitle();
                  }}
                  placeholder="显示名称（不影响原文件名）"
                />
                <button className="small" onClick={saveTitle}>
                  保存名称
                </button>
                {video.customTitle && (
                  <button
                    className="mini-btn"
                    onClick={() => {
                      setTitleInput(video.title);
                      onSaveTitle(video.path, null);
                    }}
                  >
                    恢复原名
                  </button>
                )}
              </div>

              <div className="detail-badges">
                {metadata?.number && <span className="mini-tag number-tag">{metadata.number}</span>}
                {metadata?.uncensored && <span className="mini-tag unrec">无码</span>}
                {metadata?.releaseDate && <span className="mini-tag">{metadata.releaseDate}</span>}
                {res && <span className="mini-tag accent">{res}</span>}
                <span className="mini-tag">{video.ext}</span>
                {video.videoCodec && <span className="mini-tag">{video.videoCodec}</span>}
                {video.audioCodec && <span className="mini-tag">{video.audioCodec}</span>}
                {video.completed && <span className="mini-tag accent">已看完</span>}
                {video.broken && <span className="offline-tag">文件异常</span>}
              </div>

              <div className="detail-primary-actions">
                <button
                  className="primary"
                  onClick={() => {
                    onClose();
                    onPlay(video, false);
                  }}
                >
                  <Icon name="play" size={15} />
                  {video.position > 2 && !video.completed ? `继续播放 (${formatTime(video.position)})` : "直接播放"}
                </button>
                {video.position > 2 && (
                  <button
                    onClick={() => {
                      onClose();
                      onPlay(video, true);
                    }}
                  >
                    从头播放
                  </button>
                )}
                <button
                  onClick={() => {
                    onClose();
                    onPopout(video);
                  }}
                >
                  <Icon name="external" size={14} />
                  新窗口播放
                </button>
                <button
                  className={inMonitorWall ? "wall-staged-btn" : ""}
                  onClick={() => onToggleMonitorWall(video)}
                >
                  <Icon name="monitor" size={14} />
                  {inMonitorWall ? "已在监控墙（待播放）" : "加入监控墙"}
                </button>
                <button onClick={() => onToggleFavorite(video)}>
                  <Icon name={video.favorite ? "heartFill" : "heart"} size={14} />
                  {video.favorite ? "已收藏" : "收藏"}
                </button>
                <button
                  className={video.watchLater ? "wall-staged-btn" : ""}
                  onClick={() => onToggleWatchLater(video)}
                >
                  <Icon name="bookmark" size={14} />
                  {video.watchLater ? "已在稍后再看" : "稍后再看"}
                </button>
                <button onClick={onOpenReview}>
                  <Icon name="star" size={14} />
                  {review ? "修改评分评价" : "评分评价"}
                </button>
                <button
                  className={metadata ? "" : "primary"}
                  disabled={scraping}
                  onClick={() => onScrape(video.path, manualNumber.trim() || undefined, Boolean(metadata))}
                >
                  <Icon name="wand" size={14} />
                  {scraping ? "刮削中…" : metadata ? "重新刮削" : "刮削元数据"}
                </button>
              </div>
            </div>
          </div>

          <section className="settings-group cinema-meta-section">
            <div className="group-head">
              <h3>影院元数据{metadata?.source ? ` · 来源：${metadata.source}` : ""}</h3>
              <div className="row-ops">
                <input
                  className="manual-number-input"
                  value={manualNumber}
                  onChange={(e) => setManualNumber(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !scraping) {
                      onScrape(video.path, manualNumber.trim() || undefined, true);
                    }
                  }}
                  placeholder="留空自动识别，或手动输入番号如 SSIS-001"
                />
                <button
                  className="small primary"
                  disabled={scraping}
                  onClick={() => onScrape(video.path, manualNumber.trim() || undefined, true)}
                >
                  <Icon name="wand" size={13} />
                  {scraping ? "抓取中…" : "按番号刮削"}
                </button>
                {metadata && (
                  <button
                    className="mini-btn danger"
                    disabled={scraping}
                    onClick={() => onDeleteMetadata(video.path)}
                    title="清除已刮削的影院元数据并恢复截图封面"
                  >
                    清除
                  </button>
                )}
              </div>
            </div>

            {!metadata ? (
              <p className="muted-tip">
                尚未刮削元数据。点击「刮削元数据」会自动从文件名提取番号（也可在上方手动输入番号），并发拉取高清封面、演员头像、剧情与标签。
              </p>
            ) : (
              <div className="cinema-meta-body">
                {metadata.originTitle && metadata.originTitle !== metadata.title && (
                  <p className="cinema-origin-title">原标题：{metadata.originTitle}</p>
                )}

                {metadata.actors.length > 0 && (
                  <div className="cinema-actors-row">
                    {metadata.actors.map((actor) => {
                      const avatar = resolveAvatar(metadata.actorsPhoto[actor]);
                      return (
                        <button
                          key={actor}
                          type="button"
                          className="actor-chip"
                          onClick={() => {
                            onClose();
                            onSelectActor(actor);
                          }}
                          title={`查看 ${actor} 的全部本地作品`}
                        >
                          {avatar ? (
                            <img src={avatar} alt={actor} />
                          ) : (
                            <span className="actor-chip-init">{actor.slice(0, 1)}</span>
                          )}
                          <span>{actor}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {metadata.plot && <p className="cinema-plot">{metadata.plot}</p>}

                <dl className="detail-grid cinema-meta-grid">
                  {metadata.releaseDate && (
                    <>
                      <dt>发行日期</dt>
                      <dd>{metadata.releaseDate}{metadata.runtime ? ` · ${metadata.runtime} 分钟` : ""}</dd>
                    </>
                  )}
                  {metadata.director && (
                    <>
                      <dt>导演</dt>
                      <dd>{metadata.director}</dd>
                    </>
                  )}
                  {metadata.studio && (
                    <>
                      <dt>制作商</dt>
                      <dd>
                        <button
                          type="button"
                          className="link-chip"
                          onClick={() => {
                            onClose();
                            onSelectStudio(metadata.studio!);
                          }}
                        >
                          {metadata.studio}
                        </button>
                      </dd>
                    </>
                  )}
                  {metadata.publisher && metadata.publisher !== metadata.studio && (
                    <>
                      <dt>发行商</dt>
                      <dd>{metadata.publisher}</dd>
                    </>
                  )}
                  {metadata.series && (
                    <>
                      <dt>系列</dt>
                      <dd>
                        <button
                          type="button"
                          className="link-chip"
                          onClick={() => {
                            onClose();
                            onSelectSeries(metadata.series!);
                          }}
                        >
                          {metadata.series}
                        </button>
                      </dd>
                    </>
                  )}
                </dl>

                {metadata.genres.length > 0 && (
                  <div className="cinema-genres">
                    {metadata.genres.map((g) => (
                      <button
                        key={g}
                        type="button"
                        className="genre-chip"
                        onClick={() => {
                          onClose();
                          onSelectTag(g);
                        }}
                      >
                        #{g}
                      </button>
                    ))}
                  </div>
                )}

                {previewPics.length > 0 && (
                  <div className="cinema-preview-wrap">
                    <small className="cinema-subhead">
                      官方预览图（{previewPics.length} 张 · 点击放大后可用 ← / → 切换）
                    </small>
                    <div className="cinema-preview-strip">
                      {previewPics.slice(0, 16).map((pic, i) => (
                        <button
                          key={`${pic}-${i}`}
                          type="button"
                          className="cinema-preview-thumb"
                          onClick={() => setPreviewPicIdx(i)}
                          title={`点击放大查看第 ${i + 1} 张剧照`}
                        >
                          <img src={pic} alt={`剧照 ${i + 1}`} loading="lazy" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {trailerOpen && metadata.previewVideo && (
                  <div className="cinema-trailer-box">
                    <div className="cinema-trailer-head">
                      <strong>官方预告片预览</strong>
                      <button
                        type="button"
                        className="mini-btn"
                        onClick={() => {
                          setTrailerOpen(false);
                          setTrailerError(false);
                        }}
                      >
                        收起预告片
                      </button>
                    </div>
                    {trailerError ? (
                      <p className="muted-tip">
                        预告片在线加载受阻（可能需要代理支持或该源防盗链），你可以点击下方「复制预告片 URL」用外部播放器打开。
                      </p>
                    ) : (
                      <video
                        className="cinema-trailer-video"
                        src={metadata.previewVideo}
                        controls
                        autoPlay
                        playsInline
                        onError={() => setTrailerError(true)}
                      />
                    )}
                  </div>
                )}

                <div className="cinema-meta-foot">
                  {metadata.previewVideo && (
                    <button
                      type="button"
                      className="mini-btn primary"
                      onClick={() => {
                        setTrailerError(false);
                        setTrailerOpen((v) => !v);
                      }}
                    >
                      <Icon name="play" size={12} />
                      {trailerOpen ? "收起预告片" : "内嵌播放预告片"}
                    </button>
                  )}
                  {metadata.previewVideo && (
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => onCopyText(metadata.previewVideo!, "预告片地址")}
                    >
                      复制预告片 URL
                    </button>
                  )}
                  {metadata.magnet && (
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => onCopyText(metadata.magnet!, "磁力链接")}
                    >
                      复制磁力链接
                    </button>
                  )}
                  {Object.keys(metadata.fieldSources).length > 0 && (
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => setShowSources((v) => !v)}
                    >
                      {showSources ? "隐藏字段溯源" : "查看字段来源"}
                    </button>
                  )}
                </div>

                {showSources && (
                  <div className="field-sources-box">
                    {Object.entries(metadata.fieldSources).map(([k, v]) => (
                      <span key={k} className="mini-tag">
                        {k}: {v}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {(review || watchCount > 0) && (
            <section className="settings-group">
              <h3>个人观影记录与评价</h3>
              <div className="detail-review-box">
                <div className="detail-review-top">
                  <StarRating value={review?.rating ?? null} readonly size={16} />
                  <small>共记录观看 {watchCount} 次</small>
                  {review?.recommended === true && <span className="mini-tag rec">推荐</span>}
                  {review?.recommended === false && <span className="mini-tag unrec">不推荐</span>}
                </div>
                {review?.shortReview && <p className="detail-short-rev">「{review.shortReview}」</p>}
                {review?.quotes && <p className="detail-quote">台词：{review.quotes}</p>}
                {review?.favoriteScenes && (
                  <p className="detail-quote">
                    片段：
                    {parseTimestampTokens(review.favoriteScenes).map((seg, idx) =>
                      seg.type === "time" ? (
                        <button
                          key={idx}
                          type="button"
                          className="ts-chip"
                          title={`跳转到 ${seg.label} 播放`}
                          onClick={() => {
                            onClose();
                            onPlay(video, false, seg.seconds);
                          }}
                        >
                          ▶ {seg.label}
                        </button>
                      ) : (
                        <span key={idx}>{seg.value}</span>
                      ),
                    )}
                  </p>
                )}
                {review?.feelings && <p className="detail-quote">感受：{review.feelings}</p>}
              </div>
            </section>
          )}

          {bookmarks.length > 0 && (
            <section className="settings-group">
              <h3>视频书签（{bookmarks.length} 个）</h3>
              <div className="detail-bookmarks-list">
                {bookmarks.map((bm) => (
                  <div key={bm.id} className="detail-bm-row">
                    <button
                      type="button"
                      className="ts-chip"
                      onClick={() => {
                        onClose();
                        onPlay(video, false, bm.timePos);
                      }}
                    >
                      ▶ {formatTime(bm.timePos)}
                    </button>
                    <span className="detail-bm-label">{bm.label || "未命名书签"}</span>
                    <button
                      type="button"
                      className="mini-btn danger"
                      title="删除书签"
                      onClick={() => onDeleteBookmark(bm.id)}
                    >
                      <Icon name="close" size={12} />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {screenshots.length > 0 && (
            <section className="settings-group">
              <h3>影片截图（{screenshots.length} 张）</h3>
              <div className="detail-shots-strip">
                {screenshots.map((shot) => (
                  <div key={shot.path} className="detail-shot-card">
                    <div
                      className="detail-shot-thumb"
                      onClick={() => setPreviewShot(shot)}
                      title="点击放大查看"
                    >
                      <img src={convertFileSrc(shot.path)} alt={shot.filename} loading="lazy" />
                      {shot.videoTime != null && (
                        <span className="duration-pill">{formatTime(shot.videoTime)}</span>
                      )}
                    </div>
                    <div className="detail-shot-foot">
                      <small>{formatDateTime(shot.modifiedAt)}</small>
                      {shot.videoTime != null && (
                        <button
                          className="mini-btn"
                          onClick={() => {
                            onClose();
                            onPlay(video, false, shot.videoTime ?? 0);
                          }}
                        >
                          跳转播放
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="settings-group">
            <h3>观看进度</h3>
            <div className="detail-progress-box">
              <div className="progress-edit-row">
                <span>
                  当前：{formatTime(manualPos)} / {formatTime(video.duration)}
                </span>
                <div className="progress-btns">
                  <button className="small" onClick={() => onSetCompleted(video, !video.completed)}>
                    {video.completed ? "取消已看" : "标为已看完"}
                  </button>
                  <button
                    className="small"
                    onClick={() => {
                      setManualPos(0);
                      onSetProgress(video.path, 0);
                    }}
                  >
                    归零
                  </button>
                </div>
              </div>
              {video.duration > 0 && (
                <input
                  type="range"
                  min={0}
                  max={video.duration}
                  step={1}
                  value={Math.min(manualPos, video.duration)}
                  onChange={(e) => setManualPos(Number(e.target.value))}
                  onPointerUp={() => onSetProgress(video.path, manualPos)}
                  onKeyUp={() => onSetProgress(video.path, manualPos)}
                />
              )}
            </div>
          </section>

          <section className="settings-group">
            <h3>媒体信息</h3>
            <dl className="detail-grid">
              <dt>文件名称</dt>
              <dd title={video.filename}>{video.filename}</dd>
              {movedVirtual && (
                <>
                  <dt>虚拟分类</dt>
                  <dd className="virtual-detail-dd">
                    <span title={virtualFolderLabel}>↳ {virtualFolderLabel}</span>
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => onResetVirtual(video)}
                    >
                      还原原目录
                    </button>
                  </dd>
                </>
              )}
              <dt>原磁盘目录</dt>
              <dd title={folderLabel}>{folderLabel}</dd>
              <dt>完整路径</dt>
              <dd className="mono" title={video.path}>{video.path}</dd>
              <dt>文件大小</dt>
              <dd>{formatBytes(video.fileSize)}</dd>
              <dt>视频规格</dt>
              <dd>
                {video.width && video.height ? `${video.width} × ${video.height}` : "—"}
                {video.fps ? ` · ${video.fps} fps` : ""}
                {video.videoCodec ? ` · ${video.videoCodec}` : ""}
              </dd>
              <dt>音频 / 字幕</dt>
              <dd>
                音频：{video.audioCodec || "—"} · 同目录外挂字幕：{video.subtitleCount} 个
              </dd>
              <dt>上次播放</dt>
              <dd>
                {formatDateTime(video.lastPlayedAt)} · 累计点击播放 {video.playCount ?? 0} 次
              </dd>
              <dt>添加时间</dt>
              <dd>{formatDateTime(video.addedAt)}</dd>
            </dl>
          </section>

          <section className="settings-group">
            <h3>文件与列表操作</h3>
            <div className="detail-ops-row">
              {playlists.length > 0 && (
                <div className="batch-pl">
                  <select value={selectedPl} onChange={(e) => setSelectedPl(e.target.value)}>
                    {playlists.map((pl) => (
                      <option key={pl.id} value={pl.id}>
                        {pl.name}
                      </option>
                    ))}
                  </select>
                  <button
                    className="small"
                    onClick={() => selectedPl && onAddToPlaylist(Number(selectedPl), video.path)}
                  >
                    加入播放列表
                  </button>
                </div>
              )}
              <button className="small" onClick={() => onMoveVirtual(video)}>
                移动到虚拟目录…
              </button>
              {movedVirtual && (
                <button className="small" onClick={() => onResetVirtual(video)}>
                  还原到原磁盘目录
                </button>
              )}
              <button className="small" onClick={() => onReveal(video.path)}>
                打开所在目录
              </button>
              <button className="small" onClick={() => onRegenerateThumb(video.path)}>
                重生成封面
              </button>
              <button
                className="small"
                onClick={() => {
                  onRemoveIndex(video);
                  onClose();
                }}
                title="只从弱播放器数据库移除，不删原文件"
              >
                仅删除索引
              </button>
              <button
                className="small danger-btn"
                onClick={() => {
                  onTrashFile(video);
                  onClose();
                }}
              >
                删除本地文件
              </button>
            </div>
          </section>
        </div>
      </div>

      {previewPicIdx !== null && previewPics[previewPicIdx] && (
        <div className="lightbox" onClick={() => setPreviewPicIdx(null)}>
          <div className="lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <div className="lightbox-bar">
              <div className="lightbox-title-col">
                <strong>
                  {metadata?.number ?? displayTitle(video)} · 官方剧照 ({previewPicIdx + 1} /{" "}
                  {previewPics.length})
                </strong>
                <small>使用键盘 ← / → 快速切换上一张 / 下一张</small>
              </div>
              <div className="row-ops">
                {previewPics.length > 1 && (
                  <>
                    <button
                      className="small"
                      onClick={() =>
                        setPreviewPicIdx((previewPicIdx - 1 + previewPics.length) % previewPics.length)
                      }
                    >
                      ← 上一张
                    </button>
                    <button
                      className="small"
                      onClick={() => setPreviewPicIdx((previewPicIdx + 1) % previewPics.length)}
                    >
                      下一张 →
                    </button>
                  </>
                )}
                <button className="icon-btn" onClick={() => setPreviewPicIdx(null)}>
                  <Icon name="close" size={16} />
                </button>
              </div>
            </div>
            <div className="lightbox-img-wrap">
              <img src={previewPics[previewPicIdx]} alt={`官方剧照 ${previewPicIdx + 1}`} />
            </div>
          </div>
        </div>
      )}

      {previewShot && (
        <div className="lightbox" onClick={() => setPreviewShot(null)}>
          <div className="lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <div className="lightbox-bar">
              <div className="lightbox-title-col">
                <strong>{displayTitle(video)}</strong>
                <small>
                  {previewShot.videoTime != null
                    ? `时间点 ${formatTime(previewShot.videoTime)} · `
                    : ""}
                  {previewShot.filename}
                </small>
              </div>
              <div className="row-ops">
                {previewShot.videoTime != null && (
                  <button
                    className="small primary"
                    onClick={() => {
                      const t = previewShot.videoTime ?? 0;
                      setPreviewShot(null);
                      onClose();
                      onPlay(video, false, t);
                    }}
                  >
                    <Icon name="play" size={13} />
                    从此处播放
                  </button>
                )}
                <button className="small" onClick={() => onReveal(previewShot.path)}>
                  在访达显示
                </button>
                <button className="icon-btn" onClick={() => setPreviewShot(null)}>
                  <Icon name="close" size={16} />
                </button>
              </div>
            </div>
            <div className="lightbox-img-wrap">
              <img src={convertFileSrc(previewShot.path)} alt={previewShot.filename} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
