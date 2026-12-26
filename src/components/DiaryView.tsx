import { useMemo, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { formatClockTime, formatWatchDuration, parseTimestampTokens } from "../format";
import Icon from "../icons";
import type { VideoItem, VideoReview, WatchSession } from "../types";
import StarRating from "./StarRating";

interface Props {
  sessions: WatchSession[];
  videos: VideoItem[];
  reviews: Map<string, VideoReview>;
  onPlayPath: (path: string, startPos?: number) => void;
  onOpenReview: (videoPath: string, videoTitle: string) => void;
  onOpenBackfill: (defaultDate?: string) => void;
  onEditSession: (session: WatchSession) => void;
  onDeleteSession: (session: WatchSession) => void;
}

export default function DiaryView({
  sessions,
  videos,
  reviews,
  onPlayPath,
  onOpenReview,
  onOpenBackfill,
  onEditSession,
  onDeleteSession,
}: Props) {
  const [year, setYear] = useState("");
  const [month, setMonth] = useState("");
  const [dateFilter, setDateFilter] = useState("");
  const [kindFilter, setKindFilter] = useState<"all" | "first" | "rewatch" | "recommended">("all");
  const [search, setSearch] = useState("");

  const videoMap = useMemo(() => new Map(videos.map((v) => [v.path, v])), [videos]);

  const years = useMemo(() => {
    const set = new Set<string>();
    for (const s of sessions) {
      if (s.watchDate.length >= 4) set.add(s.watchDate.slice(0, 4));
    }
    return [...set].sort((a, b) => b.localeCompare(a));
  }, [sessions]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sessions.filter((s) => {
      if (year && !s.watchDate.startsWith(year)) return false;
      if (month && s.watchDate.slice(5, 7) !== month) return false;
      if (dateFilter && s.watchDate !== dateFilter) return false;
      if (kindFilter === "first" && s.isRewatch) return false;
      if (kindFilter === "rewatch" && !s.isRewatch) return false;
      const rev = reviews.get(s.videoPath);
      if (kindFilter === "recommended" && rev?.recommended !== true) return false;
      if (q) {
        const hay = `${s.videoTitle} ${s.category} ${s.note} ${rev?.shortReview ?? ""} ${rev?.tags ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sessions, year, month, dateFilter, kindFilter, search, reviews]);

  const grouped = useMemo(() => {
    const map = new Map<string, WatchSession[]>();
    for (const s of filtered) {
      const list = map.get(s.watchDate) ?? [];
      list.push(s);
      map.set(s.watchDate, list);
    }
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [filtered]);

  const totalWatchSec = useMemo(
    () => filtered.reduce((acc, s) => acc + s.watchedSeconds, 0),
    [filtered],
  );

  return (
    <main className="library-main">
      <header className="library-header">
        <div className="header-left">
          <span className="crumb-current">观影日记</span>
          <span className="count-pill">
            {filtered.length} 次记录 · 实看 {formatWatchDuration(totalWatchSec)}
          </span>
        </div>

        <div className="header-tools">
          <div className="search-box">
            <Icon name="search" size={14} />
            <input
              placeholder="搜索片名、笔记、短评、标签…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button className="clear-search" onClick={() => setSearch("")}>
                <Icon name="close" size={12} />
              </button>
            )}
          </div>

          <select value={year} onChange={(e) => setYear(e.target.value)}>
            <option value="">全部年份</option>
            {years.map((y) => (
              <option key={y} value={y}>
                {y} 年
              </option>
            ))}
          </select>

          <select value={month} onChange={(e) => setMonth(e.target.value)}>
            <option value="">全部月份</option>
            {Array.from({ length: 12 }, (_, i) => {
              const m = String(i + 1).padStart(2, "0");
              return (
                <option key={m} value={m}>
                  {i + 1} 月
                </option>
              );
            })}
          </select>

          <input
            type="date"
            className="date-filter"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            title="按指定日期筛选"
          />
          {dateFilter && (
            <button className="mini-btn" onClick={() => setDateFilter("")}>
              清除日期
            </button>
          )}

          <select
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value as typeof kindFilter)}
          >
            <option value="all">全部记录</option>
            <option value="first">仅首次观看</option>
            <option value="rewatch">仅重看</option>
            <option value="recommended">仅已推荐</option>
          </select>

          <button className="primary" onClick={() => onOpenBackfill()}>
            <Icon name="plus" size={14} />
            补录记录
          </button>
        </div>
      </header>

      <div className="library-content">
        {grouped.length === 0 ? (
          <div className="empty-state">
            <div className="empty-orb">
              <Icon name="book" size={32} />
            </div>
            <h2>{sessions.length === 0 ? "还没有观影日记" : "没有符合筛选条件的记录"}</h2>
            <p>
              每次播放视频时，weakPlayer 会自动记录开始/结束时间与真实观看时长（暂停时间不计入），同一视频的多次观看也会独立保存；你也可以手动补录过往观影。
            </p>
            <button className="primary" onClick={() => onOpenBackfill()}>
              <Icon name="plus" size={15} />
              补录第一条观影记录
            </button>
          </div>
        ) : (
          <div className="diary-timeline">
            {grouped.map(([date, list]) => {
              const dayTotal = list.reduce((acc, s) => acc + s.watchedSeconds, 0);
              return (
                <section key={date} className="diary-day-group">
                  <div className="diary-day-head">
                    <strong>{date}</strong>
                    <small>
                      {list.length} 次观看 · 实际观看 {formatWatchDuration(dayTotal)}
                    </small>
                  </div>

                  <div className="diary-entries">
                    {list.map((s) => {
                      const video = videoMap.get(s.videoPath);
                      const rev = reviews.get(s.videoPath);
                      const src = video?.thumbPath ? convertFileSrc(video.thumbPath) : null;
                      const canPlay = !s.videoPath.startsWith("manual://");

                      return (
                        <article key={s.id} className="diary-card">
                          <div
                            className={`diary-thumb ${canPlay ? "clickable" : ""}`}
                            onClick={() => canPlay && onPlayPath(s.videoPath)}
                          >
                            {src ? <img src={src} alt="" loading="lazy" /> : <Icon name="film" size={22} />}
                          </div>

                          <div className="diary-body">
                            <div className="diary-title-row">
                              <h3
                                className={canPlay ? "clickable" : ""}
                                onClick={() => canPlay && onPlayPath(s.videoPath)}
                              >
                                {s.videoTitle}
                              </h3>
                              <div className="diary-badges">
                                {s.isRewatch ? (
                                  <span className="mini-tag accent">重看</span>
                                ) : (
                                  <span className="mini-tag">首看</span>
                                )}
                                {s.completed && <span className="mini-tag">已看完</span>}
                                {s.isManual && <span className="mini-tag">补录</span>}
                                {rev?.recommended === true && (
                                  <span className="mini-tag rec">推荐</span>
                                )}
                                {rev?.recommended === false && (
                                  <span className="mini-tag unrec">不推荐</span>
                                )}
                              </div>
                            </div>

                            <div className="diary-meta-line">
                              <span>
                                {formatClockTime(s.startedAt)} – {formatClockTime(s.endedAt)}
                              </span>
                              <span>·</span>
                              <strong className="watch-actual">
                                实看 {formatWatchDuration(s.watchedSeconds)}
                              </strong>
                              {s.category && (
                                <>
                                  <span>·</span>
                                  <span>{s.category}</span>
                                </>
                              )}
                            </div>

                            {(s.sessionRating !== null || (rev && (rev.rating !== null || rev.shortReview))) && (
                              <div className="diary-review-line">
                                {s.sessionRating !== null && (
                                  <span className="session-rating-chip" title="本次观看独立评分">
                                    <small>本次</small>
                                    <StarRating value={s.sessionRating} readonly size={13} showNumber />
                                  </span>
                                )}
                                {rev?.rating != null && (
                                  <span className="film-rating-chip" title="影片综合评分">
                                    {s.sessionRating !== null && <small>总评</small>}
                                    <StarRating value={rev.rating} readonly size={13} showNumber />
                                  </span>
                                )}
                                {rev?.shortReview && (
                                  <span className="diary-short">「{rev.shortReview}」</span>
                                )}
                              </div>
                            )}

                            {s.note && (
                              <p className="diary-note">
                                {parseTimestampTokens(s.note).map((seg, idx) =>
                                  seg.type === "time" && canPlay ? (
                                    <button
                                      key={idx}
                                      type="button"
                                      className="ts-chip"
                                      title={`跳转到 ${seg.label} 播放`}
                                      onClick={() => onPlayPath(s.videoPath, seg.seconds)}
                                    >
                                      ▶ {seg.label}
                                    </button>
                                  ) : (
                                    <span key={idx}>{seg.type === "time" ? seg.label : seg.value}</span>
                                  ),
                                )}
                              </p>
                            )}
                          </div>

                          <div className="diary-actions">
                            {canPlay && (
                              <button
                                className="small"
                                onClick={() => onPlayPath(s.videoPath)}
                                title="播放此视频"
                              >
                                <Icon name="play" size={13} />
                              </button>
                            )}
                            <button
                              className="small"
                              onClick={() => onOpenReview(s.videoPath, s.videoTitle)}
                            >
                              <Icon name="star" size={13} />
                              {rev ? "修改评价" : "评分评价"}
                            </button>
                            <button
                              className="mini-btn"
                              onClick={() => onEditSession(s)}
                              title="编辑此条观影日记"
                            >
                              <Icon name="edit" size={13} />
                            </button>
                            <button
                              className="mini-btn danger"
                              onClick={() => onDeleteSession(s)}
                              title="删除此条观影日记"
                            >
                              <Icon name="trash" size={13} />
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}
