import { useMemo, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { isPreviewVideo } from "../format";
import Icon from "../icons";
import MetadataBatchButton from "./MetadataBatchButton";
import type { NavTarget, ScrapeBatchMode, ScrapeProgress, VideoItem, VideoMetadata, VideoReview } from "../types";

interface Props {
  videos: VideoItem[];
  metadataMap: Map<string, VideoMetadata>;
  reviews: Map<string, VideoReview>;
  favoriteActors: Set<string>;
  scrapeProgress: ScrapeProgress | null;
  onNav: (target: NavTarget) => void;
  onToggleFavoriteActor: (name: string, favorite: boolean) => void;
  onRunBatch: (paths: string[], mode: ScrapeBatchMode) => void;
  onCancelScrape: () => void;
  onOpenSettings: () => void;
}

type BrowseTab = "actors" | "studios" | "series";
type ActorSort = "count" | "rating" | "plays" | "name";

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
  scrapeProgress,
  onNav,
  onToggleFavoriteActor,
  onRunBatch,
  onCancelScrape,
  onOpenSettings,
}: Props) {
  const batchRunning = Boolean(scrapeProgress?.running);
  const [tab, setTab] = useState<BrowseTab>("actors");
  const [query, setQuery] = useState("");
  const [onlyFavActors, setOnlyFavActors] = useState(false);
  const [actorSort, setActorSort] = useState<ActorSort>("count");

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
  const filteredSeries = useMemo(
    () => (q ? seriesList.filter((s) => s.name.toLowerCase().includes(q)) : seriesList),
    [seriesList, q],
  );

  const favActorCount = useMemo(() => actors.filter((a) => a.favorite).length, [actors]);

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

      <div className="library-content">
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
                  onClick={() => onNav({ kind: "actor", name: actor.name })}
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
        ) : (
          <div className="cinema-group-grid">
            {(tab === "studios" ? filteredStudios : filteredSeries).map((g) => (
              <article
                key={g.name}
                className="cinema-group-card"
                onClick={() =>
                  onNav(
                    tab === "studios"
                      ? { kind: "studio", name: g.name }
                      : { kind: "series", name: g.name },
                  )
                }
              >
                <div className="cinema-group-cover">
                  {g.cover ? (
                    <img src={g.cover} alt={g.name} loading="lazy" />
                  ) : (
                    <div className="poster-placeholder">
                      <Icon name="film" size={26} />
                    </div>
                  )}
                  <span className="duration-pill">{g.count} 部</span>
                </div>
                <div className="cinema-group-body">
                  <strong title={g.name}>{g.name}</strong>
                  <small>已看 {g.watched} / {g.count}</small>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
