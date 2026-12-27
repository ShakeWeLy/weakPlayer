import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  displayTitle,
  effectiveRelDir,
  effectiveRootId,
  formatBytes,
  formatTime,
  isPreviewVideo,
  isVirtualMoved,
  progressPercent,
  resolutionBadge,
  resolveMediaSrc,
} from "../format";
import Icon from "../icons";
import MetadataBatchButton from "./MetadataBatchButton";
import { WATCH_LATER_PLAYLIST, type MediaRoot, type NavTarget, type Playlist, type ScrapeBatchMode, type ScrapeProgress, type SeriesCatalogItem, type SortKey, type SortState, type VideoItem, type VideoMetadata, type VideoReview } from "../types";

interface Props {
  roots: MediaRoot[];
  videos: VideoItem[];
  allFormats: string[];
  allTags: string[];
  reviews: Map<string, VideoReview>;
  metadataMap: Map<string, VideoMetadata>;
  favoriteActors: Set<string>;
  favoriteSeries: Set<string>;
  seriesCatalogItems: SeriesCatalogItem[];
  allLocalNumberKeys: Set<string>;
  fetchingSeries: boolean;
  hoverPreview: boolean;
  scrapeProgress: ScrapeProgress | null;
  playlists: Playlist[];
  wallSet: Set<string>;
  activePlaylist: Playlist | null;
  nav: NavTarget;
  search: string;
  formatFilter: string;
  resFilter: string;
  durationFilter: string;
  statusFilter: string;
  ratingFilter: string;
  tagFilter: string;
  sort: SortState;
  viewMode: "grid" | "list";
  includeSubfolders: boolean;
  scanning: boolean;
  onSearch: (q: string) => void;
  onFormatFilter: (f: string) => void;
  onResFilter: (r: string) => void;
  onDurationFilter: (d: string) => void;
  onStatusFilter: (s: string) => void;
  onRatingFilter: (r: string) => void;
  onTagFilter: (t: string) => void;
  onSort: (s: SortState) => void;
  onViewMode: (m: "grid" | "list") => void;
  onIncludeSubfolders: (v: boolean) => void;
  onNav: (target: NavTarget) => void;
  onPlay: (video: VideoItem, fromStart?: boolean) => void;
  onOpenDetail: (video: VideoItem) => void;
  onToggleFavorite: (video: VideoItem) => void;
  onToggleWatchLater: (video: VideoItem) => void;
  onToggleFavoriteActor: (name: string, favorite: boolean) => void;
  onToggleFavoriteSeries: (name: string, favorite: boolean) => void;
  onFetchSeriesCatalog: (seriesName: string, seedNumbers: string[]) => void;
  onOpenMissingDetail: (item: SeriesCatalogItem) => void;
  onContextMenu: (video: VideoItem, x: number, y: number) => void;
  onAddRoot: () => void;
  onOpenFile: () => void;
  onClearHistory: () => void;
  onClearWatchLaterCompleted: () => void;
  onOpenMoveModal: (paths: string[], label: string) => void;
  onStartVideoDrag: (e: React.MouseEvent, paths: string[], label: string) => void;
  onRenamePlaylist: (id: number, name: string) => void;
  onRemoveFromPlaylist: (playlistId: number, videoPath: string) => void;
  onMovePlaylistItem: (playlistId: number, index: number, delta: -1 | 1) => void;
  onBatchAction: (paths: string[], action: string, playlistId?: number) => void;
  onScrapeBatch: (paths: string[], mode: ScrapeBatchMode) => void;
  onCancelScrape: () => void;
}

const SORT_LABELS: Record<SortKey, string> = {
  title: "自然名称",
  playCount: "播放量",
  rating: "个人评分",
  addedAt: "最近添加",
  modifiedAt: "修改时间",
  duration: "视频时长",
  fileSize: "文件大小",
  lastPlayedAt: "最近观看",
};

const libraryScrollCache = new Map<string, number>();

function navScrollKey(nav: NavTarget): string {
  switch (nav.kind) {
    case "folder":
      return `folder:${nav.rootId}:${nav.relDir}`;
    case "playlist":
      return `playlist:${nav.playlistId}`;
    case "actor":
    case "studio":
    case "series":
      return `${nav.kind}:${nav.name}`;
    default:
      return nav.kind;
  }
}

function thumbUrl(path: string | null): string | null {
  return path ? convertFileSrc(path) : null;
}

