import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { isPreviewVideo } from "../format";
import Icon from "../icons";
import MetadataBatchButton from "./MetadataBatchButton";
import type { NavTarget, ScrapeBatchMode, ScrapeProgress, SeriesCatalogItem, VideoItem, VideoMetadata, VideoReview } from "../types";

export interface CinemaHistoryItem {
  kind: "actor" | "studio" | "series";
  name: string;
  visitedAt: number;
}

const ACTORS_STATE_KEY = "weakplayer_actors_view_state";
const ACTORS_SCROLL_KEY = "weakplayer_actors_scroll_map";
const ACTORS_HISTORY_KEY = "weakplayer_actors_history";
const MAX_HISTORY_ITEMS = 16;

type BrowseTab = "actors" | "studios" | "series";
type ActorSort = "count" | "rating" | "plays" | "name";

interface PersistedActorsState {
  tab: BrowseTab;
  onlyFavActors: boolean;
  onlyFavSeries: boolean;
  actorSort: ActorSort;
  query: string;
}

function loadActorsState(): PersistedActorsState {
  const fallback: PersistedActorsState = {
    tab: "actors",
    onlyFavActors: false,
    onlyFavSeries: false,
    actorSort: "count",
    query: "",
  };
  try {
    const raw = localStorage.getItem(ACTORS_STATE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedActorsState>;
    return {
      tab: parsed.tab === "studios" || parsed.tab === "series" ? parsed.tab : "actors",
      onlyFavActors: Boolean(parsed.onlyFavActors),
      onlyFavSeries: Boolean(parsed.onlyFavSeries),
      actorSort:
        parsed.actorSort === "rating" || parsed.actorSort === "plays" || parsed.actorSort === "name"
          ? parsed.actorSort
          : "count",
      query: typeof parsed.query === "string" ? parsed.query : "",
    };
  } catch {
    return fallback;
  }
}

function loadScrollMap(): Record<BrowseTab, number> {
  const fallback: Record<BrowseTab, number> = { actors: 0, studios: 0, series: 0 };
  try {
    const raw = localStorage.getItem(ACTORS_SCROLL_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<Record<BrowseTab, number>>;
    return {
      actors: typeof parsed.actors === "number" && parsed.actors > 0 ? parsed.actors : 0,
      studios: typeof parsed.studios === "number" && parsed.studios > 0 ? parsed.studios : 0,
      series: typeof parsed.series === "number" && parsed.series > 0 ? parsed.series : 0,
    };
  } catch {
    return fallback;
  }
}

export function loadCinemaHistory(): CinemaHistoryItem[] {
  try {
    const raw = localStorage.getItem(ACTORS_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is CinemaHistoryItem =>
        x &&
        (x.kind === "actor" || x.kind === "studio" || x.kind === "series") &&
        typeof x.name === "string" &&
        x.name.trim().length > 0,
    );
  } catch {
    return [];
  }
}

export function recordCinemaHistory(kind: "actor" | "studio" | "series", name: string): CinemaHistoryItem[] {
  const trimmed = name.trim();
  if (!trimmed) return loadCinemaHistory();
  const prev = loadCinemaHistory().filter((item) => !(item.kind === kind && item.name === trimmed));
  const next: CinemaHistoryItem[] = [
    { kind, name: trimmed, visitedAt: Date.now() },
    ...prev,
  ].slice(0, MAX_HISTORY_ITEMS);
  try {
    localStorage.setItem(ACTORS_HISTORY_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

interface Props {
  videos: VideoItem[];
  metadataMap: Map<string, VideoMetadata>;
  reviews: Map<string, VideoReview>;
  favoriteActors: Set<string>;
  favoriteSeries: Set<string>;
  seriesCatalogMap: Map<string, SeriesCatalogItem[]>;
  allLocalNumberKeys: Set<string>;
  scrapeProgress: ScrapeProgress | null;
  onNav: (target: NavTarget) => void;
  onToggleFavoriteActor: (name: string, favorite: boolean) => void;
  onToggleFavoriteSeries: (name: string, favorite: boolean) => void;
  onRunBatch: (paths: string[], mode: ScrapeBatchMode) => void;
  onCancelScrape: () => void;
  onOpenSettings: () => void;
}

interface ActorSummary {
  name: string;
  photo: string | null;
  count: number;
  watched: number;
  totalPlays: number;
  avgRating: number | null;
  ratedCount: number;
  favorite: boolean;
  coverFallback: string | null;
}

interface GroupSummary {
  name: string;
  count: number;
  watched: number;
  cover: string | null;
}

const HISTORY_KIND_LABEL: Record<CinemaHistoryItem["kind"], string> = {
  actor: "演员",
  studio: "片商",
  series: "系列",
};

function resolveImg(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (raw.startsWith("http://") || raw.startsWith("https://")) return raw;
  return convertFileSrc(raw);
}

export default function ActorsView({
  videos,
  metadataMap,
  reviews,
  favoriteActors,
  favoriteSeries,
  seriesCatalogMap,
  allLocalNumberKeys,
  scrapeProgress,
  onNav,
  onToggleFavoriteActor,
  onToggleFavoriteSeries,
  onRunBatch,
  onCancelScrape,
  onOpenSettings,
}: Props) {
  const batchRunning = Boolean(scrapeProgress?.running);
  const initialState = useMemo(() => loadActorsState(), []);
  const [tab, setTab] = useState<BrowseTab>(initialState.tab);
  const [query, setQuery] = useState(initialState.query);
  const [onlyFavActors, setOnlyFavActors] = useState(initialState.onlyFavActors);
  const [onlyFavSeries, setOnlyFavSeries] = useState(initialState.onlyFavSeries);
  const [actorSort, setActorSort] = useState<ActorSort>(initialState.actorSort);
  const [history, setHistory] = useState<CinemaHistoryItem[]>(loadCinemaHistory);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const scrollMapRef = useRef<Record<BrowseTab, number>>(loadScrollMap());

  useEffect(() => {
    try {
      const state: PersistedActorsState = { tab, onlyFavActors, onlyFavSeries, actorSort, query };
      localStorage.setItem(ACTORS_STATE_KEY, JSON.stringify(state));
    } catch {
      // ignore
    }
  }, [tab, onlyFavActors, onlyFavSeries, actorSort, query]);

  // Restore exact per-tab scroll position synchronously on mount or tab switch
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = scrollMapRef.current[tab] ?? 0;
  }, [tab]);

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    scrollMapRef.current[tab] = Math.round(e.currentTarget.scrollTop);
    try {
      localStorage.setItem(ACTORS_SCROLL_KEY, JSON.stringify(scrollMapRef.current));
    } catch {
      // ignore
    }
  };

  const openEntity = (kind: "actor" | "studio" | "series", name: string) => {
    setHistory(recordCinemaHistory(kind, name));
    onNav({ kind, name });
  };

  const clearHistory = () => {
    setHistory([]);
    try {
      localStorage.removeItem(ACTORS_HISTORY_KEY);
    } catch {
      // ignore
    }
  };

  const { actors, studios, seriesList, scrapedCount } = useMemo(() => {
    const actorMap = new Map<string, ActorSummary & { ratingSum: number }>();
    const studioMap = new Map<string, GroupSummary>();
    const seriesMap = new Map<string, GroupSummary>();
    let scraped = 0;

    for (const v of videos) {
      if (isPreviewVideo(v)) continue;
      const m = metadataMap.get(v.path);
      if (!m) continue;
      scraped += 1;
      const cover = resolveImg(m.coverPath ?? m.coverUrl ?? v.thumbPath);
      const rev = reviews.get(v.path);
      const userRating = rev?.rating ?? null;
      const plays = v.playCount ?? 0;

      for (const name of m.actors) {
        if (!name.trim()) continue;
        const existing = actorMap.get(name);
        const photo = resolveImg(m.actorsPhoto[name]);
        if (existing) {
          existing.count += 1;
          if (v.completed) existing.watched += 1;
          existing.totalPlays += plays;
          if (userRating != null) {
            existing.ratingSum += userRating;
            existing.ratedCount += 1;
            existing.avgRating = existing.ratingSum / existing.ratedCount;
          }
          if (!existing.photo && photo) existing.photo = photo;
          if (!existing.coverFallback && cover) existing.coverFallback = cover;
        } else {
          actorMap.set(name, {
            name,
            photo,
            count: 1,
            watched: v.completed ? 1 : 0,
            totalPlays: plays,
            avgRating: userRating,
            ratedCount: userRating != null ? 1 : 0,
            ratingSum: userRating ?? 0,
            favorite: favoriteActors.has(name),
            coverFallback: cover,
          });
        }
      }

      if (m.studio && m.studio.trim()) {
        const s = m.studio.trim();
        const ex = studioMap.get(s);
        if (ex) {
          ex.count += 1;
          if (v.completed) ex.watched += 1;
          if (!ex.cover && cover) ex.cover = cover;
        } else {
          studioMap.set(s, { name: s, count: 1, watched: v.completed ? 1 : 0, cover });
        }
      }

      if (m.series && m.series.trim()) {
        const sr = m.series.trim();
        const ex = seriesMap.get(sr);
        if (ex) {
          ex.count += 1;
          if (v.completed) ex.watched += 1;
          if (!ex.cover && cover) ex.cover = cover;
        } else {
          seriesMap.set(sr, { name: sr, count: 1, watched: v.completed ? 1 : 0, cover });
        }
      }
    }

    const byCount = <T extends { count: number; name: string }>(arr: T[]) =>
      arr.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-CN"));

    return {
      actors: [...actorMap.values()],
      studios: byCount([...studioMap.values()]),
      seriesList: byCount([...seriesMap.values()]),
      scrapedCount: scraped,
    };
  }, [videos, metadataMap, reviews, favoriteActors]);

  const q = query.trim().toLowerCase();
  const filteredActors = useMemo(() => {
    let list = actors;
    if (onlyFavActors) list = list.filter((a) => a.favorite);
    if (q) list = list.filter((a) => a.name.toLowerCase().includes(q));
    return [...list].sort((a, b) => {
      // Pin favorite actors to top
      if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
      switch (actorSort) {
        case "rating":
          return (b.avgRating ?? -1) - (a.avgRating ?? -1) || b.count - a.count;
        case "plays":
          return b.totalPlays - a.totalPlays || b.count - a.count;
        case "name":
          return a.name.localeCompare(b.name, "zh-CN");
        default:
          return b.count - a.count || a.name.localeCompare(b.name, "zh-CN");
      }
    });
  }, [actors, onlyFavActors, q, actorSort]);

  const filteredStudios = useMemo(
    () => (q ? studios.filter((s) => s.name.toLowerCase().includes(q)) : studios),
    [studios, q],
  );
  const filteredSeries = useMemo(() => {
    let list = seriesList;
    if (onlyFavSeries) list = list.filter((s) => favoriteSeries.has(s.name));
    if (q) list = list.filter((s) => s.name.toLowerCase().includes(q));
    return [...list].sort((a, b) => {
      const fa = favoriteSeries.has(a.name);
      const fb = favoriteSeries.has(b.name);
      if (fa !== fb) return fa ? -1 : 1;
      return b.count - a.count || a.name.localeCompare(b.name, "zh-CN");
    });
  }, [seriesList, onlyFavSeries, favoriteSeries, q]);

  const favActorCount = useMemo(() => actors.filter((a) => a.favorite).length, [actors]);
  const favSeriesCount = useMemo(
    () => seriesList.filter((s) => favoriteSeries.has(s.name)).length,
    [seriesList, favoriteSeries],
  );

  return (
    <main className="library-main">
      <header className="library-header">
        <div className="header-left">
          <span className="crumb-current">影院影人库</span>
          <span className="count-pill">
            已刮削 {scrapedCount} / {videos.filter((v) => !isPreviewVideo(v)).length} 部正片
          </span>
          <div className="cinema-tabs">
            <button
              className={`tab-btn ${tab === "actors" ? "active" : ""}`}
              onClick={() => setTab("actors")}
            >
              演员 ({actors.length})
            </button>
            <button
              className={`tab-btn ${tab === "studios" ? "active" : ""}`}
              onClick={() => setTab("studios")}
            >
              片商 ({studios.length})
            </button>
            <button
              className={`tab-btn ${tab === "series" ? "active" : ""}`}
              onClick={() => setTab("series")}
            >
              系列 ({seriesList.length})
            </button>
          </div>
        </div>

        <div className="header-tools">
          <div className="search-box">
            <Icon name="search" size={14} />
            <input
              placeholder={
                tab === "actors" ? "搜索演员姓名…" : tab === "studios" ? "搜索片商名称…" : "搜索系列名称…"
              }
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button className="clear-search" onClick={() => setQuery("")}>
                <Icon name="close" size={12} />
              </button>
            )}
          </div>

          {tab === "actors" && actors.length > 0 && (
            <>
              <button
                className={`chip-toggle ${onlyFavActors ? "active" : ""}`}
                onClick={() => setOnlyFavActors((v) => !v)}
                title="仅显示已收藏置顶的演员"
              >
                <Icon name={onlyFavActors ? "heartFill" : "heart"} size={13} />
                收藏 ({favActorCount})
              </button>
              <select
                className="filter-select"
                value={actorSort}
                onChange={(e) => setActorSort(e.target.value as ActorSort)}
                aria-label="演员排序"
              >
                <option value="count">按作品数</option>
                <option value="rating">按我的均分</option>
                <option value="plays">按播放次数</option>
                <option value="name">按姓名</option>
              </select>
            </>
          )}

          {tab === "series" && seriesList.length > 0 && (
            <button
              className={`chip-toggle ${onlyFavSeries ? "active" : ""}`}
              onClick={() => setOnlyFavSeries((v) => !v)}
              title="仅显示已收藏置顶的系列"
            >
              <Icon name={onlyFavSeries ? "heartFill" : "heart"} size={13} />
              收藏 ({favSeriesCount})
            </button>
          )}

          <MetadataBatchButton
            videos={videos}
            metadataMap={metadataMap}
            scrapeProgress={scrapeProgress}
            onRunBatch={onRunBatch}
            onCancel={onCancelScrape}
            primary
          />
          <button className="small" onClick={onOpenSettings} title="配置代理、站点与 Cookie">
            <Icon name="settings" size={14} />
            刮削设置
          </button>
        </div>
      </header>

      <div className="library-content" ref={scrollRef} onScroll={handleScroll}>
        {scrapedCount > 0 && history.length > 0 && (
          <div className="cinema-history-bar">
            <span className="cinema-history-label">
              <Icon name="clock" size={12} />
              最近浏览
            </span>
            <div className="cinema-history-chips">
              {history.map((item) => (
                <button
                  key={`${item.kind}:${item.name}`}
                  type="button"
                  className="cinema-history-chip"
                  onClick={() => openEntity(item.kind, item.name)}
                  title={`${HISTORY_KIND_LABEL[item.kind]} · ${item.name}`}
                >
                  <em>{HISTORY_KIND_LABEL[item.kind]}</em>
                  <span>{item.name}</span>
                </button>
              ))}
            </div>
            <button
              type="button"
              className="mini-btn"
              onClick={clearHistory}
              title="清空最近浏览记录"
            >
              清空
            </button>
          </div>
        )}

        {scrapedCount === 0 ? (
          <div className="empty-state">
            <div className="empty-orb">
              <Icon name="wand" size={34} />
            </div>
            <h2>还没有已刮削的影院元数据</h2>
            <p>
              点击上方「下载缺失元数据」，或在任意视频右键 / 详情弹窗中点击「刮削元数据」，即可自动识别番号、拉取高清封面、女优头像、剧情与标签，建立你的专属影院索引。
            </p>
            <div className="empty-actions">
              {videos.some((v) => !v.broken && !isPreviewVideo(v)) && (
                <button
                  className="primary"
                  disabled={batchRunning}
                  onClick={() =>
                    onRunBatch(
                      videos
                        .filter((v) => !v.broken && !isPreviewVideo(v) && !metadataMap.has(v.path))
                        .map((v) => v.path),
                      "missing",
                    )
                  }
                >
                  <Icon name="download" size={15} />
                  {batchRunning
                    ? "正在批量下载…"
                    : `下载缺失元数据 (${videos.filter((v) => !v.broken && !isPreviewVideo(v)).length} 部正片)`}
                </button>
              )}
              <button onClick={onOpenSettings}>
                <Icon name="settings" size={15} />
                检查刮削引擎与代理配置
              </button>
            </div>
          </div>
        ) : tab === "actors" ? (
          filteredActors.length === 0 ? (
            <div className="empty-state">
              <h2>{onlyFavActors ? "还没有收藏的演员" : "没有匹配的演员"}</h2>
              <p>{onlyFavActors ? "点击演员卡片右上角心形按钮即可收藏并置顶常看演员。" : "换一个关键词试试。"}</p>
            </div>
          ) : (
            <div className="actors-grid">
              {filteredActors.map((actor) => (
                <article
                  key={actor.name}
                  className={`actor-card ${actor.favorite ? "is-fav" : ""}`}
                  onClick={() => openEntity("actor", actor.name)}
                >
                  <button
                    type="button"
                    className={`actor-fav-btn ${actor.favorite ? "active" : ""}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleFavoriteActor(actor.name, !actor.favorite);
                    }}
                    title={actor.favorite ? "取消收藏置顶" : "收藏并置顶此演员"}
                  >
                    <Icon name={actor.favorite ? "heartFill" : "heart"} size={14} />
                  </button>
                  <div className="actor-avatar-box">
                    {actor.photo ? (
                      <img src={actor.photo} alt={actor.name} loading="lazy" />
                    ) : actor.coverFallback ? (
                      <img
                        src={actor.coverFallback}
                        alt={actor.name}
                        className="actor-cover-blur"
                        loading="lazy"
                      />
                    ) : (
                      <span className="actor-initial">{actor.name.slice(0, 1)}</span>
                    )}
                  </div>
                  <div className="actor-card-info">
                    <strong title={actor.name}>{actor.name}</strong>
                    <small>
                      {actor.count} 部作品{actor.watched > 0 ? ` · 已看 ${actor.watched}` : ""}
                    </small>
                    {(actor.avgRating != null || actor.totalPlays > 0) && (
                      <div className="actor-card-stats">
                        {actor.avgRating != null && (
                          <span className="actor-stat-pill rating">★ {actor.avgRating.toFixed(1)}</span>
                        )}
                        {actor.totalPlays > 0 && (
                          <span className="actor-stat-pill">▶ {actor.totalPlays}</span>
                        )}
                      </div>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )
        ) : tab === "series" && filteredSeries.length === 0 ? (
          <div className="empty-state">
            <h2>{onlyFavSeries ? "还没有收藏的系列" : "没有匹配的系列"}</h2>
            <p>{onlyFavSeries ? "点击系列卡片右上角心形按钮即可收藏并置顶常追系列。" : "换一个关键词试试。"}</p>
          </div>
        ) : (
          <div className="cinema-group-grid">
            {(tab === "studios" ? filteredStudios : filteredSeries).map((g) => {
              const isSeriesTab = tab === "series";
              const isFavSeries = isSeriesTab && favoriteSeries.has(g.name);
              const catalog = isSeriesTab ? (seriesCatalogMap.get(g.name) ?? []) : [];
              const missingCnt =
                catalog.length > 0
                  ? catalog.filter(
                      (c) => !allLocalNumberKeys.has(c.number.replace(/[^A-Za-z0-9]/g, "").toUpperCase()),
                    ).length
                  : null;
              return (
                <article
                  key={g.name}
                  className={`cinema-group-card ${isFavSeries ? "is-fav" : ""}`}
                  onClick={() => openEntity(isSeriesTab ? "series" : "studio", g.name)}
                >
                  {isSeriesTab && (
                    <button
                      type="button"
                      className={`actor-fav-btn ${isFavSeries ? "active" : ""}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFavoriteSeries(g.name, !isFavSeries);
                      }}
                      title={isFavSeries ? "取消收藏此系列" : "收藏并置顶此系列"}
                    >
                      <Icon name={isFavSeries ? "heartFill" : "heart"} size={14} />
                    </button>
                  )}
                  <div className="cinema-group-cover">
                    {g.cover ? (
                      <img src={g.cover} alt={g.name} loading="lazy" />
                    ) : (
                      <div className="poster-placeholder">
                        <Icon name="film" size={26} />
                      </div>
                    )}
                    {missingCnt !== null ? (
                      <span className={`duration-pill ${missingCnt === 0 ? "complete-pill" : ""}`}>
                        {missingCnt === 0
                          ? `已集齐 ${catalog.length} 部`
                          : `收录 ${catalog.length - missingCnt} / ${catalog.length}`}
                      </span>
                    ) : (
                      <span className="duration-pill">{g.count} 部</span>
                    )}
                  </div>
                  <div className="cinema-group-body">
                    <strong title={g.name}>{g.name}</strong>
                    <small>
                      已看 {g.watched} / {g.count}
                      {missingCnt !== null && missingCnt > 0 ? ` · 缺 ${missingCnt} 部` : ""}
                    </small>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}
