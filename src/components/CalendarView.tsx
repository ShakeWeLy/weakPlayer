import { useMemo, useState } from "react";
import { formatClockTime, formatWatchDuration, localDateKey, parseTimestampTokens } from "../format";
import Icon from "../icons";
import type { VideoReview, WatchSession } from "../types";
import StarRating from "./StarRating";

interface Props {
  sessions: WatchSession[];
  reviews: Map<string, VideoReview>;
  onPlayPath: (path: string, startPos?: number) => void;
  onOpenReview: (videoPath: string, videoTitle: string) => void;
  onOpenBackfill: (defaultDate?: string) => void;
  onEditSession: (session: WatchSession) => void;
  onDeleteSession: (session: WatchSession) => void;
}

const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];

function buildHeatmapDays(year: number): { date: string; month: number }[] {
  const start = new Date(year, 0, 1);
  // Pad to Monday
  const offset = (start.getDay() + 6) % 7;
  const cursor = new Date(year, 0, 1 - offset);
  const end = new Date(year, 11, 31);
  const days: { date: string; month: number }[] = [];
  while (cursor <= end || days.length % 7 !== 0) {
    const inYear = cursor.getFullYear() === year;
    days.push({
      date: inYear ? localDateKey(cursor) : "",
      month: cursor.getMonth(),
    });
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}

export default function CalendarView({
  sessions,
  reviews,
  onPlayPath,
  onOpenReview,
  onOpenBackfill,
  onEditSession,
  onDeleteSession,
}: Props) {
  const today = localDateKey();
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() }; // 0-indexed month
  });
  const [selectedDate, setSelectedDate] = useState(today);

  const byDate = useMemo(() => {
    const map = new Map<string, WatchSession[]>();
    for (const s of sessions) {
      const arr = map.get(s.watchDate) ?? [];
      arr.push(s);
      map.set(s.watchDate, arr);
    }
    return map;
  }, [sessions]);

  const monthKey = `${cursor.year}-${String(cursor.month + 1).padStart(2, "0")}`;

  const monthStats = useMemo(() => {
    let count = 0;
    let seconds = 0;
    const days = new Set<string>();
    for (const s of sessions) {
      if (s.watchDate.startsWith(monthKey)) {
        count += 1;
        seconds += s.watchedSeconds;
        days.add(s.watchDate);
      }
    }
    return { count, seconds, days: days.size };
  }, [sessions, monthKey]);

  const calendarCells = useMemo(() => {
    const firstDay = new Date(cursor.year, cursor.month, 1);
    const startOffset = (firstDay.getDay() + 6) % 7;
    const daysInMonth = new Date(cursor.year, cursor.month + 1, 0).getDate();
    const cells: ({ day: number; date: string } | null)[] = [];
    for (let i = 0; i < startOffset; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      const date = `${cursor.year}-${String(cursor.month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      cells.push({ day: d, date });
    }
    return cells;
  }, [cursor]);

  const heatmap = useMemo(() => buildHeatmapDays(cursor.year), [cursor.year]);

  const stepMonth = (delta: number) => {
    const d = new Date(cursor.year, cursor.month + delta, 1);
    setCursor({ year: d.getFullYear(), month: d.getMonth() });
  };

  const selectDate = (date: string) => {
    setSelectedDate(date);
    const [y, m] = date.split("-").map(Number);
    if (y && m) setCursor({ year: y, month: m - 1 });
  };

  const daySessions = byDate.get(selectedDate) ?? [];

  const heatLevel = (date: string): number => {
    const list = byDate.get(date);
    if (!list || list.length === 0) return 0;
    const sec = list.reduce((a, b) => a + b.watchedSeconds, 0);
    if (sec >= 7200 || list.length >= 4) return 4;
    if (sec >= 3600 || list.length >= 3) return 3;
    if (sec >= 1200 || list.length >= 2) return 2;
    return 1;
  };

  return (
    <main className="library-main">
      <header className="library-header">
        <div className="header-left">
          <span className="crumb-current">观影日历</span>
          <span className="count-pill">
            {cursor.year}年{cursor.month + 1}月：{monthStats.count} 次 · {formatWatchDuration(monthStats.seconds)} · {monthStats.days} 天
          </span>
        </div>

        <div className="header-tools">
          <button className="small" onClick={() => stepMonth(-1)}>
            ← 上月
          </button>
          <button
            className="small"
            onClick={() => {
              const d = new Date();
              setCursor({ year: d.getFullYear(), month: d.getMonth() });
              setSelectedDate(today);
            }}
          >
            今天
          </button>
          <button className="small" onClick={() => stepMonth(1)}>
            下月 →
          </button>
          <button className="primary" onClick={() => onOpenBackfill(selectedDate)}>
            <Icon name="plus" size={14} />
            补录记录
          </button>
        </div>
      </header>

      <div className="library-content calendar-content">
        {/* Annual Heatmap */}
        <section className="heatmap-card">
          <div className="heatmap-head">
            <strong>{cursor.year} 年度观影热力图</strong>
            <div className="heatmap-legend">
              <span>少</span>
              {[0, 1, 2, 3, 4].map((lvl) => (
                <i key={lvl} className={`heat-dot l${lvl}`} />
              ))}
              <span>多</span>
            </div>
          </div>
          <div className="heatmap-grid">
            {heatmap.map((cell, idx) => {
              if (!cell.date) return <span key={idx} className="heat-cell empty" />;
              const list = byDate.get(cell.date) ?? [];
              const sec = list.reduce((a, b) => a + b.watchedSeconds, 0);
              const lvl = heatLevel(cell.date);
              return (
                <button
                  key={cell.date}
                  type="button"
                  className={`heat-cell l${lvl} ${selectedDate === cell.date ? "selected" : ""}`}
                  title={
                    list.length
                      ? `${cell.date}：${list.length} 次观看（实看 ${formatWatchDuration(sec)}）`
                      : `${cell.date}：无记录`
                  }
                  onClick={() => selectDate(cell.date)}
                />
              );
            })}
          </div>
        </section>

        {/* Month Grid + Selected Day Panel */}
        <div className="calendar-split">
          <section className="month-grid-card">
            <div className="month-title-bar">
              <strong>
                {cursor.year} 年 {cursor.month + 1} 月
              </strong>
            </div>
            <div className="weekday-row">
              {WEEKDAYS.map((w) => (
                <span key={w}>周{w}</span>
              ))}
            </div>
            <div className="month-cells">
              {calendarCells.map((cell, i) => {
                if (!cell) return <div key={`empty-${i}`} className="day-cell blank" />;
                const list = byDate.get(cell.date) ?? [];
                const sec = list.reduce((a, b) => a + b.watchedSeconds, 0);
                const isToday = cell.date === today;
                const isSel = cell.date === selectedDate;
                return (
                  <button
                    key={cell.date}
                    type="button"
                    className={`day-cell ${isSel ? "selected" : ""} ${isToday ? "today" : ""} ${list.length ? "has-data" : ""}`}
                    onClick={() => setSelectedDate(cell.date)}
                  >
                    <span className="day-num">{cell.day}</span>
                    {list.length > 0 && (
                      <div className="day-meta">
                        <span className="day-count">{list.length}次</span>
                        <small>{formatWatchDuration(sec)}</small>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          <section className="day-detail-card">
            <div className="day-detail-head">
              <div>
                <strong>{selectedDate}</strong>
                <small>
                  {daySessions.length > 0
                    ? `共 ${daySessions.length} 次观看 · 实看 ${formatWatchDuration(daySessions.reduce((a, b) => a + b.watchedSeconds, 0))}`
                    : "当天暂无观影记录"}
                </small>
              </div>
              <button className="small" onClick={() => onOpenBackfill(selectedDate)}>
                + 在此日补录
              </button>
            </div>

            {daySessions.length === 0 ? (
              <div className="day-empty">点击有标记的日期查看当天全部观看记录，或点击右上角补录历史记录。</div>
            ) : (
              <div className="day-session-list">
                {daySessions.map((s) => {
                  const rev = reviews.get(s.videoPath);
                  const canPlay = !s.videoPath.startsWith("manual://");
                  return (
                    <div key={s.id} className="day-session-item">
                      <div className="day-session-top">
                        <strong
                          className={canPlay ? "clickable" : ""}
                          onClick={() => canPlay && onPlayPath(s.videoPath)}
                        >
                          {s.videoTitle}
                        </strong>
                        <span className="mini-tag">{s.isRewatch ? "重看" : "首看"}</span>
                      </div>
                      <div className="diary-meta-line">
                        <span>
                          {formatClockTime(s.startedAt)} – {formatClockTime(s.endedAt)}
                        </span>
                        <span>·</span>
                        <strong className="watch-actual">实看 {formatWatchDuration(s.watchedSeconds)}</strong>
                      </div>
                      {(s.sessionRating != null || rev?.rating != null) && (
                        <div className="diary-review-line">
                          {s.sessionRating != null && (
                            <span className="session-rating-chip">
                              <small>本次</small>
                              <StarRating value={s.sessionRating} readonly size={13} showNumber />
                            </span>
                          )}
                          {rev?.rating != null && (
                            <span className="film-rating-chip">
                              {s.sessionRating != null && <small>总评</small>}
                              <StarRating value={rev.rating} readonly size={13} showNumber />
                            </span>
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
                      <div className="row-ops">
                        {canPlay && (
                          <button className="mini-btn" onClick={() => onPlayPath(s.videoPath)}>
                            播放
                          </button>
                        )}
                        <button
                          className="mini-btn"
                          onClick={() => onOpenReview(s.videoPath, s.videoTitle)}
                        >
                          评价
                        </button>
                        <button className="mini-btn" onClick={() => onEditSession(s)}>
                          编辑
                        </button>
                        <button className="mini-btn danger" onClick={() => onDeleteSession(s)}>
                          删除
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