export default function LibraryView({
  roots,
  videos,
  allFormats,
  allTags,
  reviews,
  metadataMap,
  favoriteActors,
  favoriteSeries,
  seriesCatalogItems,
  allLocalNumberKeys,
  fetchingSeries,
  hoverPreview,
  scrapeProgress,
  playlists,
  wallSet,
  activePlaylist,
  nav,
  search,
  formatFilter,
  resFilter,
  durationFilter,
  statusFilter,
  ratingFilter,
  tagFilter,
  sort,
  viewMode,
  includeSubfolders,
  scanning,
  onSearch,
  onFormatFilter,
  onResFilter,
  onDurationFilter,
  onStatusFilter,
  onRatingFilter,
  onTagFilter,
  onSort,
  onViewMode,
  onIncludeSubfolders,
  onNav,
  onPlay,
  onOpenDetail,
  onToggleFavorite,
  onToggleWatchLater,
  onToggleFavoriteActor,
  onToggleFavoriteSeries,
  onFetchSeriesCatalog,
  onOpenMissingDetail,
  onContextMenu,
  onAddRoot,
  onOpenFile,
  onClearHistory,
  onClearWatchLaterCompleted,
  onOpenMoveModal,
  onStartVideoDrag,
  onRenamePlaylist,
  onRemoveFromPlaylist,
  onMovePlaylistItem,
  onBatchAction,
  onScrapeBatch,
  onCancelScrape,
}: Props) {
  const rootMap = useMemo(() => new Map(roots.map((r) => [r.id, r])), [roots]);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [editingPlName, setEditingPlName] = useState<string | null>(null);
  const [batchPlId, setBatchPlId] = useState<string>("");
  const [seriesViewFilter, setSeriesViewFilter] = useState<"all" | "local" | "missing">("all");
  // Hover dynamic preview carousel state (#12)
  const [hoverState, setHoverState] = useState<{ path: string; idx: number } | null>(null);
  const hoverDelayRef = useRef<number | null>(null);
  const hoverCycleRef = useRef<number | null>(null);

  const stopHoverPreview = () => {
    if (hoverDelayRef.current) {
      window.clearTimeout(hoverDelayRef.current);
      hoverDelayRef.current = null;
    }
    if (hoverCycleRef.current) {
      window.clearInterval(hoverCycleRef.current);
      hoverCycleRef.current = null;
    }
    setHoverState(null);
  };

  const startHoverPreview = (videoPath: string, picsCount: number) => {
    stopHoverPreview();
    if (!hoverPreview || picsCount <= 1) return;
    hoverDelayRef.current = window.setTimeout(() => {
      setHoverState({ path: videoPath, idx: 0 });
      hoverCycleRef.current = window.setInterval(() => {
        setHoverState((prev) =>
          prev && prev.path === videoPath
            ? { path: videoPath, idx: (prev.idx + 1) % Math.min(picsCount, 10) }
            : prev,
        );
      }, 1150);
    }, 600);
  };

  useEffect(() => () => stopHoverPreview(), []);

  useEffect(() => {
    setSeriesViewFilter("all");
  }, [nav.kind, nav.kind === "series" ? nav.name : ""]);

  // Series profile summary banner & missing catalog computation when browsing a specific series
  const seriesProfile = useMemo(() => {
    if (nav.kind !== "series") return null;
    const seriesName = nav.name;
    let cover: string | null = null;
    let watched = 0;
    let totalPlays = 0;
    let ratingSum = 0;
    let ratedCount = 0;
    const seedNumbers: string[] = [];
    const seenSeeds = new Set<string>();

    for (const v of videos) {
      if (v.completed) watched += 1;
      totalPlays += v.playCount ?? 0;
      const r = reviews.get(v.path);
      if (r?.rating != null) {
        ratingSum += r.rating;
        ratedCount += 1;
      }
      const m = metadataMap.get(v.path);
      if (m) {
        if (!cover) {
          cover = resolveMediaSrc(m.coverPath ?? m.coverUrl ?? v.thumbPath);
        }
        if (m.number && !seenSeeds.has(m.number)) {
          seenSeeds.add(m.number);
          seedNumbers.push(m.number);
        }
      }
    }

    const q = search.trim().toLowerCase();
    const allMissing = seriesCatalogItems.filter((item) => {
      const key = item.number.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
      return !allLocalNumberKeys.has(key);
    });
    const visibleMissing = q
      ? allMissing.filter((item) =>
          `${item.number} ${item.title ?? ""} ${item.actors.join(" ")} ${item.releaseDate ?? ""}`
            .toLowerCase()
            .includes(q),
        )
      : allMissing;

    if (!cover && seriesCatalogItems[0]) {
      cover = resolveMediaSrc(seriesCatalogItems[0].coverPath ?? seriesCatalogItems[0].coverUrl);
    }

    return {
      name: seriesName,
      cover,
      localCount: videos.length,
      totalCatalog: seriesCatalogItems.length,
      allMissingCount: allMissing.length,
      missingItems: visibleMissing,
      watched,
      totalPlays,
      avgRating: ratedCount > 0 ? ratingSum / ratedCount : null,
      favorite: favoriteSeries.has(seriesName),
      seedNumbers,
    };
  }, [nav, videos, reviews, metadataMap, favoriteSeries, seriesCatalogItems, allLocalNumberKeys, search]);

  // Actor profile summary banner when browsing a specific actor (#9)
  const actorProfile = useMemo(() => {
    if (nav.kind !== "actor") return null;
    const actorName = nav.name;
    let photo: string | null = null;
    let watched = 0;
    let totalPlays = 0;
    let ratingSum = 0;
    let ratedCount = 0;
    const studios = new Set<string>();

    for (const v of videos) {
      if (v.completed) watched += 1;
      totalPlays += v.playCount ?? 0;
      const r = reviews.get(v.path);
      if (r?.rating != null) {
        ratingSum += r.rating;
        ratedCount += 1;
      }
      const m = metadataMap.get(v.path);
      if (m) {
        if (!photo && m.actorsPhoto[actorName]) {
          const raw = m.actorsPhoto[actorName];
          photo = raw.startsWith("http://") || raw.startsWith("https://") ? raw : convertFileSrc(raw);
        }
        if (m.studio) studios.add(m.studio);
      }
    }

    return {
      name: actorName,
      photo,
      total: videos.length,
      watched,
      totalPlays,
      avgRating: ratedCount > 0 ? ratingSum / ratedCount : null,
      favorite: favoriteActors.has(actorName),
      studios: [...studios].slice(0, 4),
    };
  }, [nav, videos, reviews, metadataMap, favoriteActors]);

  // Virtualized scrolling container + responsive grid column measurement (#22)
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(1040);
  const scrollKey = navScrollKey(nav);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      const style = window.getComputedStyle(el);
      const pad = parseFloat(style.paddingLeft || "0") + parseFloat(style.paddingRight || "0");
      setContainerWidth(Math.max(260, el.clientWidth - pad));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Preserve & restore scroll position across playback exit and folder switches
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const saved = libraryScrollCache.get(scrollKey) ?? 0;
    el.scrollTop = saved;
  }, [scrollKey]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      libraryScrollCache.set(scrollKey, el.scrollTop);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [scrollKey]);

  const GRID_GAP = 18;
  const gridCols = Math.max(1, Math.floor((containerWidth + GRID_GAP) / (224 + GRID_GAP)));
  const cardWidth = (containerWidth - GRID_GAP * (gridCols - 1)) / gridCols;
  const gridRowHeight = Math.round(cardWidth * (9 / 16) + (activePlaylist ? 104 : 74) + GRID_GAP);
  const rowCount = viewMode === "grid" ? Math.ceil(videos.length / gridCols) : videos.length;

  const rowVirtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => (viewMode === "grid" ? gridRowHeight : 62),
    overscan: viewMode === "grid" ? 3 : 8,
  });

  useEffect(() => {
    rowVirtualizer.measure();
  }, [rowVirtualizer, gridRowHeight, viewMode, gridCols, activePlaylist]);

  const toggleSelect = (path: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const exitSelect = () => {
    setSelectMode(false);
    setSelected(new Set());
  };

  const renderBreadcrumb = () => {
    if (nav.kind === "all") return <span className="crumb-current">全部视频</span>;
    if (nav.kind === "continue") return <span className="crumb-current">继续观看</span>;
    if (nav.kind === "recent") return <span className="crumb-current">最近播放</span>;
    if (nav.kind === "recentAdded") return <span className="crumb-current">最近添加</span>;
    if (nav.kind === "favorites") return <span className="crumb-current">我的收藏</span>;
    if (nav.kind === "actor") {
      return (
        <div className="breadcrumbs">
          <button className="crumb-btn" onClick={() => onNav({ kind: "actors" })}>
            演员与片商
          </button>
          <span className="crumb-seg">
            <Icon name="chevronRight" size={13} />
            <span className="crumb-current">演员 · {nav.name}</span>
          </span>
        </div>
      );
    }
    if (nav.kind === "studio") {
      return (
        <div className="breadcrumbs">
          <button className="crumb-btn" onClick={() => onNav({ kind: "actors" })}>
            演员与片商
          </button>
          <span className="crumb-seg">
            <Icon name="chevronRight" size={13} />
            <span className="crumb-current">片商 · {nav.name}</span>
          </span>
        </div>
      );
    }
    if (nav.kind === "series") {
      return (
        <div className="breadcrumbs">
          <button className="crumb-btn" onClick={() => onNav({ kind: "actors" })}>
            演员与片商
          </button>
          <span className="crumb-seg">
            <Icon name="chevronRight" size={13} />
            <span className="crumb-current">系列 · {nav.name}</span>
          </span>
        </div>
      );
    }
    if (nav.kind === "playlist" && activePlaylist) {
      const isWatchLater = activePlaylist.name === WATCH_LATER_PLAYLIST;
      if (!isWatchLater && editingPlName !== null) {
        return (
          <form
            className="inline-rename"
            onSubmit={(e) => {
              e.preventDefault();
              if (editingPlName.trim()) onRenamePlaylist(activePlaylist.id, editingPlName.trim());
              setEditingPlName(null);
            }}
          >
            <input
              autoFocus
              value={editingPlName}
              onChange={(e) => setEditingPlName(e.target.value)}
              onBlur={() => setEditingPlName(null)}
            />
          </form>
        );
      }
      return (
        <div className="playlist-head">
          {isWatchLater && <Icon name="bookmark" size={16} />}
          <span className="crumb-current">{activePlaylist.name}</span>
          {!isWatchLater && (
            <button
              className="mini-btn"
              title="重命名播放列表"
              onClick={() => setEditingPlName(activePlaylist.name)}
            >
              <Icon name="edit" size={13} />
            </button>
          )}
        </div>
      );
    }

    if (nav.kind !== "folder") return null;
    const root = rootMap.get(nav.rootId);
    const parts = nav.relDir ? nav.relDir.split("/") : [];
    return (
      <div className="breadcrumbs">
        <button
          className={`crumb-btn ${parts.length === 0 ? "current" : ""}`}
          onClick={() => onNav({ kind: "folder", rootId: nav.rootId, relDir: "" })}
        >
          {root?.name ?? "目录"}
        </button>
        {parts.map((seg, i) => {
          const targetDir = parts.slice(0, i + 1).join("/");
          const isLast = i === parts.length - 1;
          return (
            <span key={targetDir} className="crumb-seg">
              <Icon name="chevronRight" size={13} />
              <button
                className={`crumb-btn ${isLast ? "current" : ""}`}
                onClick={() => onNav({ kind: "folder", rootId: nav.rootId, relDir: targetDir })}
              >
                {seg}
              </button>
            </span>
          );
        })}
      </div>
    );
  };

  const selectedPaths = [...selected].filter((p) => videos.some((v) => v.path === p));
  const batchRunning = Boolean(scrapeProgress?.running);
  const hasActiveFilter = Boolean(search || durationFilter || statusFilter || ratingFilter || tagFilter);

  return (
    <main className="library-main">
      <header className="library-header library-header-2row">
        <div className="header-top-row">
          <div className="header-left">
            {renderBreadcrumb()}
            <span className="count-pill">{videos.length} 个视频</span>
            {nav.kind === "playlist" && videos.length > 0 && (
              <button className="primary small" onClick={() => onPlay(videos[0], false)}>
                <Icon name="play" size={13} />
                播放全部
              </button>
            )}
            {activePlaylist?.name === WATCH_LATER_PLAYLIST && videos.some((v) => v.completed) && (
              <button
                className="small"
                onClick={onClearWatchLaterCompleted}
                title="从「稍后再看」移除全部已看完的影片"
              >
                清理已看完 ({videos.filter((v) => v.completed).length})
              </button>
            )}
            {nav.kind === "recent" && videos.length > 0 && (
              <button className="small" onClick={onClearHistory}>
                清空播放历史
              </button>
            )}
          </div>

          <div className="header-primary-tools">
            <div className="search-box">
              <Icon name="search" size={14} />
              <input
                placeholder="搜索标题、番号、演员、片商、标签…"
                value={search}
                onChange={(e) => onSearch(e.target.value)}
              />
              {search && (
                <button className="clear-search" onClick={() => onSearch("")} title="清除搜索">
                  <Icon name="close" size={12} />
                </button>
              )}
            </div>

            <MetadataBatchButton
              videos={videos}
              metadataMap={metadataMap}
              scrapeProgress={scrapeProgress}
              onRunBatch={onScrapeBatch}
              onCancel={onCancelScrape}
            />

            <button
              className={`chip-toggle ${selectMode ? "active" : ""}`}
              onClick={() => (selectMode ? exitSelect() : setSelectMode(true))}
              title="多选与批量操作"
            >
              <Icon name="checkSquare" size={14} />
              多选
            </button>

            <div className="segmented">
              <button
                className={viewMode === "grid" ? "active" : ""}
                onClick={() => onViewMode("grid")}
                title="海报墙视图"
              >
                <Icon name="grid" size={14} />
              </button>
              <button
                className={viewMode === "list" ? "active" : ""}
                onClick={() => onViewMode("list")}
                title="详细列表视图"
              >
                <Icon name="list" size={14} />
              </button>
            </div>
          </div>
        </div>

        <div className="header-filter-row">
          <div className="header-filter-left">
            <select
              className="filter-select"
              value={durationFilter}
              onChange={(e) => onDurationFilter(e.target.value)}
              aria-label="按正片或预览短片筛选"
            >
              <option value="">全部影片</option>
              <option value="feature">正片 (≥10分)</option>
              <option value="preview">预览短片 (&lt;10分)</option>
            </select>

            <select
              className="filter-select"
              value={statusFilter}
              onChange={(e) => onStatusFilter(e.target.value)}
              aria-label="按观看状态筛选"
            >
              <option value="">全部状态</option>
              <option value="unwatched">未看</option>
              <option value="watched">看过</option>
              <option value="watching">看一半</option>
              <option value="completed">已看完</option>
            </select>

            <select
              className="filter-select"
              value={ratingFilter}
              onChange={(e) => onRatingFilter(e.target.value)}
              aria-label="按个人评分筛选"
            >
              <option value="">全部评分</option>
              <option value="4+">4★ 及以上</option>
              <option value="3+">3★ 及以上</option>
              <option value="rated">已评分</option>
              <option value="unrated">未评分</option>
            </select>

            {allTags.length > 0 && (
              <select
                className="filter-select"
                value={tagFilter}
                onChange={(e) => onTagFilter(e.target.value)}
                aria-label="按标签筛选"
              >
                <option value="">全部标签</option>
                {allTags.map((t) => (
                  <option key={t} value={t}>
                    #{t}
                  </option>
                ))}
              </select>
            )}

            {nav.kind === "folder" && (
              <button
                className={`chip-toggle ${includeSubfolders ? "active" : ""}`}
                onClick={() => onIncludeSubfolders(!includeSubfolders)}
                title={includeSubfolders ? "当前包含子目录视频，点击仅看当前层" : "仅显示本层视频，点击包含子目录"}
              >
                <Icon name="layers" size={14} />
                {includeSubfolders ? "含子目录" : "仅当前层"}
              </button>
            )}

            {hasActiveFilter && (
              <button
                className="mini-btn"
                onClick={() => {
                  onSearch("");
                  onDurationFilter("");
                  onStatusFilter("");
                  onRatingFilter("");
                  onTagFilter("");
                }}
                title="清空全部搜索与筛选条件"
              >
                重置筛选
              </button>
            )}
          </div>

          {nav.kind !== "playlist" && (
            <div className="sort-control">
              <select
                value={sort.key}
                onChange={(e) => onSort({ key: e.target.value as SortKey, asc: sort.asc })}
                aria-label="排序方式"
              >
                {(Object.keys(SORT_LABELS) as SortKey[]).map((k) => (
                  <option key={k} value={k}>
                    {SORT_LABELS[k]}
                  </option>
                ))}
              </select>
              <button
                className="icon-btn"
                onClick={() => onSort({ ...sort, asc: !sort.asc })}
                title={sort.asc ? "升序，点击切降序" : "降序，点击切升序"}
              >
                {sort.asc ? "↑" : "↓"}
              </button>
            </div>
          )}
        </div>
      </header>

      {selectMode && (
        <div className="batch-bar">
          <div className="batch-left">
            <strong>已选 {selectedPaths.length} 项</strong>
            <button
              className="small"
              onClick={() => setSelected(new Set(videos.map((v) => v.path)))}
            >
              全选当前
            </button>
            <button className="small" onClick={() => setSelected(new Set())}>
              取消选择
            </button>
          </div>
          <div className="batch-right">
            {playlists.length > 0 && (
              <div className="batch-pl">
                <select
                  value={batchPlId || String(playlists[0].id)}
                  onChange={(e) => setBatchPlId(e.target.value)}
                >
                  {playlists.map((pl) => (
                    <option key={pl.id} value={pl.id}>
                      {pl.name}
                    </option>
                  ))}
                </select>
                <button
                  className="small"
                  disabled={selectedPaths.length === 0}
                  onClick={() => {
                    const pid = Number(batchPlId || playlists[0].id);
                    onBatchAction(selectedPaths, "add_playlist", pid);
                    exitSelect();
                  }}
                >
                  加入列表
                </button>
              </div>
            )}
            <button
              className="small primary"
              disabled={selectedPaths.length === 0 || batchRunning}
              onClick={() => {
                onScrapeBatch(selectedPaths, "incomplete");
                exitSelect();
              }}
              title="为选中视频下载缺失或补全残缺内容（只增不减安全合并）"
            >
              <Icon name="download" size={13} />
              补全元数据
            </button>
            <button
              className="small"
              disabled={selectedPaths.length === 0 || batchRunning}
              onClick={() => {
                onScrapeBatch(selectedPaths, "merge_refresh");
                exitSelect();
              }}
              title="绕过缓存增量刷新选中视频的元数据（保留旧字段不退化）"
            >
              <Icon name="refresh" size={13} />
              增量刷新
            </button>
            <button
              className="small primary"
              disabled={selectedPaths.length === 0}
              onClick={() => {
                onBatchAction(selectedPaths, "add_wall");
                exitSelect();
              }}
              title="将选中的视频加入监控墙（待播放）"
            >
              <Icon name="monitor" size={13} />
              加入监控墙（待播放）
            </button>
            <button
              className="small"
              disabled={selectedPaths.length === 0}
              onClick={() => {
                onOpenMoveModal(selectedPaths, `${selectedPaths.length} 个视频`);
                exitSelect();
              }}
              title="将选中的视频虚拟移动到指定目录分类（不改动磁盘文件）"
            >
              <Icon name="folder" size={13} />
              移动到虚拟目录…
            </button>
            <button
              className="small"
              disabled={selectedPaths.length === 0}
              onClick={() => {
                onBatchAction(selectedPaths, "watch_later");
                exitSelect();
              }}
            >
              稍后再看
            </button>
            <button
              className="small"
              disabled={selectedPaths.length === 0}
              onClick={() => {
                onBatchAction(selectedPaths, "favorite");
                exitSelect();
              }}
            >
              收藏
            </button>
            <button
              className="small"
              disabled={selectedPaths.length === 0}
              onClick={() => {
                onBatchAction(selectedPaths, "completed");
                exitSelect();
              }}
            >
              标为已看
            </button>
            <button
              className="small danger-btn"
              disabled={selectedPaths.length === 0}
              onClick={() => {
                onBatchAction(selectedPaths, "trash");
                exitSelect();
              }}
            >
              移到废纸篓
            </button>
            <button className="mini-btn" onClick={exitSelect}>
              完成
            </button>
          </div>
        </div>
      )}

      <div className="library-content" ref={scrollRef}>
        {actorProfile && (
          <section className="actor-profile-banner">
            <div className="actor-profile-avatar">
              {actorProfile.photo ? (
                <img src={actorProfile.photo} alt={actorProfile.name} />
              ) : (
                <span className="actor-initial">{actorProfile.name.slice(0, 1)}</span>
              )}
            </div>
            <div className="actor-profile-info">
              <div className="actor-profile-top">
                <h2>{actorProfile.name}</h2>
                <button
                  type="button"
                  className={`small ${actorProfile.favorite ? "primary" : ""}`}
                  onClick={() => onToggleFavoriteActor(actorProfile.name, !actorProfile.favorite)}
                >
                  <Icon name={actorProfile.favorite ? "heartFill" : "heart"} size={13} />
                  {actorProfile.favorite ? "已收藏演员" : "收藏演员"}
                </button>
              </div>
              <div className="actor-profile-stats">
                <span>收录 {actorProfile.total} 部</span>
                <span>已看完 {actorProfile.watched} 部</span>
                <span>累计播放 {actorProfile.totalPlays} 次</span>
                {actorProfile.avgRating != null && (
                  <span className="accent-stat">我的均分 ★ {actorProfile.avgRating.toFixed(1)}</span>
                )}
              </div>
              {actorProfile.studios.length > 0 && (
                <div className="actor-profile-studios">
                  {actorProfile.studios.map((s) => (
                    <button
                      key={s}
                      type="button"
                      className="genre-chip"
                      onClick={() => onNav({ kind: "studio", name: s })}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {seriesProfile && (
          <section className="actor-profile-banner series-profile-banner">
            <div className="series-profile-cover">
              {seriesProfile.cover ? (
                <img src={seriesProfile.cover} alt={seriesProfile.name} />
              ) : (
                <span className="actor-initial">{seriesProfile.name.slice(0, 1)}</span>
              )}
            </div>
            <div className="actor-profile-info">
              <div className="actor-profile-top">
                <h2>{seriesProfile.name}</h2>
                <button
                  type="button"
                  className={`small ${seriesProfile.favorite ? "primary" : ""}`}
                  onClick={() => onToggleFavoriteSeries(seriesProfile.name, !seriesProfile.favorite)}
                >
                  <Icon name={seriesProfile.favorite ? "heartFill" : "heart"} size={13} />
                  {seriesProfile.favorite ? "已收藏系列" : "收藏系列"}
                </button>
                <button
                  type="button"
                  className="small primary"
                  disabled={fetchingSeries || seriesProfile.seedNumbers.length === 0}
                  onClick={() =>
                    onFetchSeriesCatalog(seriesProfile.name, seriesProfile.seedNumbers)
                  }
                  title="在线抓取该系列全部官方作品，自动比对本地并灰显缺失作品"
                >
                  <Icon name="refresh" size={13} />
                  {fetchingSeries
                    ? "正在获取系列全集…"
                    : seriesProfile.totalCatalog > 0
                      ? "刷新系列全集"
                      : "获取系列全部作品"}
                </button>
              </div>
              <div className="actor-profile-stats">
                <span>本地已收录 {seriesProfile.localCount} 部</span>
                {seriesProfile.totalCatalog > 0 && (
                  seriesProfile.allMissingCount === 0 ? (
                    <span className="accent-stat">
                      官方共 {seriesProfile.totalCatalog} 部 · 已全部集齐 ✓
                    </span>
                  ) : (
                    <span>
                      官方共 {seriesProfile.totalCatalog} 部 ·{" "}
                      <strong className="missing-stat-num">
                        缺失 {seriesProfile.allMissingCount} 部
                      </strong>
                    </span>
                  )
                )}
                <span>已看完 {seriesProfile.watched} 部</span>
                <span>累计播放 {seriesProfile.totalPlays} 次</span>
                {seriesProfile.avgRating != null && (
                  <span className="accent-stat">我的均分 ★ {seriesProfile.avgRating.toFixed(1)}</span>
                )}
              </div>
              {seriesProfile.allMissingCount > 0 && (
                <div className="series-filter-tabs">
                  <button
                    type="button"
                    className={`mini-btn ${seriesViewFilter === "all" ? "primary" : ""}`}
                    onClick={() => setSeriesViewFilter("all")}
                  >
                    全部 ({seriesProfile.localCount + seriesProfile.missingItems.length})
                  </button>
                  <button
                    type="button"
                    className={`mini-btn ${seriesViewFilter === "local" ? "primary" : ""}`}
                    onClick={() => setSeriesViewFilter("local")}
                  >
                    仅本地已有 ({seriesProfile.localCount})
                  </button>
                  <button
                    type="button"
                    className={`mini-btn ${seriesViewFilter === "missing" ? "primary" : ""}`}
                    onClick={() => setSeriesViewFilter("missing")}
                  >
                    仅缺失 ({seriesProfile.missingItems.length})
                  </button>
                </div>
              )}
            </div>
          </section>
        )}

        {seriesProfile && seriesViewFilter === "missing" ? null : videos.length === 0 ? (
          <div className="empty-state">
            <div className="empty-orb">
              <Icon name="film" size={34} />
            </div>
            <h2>
              {roots.length === 0
                ? "媒体库为空"
                : scanning
                  ? "正在扫描本地视频…"
                  : search || formatFilter || resFilter || durationFilter || statusFilter || ratingFilter || tagFilter
                    ? "没有符合筛选条件的视频"
                    : nav.kind === "playlist"
                      ? "这个播放列表还是空的"
                      : "当前分类下还没有视频"}
            </h2>
            <p>
              {nav.kind === "playlist"
                ? "在视频库中右键视频，或开启「多选」即可把视频添加到此播放列表。"
                : search || formatFilter || resFilter || durationFilter || statusFilter || ratingFilter || tagFilter
                  ? "试试清空关键词或放宽筛选条件。"
                  : "可以在侧边栏添加本地目录，或直接拖入视频文件播放。"}
            </p>
            <div className="empty-actions">
              {roots.length === 0 && (
                <button className="primary" onClick={onAddRoot}>
                  <Icon name="folderPlus" size={16} />
                  添加本地视频目录
                </button>
              )}
              <button onClick={onOpenFile}>
                <Icon name="fileOpen" size={16} />
                打开本地视频文件
              </button>
            </div>
          </div>
        ) : viewMode === "grid" ? (
          <div
            className="virtual-container"
            style={{ height: `${rowVirtualizer.getTotalSize()}px`, position: "relative" }}
          >
            {rowVirtualizer.getVirtualItems().map((vRow) => {
              const startIdx = vRow.index * gridCols;
              const rowVideos = videos.slice(startIdx, startIdx + gridCols);
              return (
                <div
                  key={vRow.key}
                  className="virtual-grid-row"
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    transform: `translateY(${vRow.start}px)`,
                    gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))`,
                    gap: `${GRID_GAP}px`,
                  }}
                >
                  {rowVideos.map((v, offset) => {
                    const idx = startIdx + offset;
                    const pct = progressPercent(v);
                    const res = resolutionBadge(v.width, v.height);
                    const isPreview = isPreviewVideo(v);
                    const meta = isPreview ? undefined : metadataMap.get(v.path);
                    const previewList = (meta?.previewPics ?? [])
                      .map((p) => resolveMediaSrc(p))
                      .filter((p): p is string => Boolean(p));
                    const isHoveringThis = hoverState?.path === v.path && previewList.length > 1;
                    const activeHoverPic = isHoveringThis
                      ? previewList[hoverState.idx % previewList.length]
                      : null;
                    const src =
                      activeHoverPic ??
                      thumbUrl(meta?.coverPath ?? v.thumbPath) ??
                      meta?.coverUrl ??
                      null;
                    const effRootName = rootMap.get(effectiveRootId(v))?.name ?? "";
                    const effDir = effectiveRelDir(v);
                    const moved = isVirtualMoved(v);
                    const categoryLabel = effDir ? `${effRootName} / ${effDir}` : effRootName;
                    const name = displayTitle(v);
                    const isSelected = selected.has(v.path);
                    const rev = reviews.get(v.path);
                    const actorLine = meta?.actors?.length
                      ? meta.actors.slice(0, 2).join(" / ") + (meta.releaseDate ? ` · ${meta.releaseDate.slice(0, 4)}` : "")
                      : meta?.studio || null;

                    return (
                      <article
                        key={v.path}
                        className={`video-card ${isSelected ? "selected" : ""} ${v.broken ? "broken" : ""}`}
                        onMouseDown={(e) => {
                          const dragPaths =
                            selectMode && selected.has(v.path) && selectedPaths.length > 0
                              ? selectedPaths
                              : [v.path];
                          const dragLabel =
                            dragPaths.length > 1 ? `${dragPaths.length} 部影片` : name;
                          onStartVideoDrag(e, dragPaths, dragLabel);
                        }}
                        onClick={(e) => {
                          if (selectMode || e.metaKey || e.ctrlKey) {
                            if (!selectMode) setSelectMode(true);
                            toggleSelect(v.path);
                          } else {
                            onPlay(v);
                          }
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          onContextMenu(v, e.clientX, e.clientY);
                        }}
                      >
                        <div
                          className="poster-wrap"
                          onMouseEnter={() => {
                            if (!selectMode && previewList.length > 1) {
                              startHoverPreview(v.path, previewList.length);
                            }
                          }}
                          onMouseLeave={() => {
                            if (hoverState?.path === v.path || hoverDelayRef.current) {
                              stopHoverPreview();
                            }
                          }}
                        >
                          {src ? (
                            <img src={src} alt={name} loading="lazy" />
                          ) : (
                            <div className="poster-placeholder">
                              <Icon name={v.broken ? "alert" : "film"} size={28} />
                              <span>{v.broken ? "文件异常" : v.ext}</span>
                            </div>
                          )}

                          {isHoveringThis && (
                            <div className="hover-preview-dots">
                              {previewList.slice(0, 10).map((_, dotIdx) => (
                                <span
                                  key={dotIdx}
                                  className={dotIdx === hoverState.idx ? "active" : ""}
                                />
                              ))}
                            </div>
                          )}

                          {!selectMode && (
                            <div className="poster-hover">
                              <span className="hover-play">
                                <Icon name="play" size={22} />
                              </span>
                            </div>
                          )}

                          {selectMode && (
                            <span className={`select-check ${isSelected ? "checked" : ""}`}>
                              {isSelected && <Icon name="check" size={13} />}
                            </span>
                          )}

                          <div className="badge-top-left">
                            {v.broken && <span className="pill danger">异常</span>}
                            {isPreviewVideo(v) && <span className="pill preview-pill">预览</span>}
                            {meta?.number && !isPreviewVideo(v) && (
                              <span className="pill number-pill">{meta.number}</span>
                            )}
                            {wallSet.has(v.path) && <span className="pill wall">监控墙待播</span>}
                            {rev?.rating != null && (
                              <span className="pill rating-pill">★ {rev.rating.toFixed(1)}</span>
                            )}
                            {res && <span className="pill accent">{res}</span>}
                            <span className="pill">{v.ext}</span>
                            {v.subtitleCount > 0 && <span className="pill sub">字幕</span>}
                          </div>

                          <div className="card-top-right">
                            <button
                              className="detail-btn inline"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenDetail(v);
                              }}
                              title="视频详情"
                            >
                              <Icon name="info" size={14} />
                            </button>
                            <button
                              className={`wl-btn inline ${v.watchLater ? "active" : ""}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleWatchLater(v);
                              }}
                              title={v.watchLater ? "移出稍后再看" : "加入稍后再看"}
                            >
                              <Icon name="bookmark" size={13} />
                            </button>
                            <button
                              className={`fav-btn inline ${v.favorite ? "active" : ""}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleFavorite(v);
                              }}
                              title={v.favorite ? "取消收藏" : "收藏"}
                            >
                              <Icon name={v.favorite ? "heartFill" : "heart"} size={14} />
                            </button>
                          </div>

                          <span className="play-count-pill" title={`点击播放 ${v.playCount ?? 0} 次`}>
                            <Icon name="play" size={10} />
                            {v.playCount ?? 0}
                          </span>

                          {v.duration > 0 && <span className="duration-pill">{formatTime(v.duration)}</span>}

                          {pct > 0 && (
                            <div className="card-progress">
                              <div className="card-progress-fill" style={{ width: `${pct}%` }} />
                            </div>
                          )}
                        </div>

                        <div className="card-body">
                          <h3 title={name}>{name}</h3>
                          <div className="card-meta">
                            <span
                              className="card-cat"
                              title={
                                actorLine ||
                                (moved ? `${categoryLabel}（虚拟目录映射）` : categoryLabel)
                              }
                            >
                              {actorLine || (moved ? `↳ ${effDir || effRootName || "根目录"}` : effDir || effRootName || "根目录")}
                            </span>
                            <span className="card-size">{formatBytes(v.fileSize)}</span>
                          </div>
                          {activePlaylist && (
                            <div className="pl-card-actions" onClick={(e) => e.stopPropagation()}>
                              <button
                                className="mini-btn"
                                disabled={idx === 0}
                                onClick={() => onMovePlaylistItem(activePlaylist.id, idx, -1)}
                                title="上移"
                              >
                                <Icon name="arrowUp" size={12} />
                              </button>
                              <button
                                className="mini-btn"
                                disabled={idx === videos.length - 1}
                                onClick={() => onMovePlaylistItem(activePlaylist.id, idx, 1)}
                                title="下移"
                              >
                                <Icon name="arrowDown" size={12} />
                              </button>
                              <button
                                className="mini-btn danger"
                                onClick={() => onRemoveFromPlaylist(activePlaylist.id, v.path)}
                                title="从播放列表移除"
                              >
                                移除
                              </button>
                            </div>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="virtual-list-wrap">
            <div className={`virtual-list-head ${selectMode ? "with-check" : ""}`}>
              {selectMode && <span />}
              <span>视频</span>
              <span>分类目录</span>
              <span>规格</span>
              <span>播放量</span>
              <span>时长</span>
              <span>大小</span>
              <span>操作</span>
            </div>
            <div style={{ height: `${rowVirtualizer.getTotalSize()}px`, position: "relative" }}>
              {rowVirtualizer.getVirtualItems().map((vRow) => {
                const idx = vRow.index;
                const v = videos[idx];
                if (!v) return null;
                const pct = progressPercent(v);
                const res = resolutionBadge(v.width, v.height);
                const meta = isPreviewVideo(v) ? undefined : metadataMap.get(v.path);
                const src = thumbUrl(meta?.coverPath ?? v.thumbPath) ?? meta?.coverUrl ?? null;
                const effRootName = rootMap.get(effectiveRootId(v))?.name ?? "";
                const effDir = effectiveRelDir(v);
                const moved = isVirtualMoved(v);
                const cat = effDir ? `${effRootName} / ${effDir}` : effRootName;
                const name = displayTitle(v);
                const isSelected = selected.has(v.path);
                const rev = reviews.get(v.path);

                return (
                  <div
                    key={v.path}
                    className={`virtual-list-row ${selectMode ? "with-check" : ""} ${isSelected ? "selected" : ""} ${v.broken ? "broken" : ""}`}
                    onMouseDown={(e) => {
                      const dragPaths =
                        selectMode && selected.has(v.path) && selectedPaths.length > 0
                          ? selectedPaths
                          : [v.path];
                      const dragLabel =
                        dragPaths.length > 1 ? `${dragPaths.length} 部影片` : name;
                      onStartVideoDrag(e, dragPaths, dragLabel);
                    }}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      width: "100%",
                      height: `${vRow.size}px`,
                      transform: `translateY(${vRow.start}px)`,
                    }}
                    onClick={(e) => {
                      if (selectMode || e.metaKey || e.ctrlKey) {
                        if (!selectMode) setSelectMode(true);
                        toggleSelect(v.path);
                      } else {
                        onPlay(v);
                      }
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      onContextMenu(v, e.clientX, e.clientY);
                    }}
                  >
                    {selectMode && (
                      <div>
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelect(v.path)}
                          onClick={(e) => e.stopPropagation()}
                        />
                      </div>
                    )}
                    <div className="list-title-cell">
                      <div className="list-thumb">
                        {src ? <img src={src} alt="" loading="lazy" /> : <Icon name="film" size={16} />}
                        {pct > 0 && (
                          <span className="list-progress">
                            <i style={{ width: `${pct}%` }} />
                          </span>
                        )}
                      </div>
                      <div className="list-name">
                        <span title={name}>{name}</span>
                        {rev?.rating != null && (
                          <em className="rating-inline-tag">★ {rev.rating.toFixed(1)}</em>
                        )}
                        {wallSet.has(v.path) && <em className="wall-tag">监控墙待播</em>}
                        {v.broken && <em className="offline-tag">异常</em>}
                        {v.completed && <em className="watched-tag">已看</em>}
                        {v.favorite && (
                          <span className="list-fav">
                            <Icon name="heartFill" size={12} />
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="muted ellipsis" title={moved ? `${cat}（虚拟映射）` : cat}>
                      {moved ? `↳ ${cat || "—"}` : cat || "—"}
                    </div>
                    <div className="list-specs">
                      <span className="mini-tag">{v.ext}</span>
                      {res && <span className="mini-tag accent">{res}</span>}
                      {v.videoCodec && <span className="mini-tag">{v.videoCodec}</span>}
                    </div>
                    <div className="muted play-count-cell">
                      <Icon name="play" size={11} />
                      <span>{v.playCount ?? 0}</span>
                    </div>
                    <div className="muted">{v.duration > 0 ? formatTime(v.duration) : "—"}</div>
                    <div className="muted">{formatBytes(v.fileSize)}</div>
                    <div onClick={(e) => e.stopPropagation()}>
                      <div className="row-ops">
                        <button
                          className="mini-btn"
                          title="视频详情"
                          onClick={() => onOpenDetail(v)}
                        >
                          <Icon name="info" size={13} />
                        </button>
                        {activePlaylist && (
                          <>
                            <button
                              className="mini-btn"
                              disabled={idx === 0}
                              onClick={() => onMovePlaylistItem(activePlaylist.id, idx, -1)}
                            >
                              <Icon name="arrowUp" size={12} />
                            </button>
                            <button
                              className="mini-btn"
                              disabled={idx === videos.length - 1}
                              onClick={() => onMovePlaylistItem(activePlaylist.id, idx, 1)}
                            >
                              <Icon name="arrowDown" size={12} />
                            </button>
                            <button
                              className="mini-btn danger"
                              onClick={() => onRemoveFromPlaylist(activePlaylist.id, v.path)}
                            >
                              <Icon name="close" size={12} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {seriesProfile &&
          seriesViewFilter !== "local" &&
          seriesProfile.missingItems.length > 0 && (
            <section className="missing-series-section">
              <div className="missing-series-head">
                <h3>
                  系列缺失作品（{seriesProfile.missingItems.length} 部）
                </h3>
                <small>灰显表示本地尚未收录，点击任意卡片仍可查看详情与补抓完整信息</small>
              </div>
              <div className="missing-series-grid">
                {seriesProfile.missingItems.map((item) => {
                  const mCover = resolveMediaSrc(item.coverPath ?? item.coverUrl);
                  const subLine = item.actors.length
                    ? item.actors.slice(0, 2).join(" / ") +
                      (item.releaseDate ? ` · ${item.releaseDate}` : "")
                    : item.releaseDate || "点击查看详情";
                  return (
                    <article
                      key={`${item.seriesName}:${item.number}`}
                      className="video-card missing-series-card"
                      onClick={() => onOpenMissingDetail(item)}
                      title={`${item.number} · ${item.title || ""}（本地缺失，点击查看详细信息）`}
                    >
                      <div className="poster-wrap">
                        {mCover ? (
                          <img src={mCover} alt={item.title || item.number} loading="lazy" />
                        ) : (
                          <div className="poster-placeholder">
                            <Icon name="film" size={26} />
                            <span>{item.number}</span>
                          </div>
                        )}
                        <div className="badge-top-left">
                          <span className="pill missing-pill">缺失</span>
                          <span className="pill number-pill">{item.number}</span>
                        </div>
                      </div>
                      <div className="card-body">
                        <h3 title={item.title || item.number}>{item.title || item.number}</h3>
                        <div className="card-meta">
                          <span className="card-cat" title={subLine}>
                            {subLine}
                          </span>
                          <span className="card-size">
                            {item.detailLoaded ? "已详查" : "待查详情"}
                          </span>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}
      </div>
    </main>
  );
}
