import { useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import {
  formatWatchDuration,
  localDateKey,
  parseTags,
  resolutionTier,
} from "../format";
import Icon from "../icons";
import type { VideoItem, VideoReview, WatchSession } from "../types";

interface Props {
  sessions: WatchSession[];
  videos: VideoItem[];
  reviews: VideoReview[];
  onToast?: (msg: string) => void;
  onError?: (msg: string) => void;
}

type TrendGranularity = "day" | "week" | "month" | "year";

const WEEK_LABELS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];

function computeStreaks(dates: string[]): { current: number; longest: number } {
  if (dates.length === 0) return { current: 0, longest: 0 };
  const unique = [...new Set(dates)].sort();
  let longest = 1;
  let run = 1;
  for (let i = 1; i < unique.length; i++) {
    const prev = new Date(`${unique[i - 1]}T00:00:00`).getTime();
    const cur = new Date(`${unique[i]}T00:00:00`).getTime();
    if (Math.round((cur - prev) / 86400000) === 1) {
      run += 1;
      if (run > longest) longest = run;
    } else {
      run = 1;
    }
  }
  // Current streak ending today or yesterday
  const set = new Set(unique);
  let current = 0;
  const probe = new Date();
  if (!set.has(localDateKey(probe))) {
    probe.setDate(probe.getDate() - 1);
  }
  while (set.has(localDateKey(probe))) {
    current += 1;
    probe.setDate(probe.getDate() - 1);
  }
  return { current, longest };
}

function timeSlotName(hour: number): string {
  if (hour < 6) return "深夜 (0–5点)";
  if (hour < 12) return "上午 (6–11点)";
  if (hour < 18) return "下午 (12–17点)";
  if (hour < 22) return "晚间 (18–21点)";
  return "夜猫 (22–23点)";
}

export default function StatsView({ sessions, videos, reviews, onToast, onError }: Props) {
  const [subTab, setSubTab] = useState<"overview" | "report">("overview");
  const [granularity, setGranularity] = useState<TrendGranularity>("month");
  const [exportingPng, setExportingPng] = useState(false);
  const currentYear = new Date().getFullYear();

  const availableYears = useMemo(() => {
    const set = new Set<number>([currentYear]);
    for (const s of sessions) {
      const y = Number(s.watchDate.slice(0, 4));
      if (y > 1990) set.add(y);
    }
    return [...set].sort((a, b) => b - a);
  }, [sessions, currentYear]);

  const [reportYear, setReportYear] = useState<number>(currentYear);

  const videoMap = useMemo(() => new Map(videos.map((v) => [v.path, v])), [videos]);
  const reviewMap = useMemo(() => new Map(reviews.map((r) => [r.videoPath, r])), [reviews]);

  const stats = useMemo(() => {
    const now = new Date();
    const thisYear = String(now.getFullYear());
    const thisMonth = `${thisYear}-${String(now.getMonth() + 1).padStart(2, "0")}`;

    const uniqueVideos = new Set<string>();
    let totalSec = 0;
    let monthCount = 0;
    let yearCount = 0;
    let firstCount = 0;
    let rewatchCount = 0;
    let longestSession: WatchSession | null = null;

    const weekdayCounts = [0, 0, 0, 0, 0, 0, 0];
    const hourCounts = Array(24).fill(0) as number[];
    const catCounts = new Map<string, number>();
    const folderCounts = new Map<string, number>();
    const formatCounts = new Map<string, number>();
    const resCounts = new Map<string, number>();
    const videoWatchCounts = new Map<string, { title: string; count: number; sec: number }>();

    for (const s of sessions) {
      uniqueVideos.add(s.videoPath);
      totalSec += s.watchedSeconds;
      if (s.watchDate.startsWith(thisMonth)) monthCount++;
      if (s.watchDate.startsWith(thisYear)) yearCount++;
      if (s.isRewatch) rewatchCount++;
      else firstCount++;
      if (!longestSession || s.watchedSeconds > longestSession.watchedSeconds) {
        longestSession = s;
      }

      const dt = new Date(s.startedAt * 1000);
      weekdayCounts[(dt.getDay() + 6) % 7] += 1;
      hourCounts[dt.getHours()] += 1;

      const topCat = s.category ? s.category.split(" / ")[0] : "未分类";
      catCounts.set(topCat, (catCounts.get(topCat) ?? 0) + 1);
      if (s.category) {
        folderCounts.set(s.category, (folderCounts.get(s.category) ?? 0) + 1);
      }

      const v = videoMap.get(s.videoPath);
      if (v) {
        if (v.ext) formatCounts.set(v.ext, (formatCounts.get(v.ext) ?? 0) + 1);
        const rt = resolutionTier(v.width, v.height);
        const rLabel = rt === "UNKNOWN" ? "未知" : rt === "SD" ? "标清" : rt;
        resCounts.set(rLabel, (resCounts.get(rLabel) ?? 0) + 1);
      }

      const prev = videoWatchCounts.get(s.videoPath) ?? {
        title: s.videoTitle,
        count: 0,
        sec: 0,
      };
      prev.count += 1;
      prev.sec += s.watchedSeconds;
      videoWatchCounts.set(s.videoPath, prev);
    }

    const completedCount = videos.filter((v) => v.completed).length;
    const unfinishedCount = videos.filter((v) => v.position > 2 && !v.completed).length;
    const favoriteCount = videos.filter((v) => v.favorite).length;

    const rated = reviews.filter((r) => r.rating != null);
    const avgRating =
      rated.length > 0
        ? rated.reduce((acc, r) => acc + (r.rating ?? 0), 0) / rated.length
        : null;

    const ratingDist = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5].map((star) => ({
      star,
      count: rated.filter((r) => r.rating === star).length,
    }));

    const tagCounts = new Map<string, number>();
    for (const r of reviews) {
      for (const t of parseTags(r.tags)) {
        tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
      }
    }

    const topCats = [...catCounts.entries()].sort((a, b) => b[1] - a[1]);
    const topFolders = [...folderCounts.entries()].sort((a, b) => b[1] - a[1]);
    const topFormats = [...formatCounts.entries()].sort((a, b) => b[1] - a[1]);
    const topRes = [...resCounts.entries()].sort((a, b) => b[1] - a[1]);
    const topRewatched = [...videoWatchCounts.values()]
      .filter((x) => x.count >= 2)
      .sort((a, b) => b.count - a.count || b.sec - a.sec)
      .slice(0, 6);
    const topTags = [...tagCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14);

    let peakHour = 0;
    for (let h = 1; h < 24; h++) {
      if (hourCounts[h] > hourCounts[peakHour]) peakHour = h;
    }

    const streaks = computeStreaks(sessions.map((s) => s.watchDate));

    return {
      uniqueVideos: uniqueVideos.size,
      totalSessions: sessions.length,
      totalSec,
      avgSec: sessions.length > 0 ? totalSec / sessions.length : 0,
      monthCount,
      yearCount,
      firstCount,
      rewatchCount,
      completedCount,
      unfinishedCount,
      favoriteCount,
      avgRating,
      ratingDist,
      weekdayCounts,
      hourCounts,
      peakHour,
      peakSlot: sessions.length > 0 ? timeSlotName(peakHour) : "—",
      streaks,
      longestSession,
      topCats,
      topFolders,
      topFormats,
      topRes,
      topRewatched,
      topTags,
    };
  }, [sessions, videos, reviews, videoMap]);

  // Time trend series (daily 14d / weekly 12w / monthly 12m / yearly)
  const trendSeries = useMemo(() => {
    const items: { label: string; count: number; minutes: number }[] = [];
    const now = new Date();

    if (granularity === "day") {
      for (let i = 13; i >= 0; i--) {
        const d = new Date(now);
        d.setDate(d.getDate() - i);
        const key = localDateKey(d);
        const list = sessions.filter((s) => s.watchDate === key);
        items.push({
          label: `${d.getMonth() + 1}/${d.getDate()}`,
          count: list.length,
          minutes: Math.round(list.reduce((a, b) => a + b.watchedSeconds, 0) / 60),
        });
      }
    } else if (granularity === "week") {
      for (let w = 11; w >= 0; w--) {
        const end = new Date(now);
        end.setDate(end.getDate() - w * 7);
        const start = new Date(end);
        start.setDate(start.getDate() - 6);
        const kStart = localDateKey(start);
        const kEnd = localDateKey(end);
        const list = sessions.filter((s) => s.watchDate >= kStart && s.watchDate <= kEnd);
        items.push({
          label: `${start.getMonth() + 1}/${start.getDate()}`,
          count: list.length,
          minutes: Math.round(list.reduce((a, b) => a + b.watchedSeconds, 0) / 60),
        });
      }
    } else if (granularity === "month") {
      for (let i = 11; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        const list = sessions.filter((s) => s.watchDate.startsWith(key));
        items.push({
          label: `${d.getMonth() + 1}月`,
          count: list.length,
          minutes: Math.round(list.reduce((a, b) => a + b.watchedSeconds, 0) / 60),
        });
      }
    } else {
      const years = [...availableYears].reverse();
      for (const y of years) {
        const key = String(y);
        const list = sessions.filter((s) => s.watchDate.startsWith(key));
        items.push({
          label: `${y}`,
          count: list.length,
          minutes: Math.round(list.reduce((a, b) => a + b.watchedSeconds, 0) / 60),
        });
      }
    }
    return items;
  }, [sessions, granularity, availableYears]);

  // Annual Watch Report data
  const report = useMemo(() => {
    const prefix = String(reportYear);
    const list = sessions.filter((s) => s.watchDate.startsWith(prefix));
    const totalSec = list.reduce((a, b) => a + b.watchedSeconds, 0);
    const rewatchCount = list.filter((s) => s.isRewatch).length;
    const months = Array.from({ length: 12 }, (_, idx) => {
      const mk = `${prefix}-${String(idx + 1).padStart(2, "0")}`;
      const mList = list.filter((s) => s.watchDate.startsWith(mk));
      return {
        month: idx + 1,
        count: mList.length,
        minutes: Math.round(mList.reduce((a, b) => a + b.watchedSeconds, 0) / 60),
      };
    });
    const peakMonth = months.reduce((best, cur) => (cur.count > best.count ? cur : best), months[0]);

    const catMap = new Map<string, number>();
    const titleMap = new Map<string, { title: string; count: number }>();
    const hourMap = Array(24).fill(0) as number[];
    const uniquePaths = new Set<string>();

    for (const s of list) {
      uniquePaths.add(s.videoPath);
      const cat = s.category ? s.category.split(" / ")[0] : "未分类";
      catMap.set(cat, (catMap.get(cat) ?? 0) + 1);
      const t = titleMap.get(s.videoPath) ?? { title: s.videoTitle, count: 0 };
      t.count += 1;
      titleMap.set(s.videoPath, t);
      hourMap[new Date(s.startedAt * 1000).getHours()] += 1;
    }

    const favCat = [...catMap.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "—";
    const mostRewatched = [...titleMap.values()].sort((a, b) => b.count - a.count)[0] ?? null;

    let ratedSum = 0;
    let ratedN = 0;
    let topRated: { title: string; rating: number } | null = null;
    for (const p of uniquePaths) {
      const r = reviewMap.get(p);
      if (r?.rating != null) {
        ratedSum += r.rating;
        ratedN += 1;
        const title = titleMap.get(p)?.title ?? p;
        if (!topRated || r.rating > topRated.rating) {
          topRated = { title, rating: r.rating };
        }
      }
    }

    let peakHour = 0;
    for (let h = 1; h < 24; h++) if (hourMap[h] > hourMap[peakHour]) peakHour = h;
    const streaks = computeStreaks(list.map((s) => s.watchDate));

    return {
      count: list.length,
      uniqueCount: uniquePaths.size,
      totalSec,
      avgRating: ratedN > 0 ? ratedSum / ratedN : null,
      rewatchCount,
      months,
      peakMonth: peakMonth.count > 0 ? `${peakMonth.month}月（${peakMonth.count} 次）` : "—",
      favCat,
      topRated,
      mostRewatched: mostRewatched && mostRewatched.count >= 2 ? mostRewatched : mostRewatched,
      peakSlot: list.length > 0 ? timeSlotName(peakHour) : "—",
      longestStreak: streaks.longest,
    };
  }, [sessions, reportYear, reviewMap]);

  const maxTrendMin = Math.max(1, ...trendSeries.map((i) => i.minutes));
  const maxWeek = Math.max(1, ...stats.weekdayCounts);
  const maxHour = Math.max(1, ...stats.hourCounts);
  const maxRatingBucket = Math.max(1, ...stats.ratingDist.map((r) => r.count));
  const maxReportMonth = Math.max(1, ...report.months.map((m) => m.count));

  const exportAnnualReportPng = async () => {
    setExportingPng(true);
    try {
      const target = await save({
        title: `导出 ${reportYear} 年度观影报告长图`,
        defaultPath: `weakPlayer-${reportYear}-watch-report.png`,
        filters: [{ name: "PNG 图片", extensions: ["png"] }],
      });
      if (!target) return;

      const W = 960;
      const H = 1280;
      const dpr = 2;
      const canvas = document.createElement("canvas");
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("无法创建画布");
      ctx.scale(dpr, dpr);

      const roundRect = (x: number, y: number, w: number, h: number, r: number) => {
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, r);
      };

      // Clean refined soft lavender-tinted background (no loud two-color gradient!)
      ctx.fillStyle = "#f7f5fc";
      ctx.fillRect(0, 0, W, H);

      // Top accent strip (solid refined lavender)
      ctx.fillStyle = "#876de0";
      ctx.fillRect(0, 0, W, 8);

      // Header card
      roundRect(48, 44, W - 96, 176, 22);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.strokeStyle = "#e6dff5";
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = "#876de0";
      ctx.font = "700 14px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillText(`YOUR ${reportYear} WATCH REPORT`, 84, 92);

      ctx.fillStyle = "#1e1a2e";
      ctx.font = "800 38px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillText(`${reportYear} 年度观影总结`, 84, 144);

      ctx.fillStyle = "#6e6586";
      ctx.font = "500 17px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillText(
        `共记录 ${report.uniqueCount} 部不同作品 · 真实沉浸观影 ${formatWatchDuration(report.totalSec)}`,
        84,
        184,
      );

      // 4 Hero KPI cards
      const heroItems = [
        { val: String(report.count), label: "观看次数", color: "#876de0" },
        { val: `${Math.round(report.totalSec / 3600)}h`, label: "累计观影时长", color: "#d977a4" },
        { val: report.avgRating !== null ? report.avgRating.toFixed(1) : "—", label: "平均评分", color: "#876de0" },
        { val: String(report.rewatchCount), label: "重看次数", color: "#d977a4" },
      ];
      const cardW = (W - 96 - 48) / 4;
      heroItems.forEach((item, i) => {
        const x = 48 + i * (cardW + 16);
        const y = 248;
        roundRect(x, y, cardW, 134, 18);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.strokeStyle = "#e6dff5";
        ctx.stroke();

        ctx.fillStyle = item.color;
        ctx.font = "800 42px -apple-system, BlinkMacSystemFont, sans-serif";
        ctx.fillText(item.val, x + 24, y + 72);

        ctx.fillStyle = "#6e6586";
        ctx.font = "600 15px -apple-system, BlinkMacSystemFont, sans-serif";
        ctx.fillText(item.label, x + 24, y + 106);
      });

      // Monthly bar chart card
      const chartY = 410;
      const chartH = 320;
      roundRect(48, chartY, W - 96, chartH, 22);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.strokeStyle = "#e6dff5";
      ctx.stroke();

      ctx.fillStyle = "#1e1a2e";
      ctx.font = "700 20px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillText(`月度观看趋势（${reportYear}）`, 80, chartY + 46);

      const barAreaX = 80;
      const barAreaW = W - 160;
      const barBaseY = chartY + chartH - 54;
      const barMaxH = 178;
      const colW = barAreaW / 12;

      report.months.forEach((m, idx) => {
        const cx = barAreaX + idx * colW + colW / 2;
        const bw = 28;
        const h = m.count > 0 ? Math.max(12, (m.count / maxReportMonth) * barMaxH) : 4;

        // Track
        roundRect(cx - bw / 2, barBaseY - barMaxH, bw, barMaxH, 8);
        ctx.fillStyle = "#f2eefb";
        ctx.fill();

        // Fill
        roundRect(cx - bw / 2, barBaseY - h, bw, h, 8);
        ctx.fillStyle = m.count > 0 ? (idx % 2 === 0 ? "#876de0" : "#d977a4") : "#e6dff5";
        ctx.fill();

        if (m.count > 0) {
          ctx.fillStyle = "#4b4263";
          ctx.font = "600 13px -apple-system, BlinkMacSystemFont, sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(String(m.count), cx, barBaseY - h - 8);
        }

        ctx.fillStyle = "#7a7094";
        ctx.font = "500 13px -apple-system, BlinkMacSystemFont, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(`${m.month}月`, cx, barBaseY + 26);
      });
      ctx.textAlign = "left";

      // Highlights card
      const hiY = 758;
      const hiH = 420;
      roundRect(48, hiY, W - 96, hiH, 22);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.strokeStyle = "#e6dff5";
      ctx.stroke();

      ctx.fillStyle = "#1e1a2e";
      ctx.font = "700 20px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillText("年度高光瞬间", 80, hiY + 46);

      const rows: [string, string][] = [
        ["最喜欢的分类", report.favCat],
        ["观看最频繁的月份", report.peakMonth],
        [
          "最高评分作品",
          report.topRated ? `${report.topRated.title}（${report.topRated.rating.toFixed(1)} ★）` : "—",
        ],
        [
          "最常重看的作品",
          report.mostRewatched ? `${report.mostRewatched.title}（${report.mostRewatched.count} 次）` : "—",
        ],
        ["年度最长连续观影", `${report.longestStreak} 天`],
        ["最常观影时段", report.peakSlot],
      ];

      rows.forEach(([k, v], idx) => {
        const ry = hiY + 86 + idx * 54;
        if (idx > 0) {
          ctx.strokeStyle = "#f0ebf9";
          ctx.beginPath();
          ctx.moveTo(80, ry - 20);
          ctx.lineTo(W - 80, ry - 20);
          ctx.stroke();
        }
        ctx.fillStyle = "#6e6586";
        ctx.font = "500 16px -apple-system, BlinkMacSystemFont, sans-serif";
        ctx.fillText(k, 80, ry + 12);

        ctx.fillStyle = "#1e1a2e";
        ctx.font = "700 16px -apple-system, BlinkMacSystemFont, sans-serif";
        ctx.textAlign = "right";
        const clipped = v.length > 34 ? `${v.slice(0, 33)}…` : v;
        ctx.fillText(clipped, W - 80, ry + 12);
        ctx.textAlign = "left";
      });

      // Footer
      ctx.fillStyle = "#958bb0";
      ctx.font = "500 13px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillText(`Generated by weakPlayer · ${localDateKey()}`, 48, H - 36);

      const dataUrl = canvas.toDataURL("image/png");
      await invoke("save_base64_file", { targetPath: target, base64Data: dataUrl });
      onToast?.(`年度观影报告已导出为 PNG 图片`);
    } catch (e) {
      onError?.(String(e));
    } finally {
      setExportingPng(false);
    }
  };

  return (
    <main className="library-main">
      <header className="library-header">
        <div className="header-left">
          <span className="crumb-current">观影统计与分析</span>
          <div className="settings-tabs">
            <button
              className={`tab-btn ${subTab === "overview" ? "active" : ""}`}
              onClick={() => setSubTab("overview")}
            >
              综合数据
            </button>
            <button
              className={`tab-btn ${subTab === "report" ? "active" : ""}`}
              onClick={() => setSubTab("report")}
            >
              年度观影报告
            </button>
          </div>
        </div>

        {subTab === "report" && (
          <div className="header-tools">
            <select
              value={reportYear}
              onChange={(e) => setReportYear(Number(e.target.value))}
            >
              {availableYears.map((y) => (
                <option key={y} value={y}>
                  {y} 年度报告
                </option>
              ))}
            </select>
            <button
              className="primary small"
              disabled={exportingPng}
              onClick={() => void exportAnnualReportPng()}
            >
              <Icon name="download" size={14} />
              {exportingPng ? "生成中…" : "导出长图 (PNG)"}
            </button>
          </div>
        )}
      </header>

      <div className="library-content stats-content">
        {subTab === "overview" ? (
          <>
            {/* 1. 基础统计 */}
            <section className="kpi-grid">
              <div className="kpi-card">
                <small>累计观看视频</small>
                <strong>{stats.uniqueVideos}</strong>
                <span>共 {stats.totalSessions} 次观看</span>
              </div>
              <div className="kpi-card">
                <small>累计实际观看时长</small>
                <strong>{formatWatchDuration(stats.totalSec)}</strong>
                <span>平均单次 {formatWatchDuration(stats.avgSec)}</span>
              </div>
              <div className="kpi-card">
                <small>本月 / 本年观看</small>
                <strong>
                  {stats.monthCount} / {stats.yearCount}
                </strong>
                <span>首看 {stats.firstCount} · 重看 {stats.rewatchCount}</span>
              </div>
              <div className="kpi-card">
                <small>平均评分</small>
                <strong>{stats.avgRating !== null ? `${stats.avgRating.toFixed(1)} ★` : "—"}</strong>
                <span>已看 {stats.completedCount} · 未看完 {stats.unfinishedCount}</span>
              </div>
              <div className="kpi-card">
                <small>连续观影天数</small>
                <strong>
                  {stats.streaks.current} 天
                </strong>
                <span>历史最长 {stats.streaks.longest} 天 · 收藏 {stats.favoriteCount}</span>
              </div>
              <div className="kpi-card">
                <small>单次最长观影</small>
                <strong>
                  {stats.longestSession ? formatWatchDuration(stats.longestSession.watchedSeconds) : "—"}
                </strong>
                <span title={stats.longestSession?.videoTitle}>
                  {stats.longestSession?.videoTitle ?? "暂无记录"}
                </span>
              </div>
            </section>

            {/* 2. 时间维度趋势 */}
            <section className="stats-card">
              <div className="stats-card-head">
                <div>
                  <h3>观影时长与频率趋势</h3>
                  <small>最常观看时段：{stats.peakSlot}</small>
                </div>
                <div className="settings-tabs">
                  {(
                    [
                      ["day", "每日"],
                      ["week", "每周"],
                      ["month", "每月"],
                      ["year", "每年"],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      className={`tab-btn ${granularity === k ? "active" : ""}`}
                      onClick={() => setGranularity(k)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="bar-chart">
                {trendSeries.map((pt) => (
                  <div
                    key={pt.label}
                    className="bar-col"
                    title={`${pt.label}：${pt.count} 次 · ${pt.minutes} 分钟`}
                  >
                    <small className="bar-val">{pt.minutes > 0 ? `${pt.minutes}m` : ""}</small>
                    <div className="bar-track">
                      <div
                        className="bar-fill"
                        style={{ height: `${Math.max(pt.minutes > 0 ? 6 : 0, (pt.minutes / maxTrendMin) * 100)}%` }}
                      />
                    </div>
                    <span className="bar-label">{pt.label}</span>
                  </div>
                ))}
              </div>
            </section>

            <div className="stats-2col">
              {/* 每周频率 */}
              <section className="stats-card">
                <h3>每周观影频率</h3>
                <div className="bar-chart compact">
                  {stats.weekdayCounts.map((c, idx) => (
                    <div key={idx} className="bar-col" title={`${WEEK_LABELS[idx]}：${c} 次`}>
                      <small className="bar-val">{c > 0 ? c : ""}</small>
                      <div className="bar-track">
                        <div
                          className="bar-fill pink"
                          style={{ height: `${Math.max(c > 0 ? 8 : 0, (c / maxWeek) * 100)}%` }}
                        />
                      </div>
                      <span className="bar-label">{WEEK_LABELS[idx]}</span>
                    </div>
                  ))}
                </div>
              </section>

              {/* 24小时时段分布 */}
              <section className="stats-card">
                <h3>24 小时观影时段分布</h3>
                <div className="hour-chart">
                  {stats.hourCounts.map((c, h) => (
                    <div key={h} className="hour-col" title={`${h}:00 – ${h + 1}:00：${c} 次`}>
                      <div className="bar-track">
                        <div
                          className="bar-fill"
                          style={{ height: `${Math.max(c > 0 ? 8 : 0, (c / maxHour) * 100)}%` }}
                        />
                      </div>
                      <span className="hour-label">{h % 3 === 0 ? `${h}h` : ""}</span>
                    </div>
                  ))}
                </div>
              </section>
            </div>

            {/* 3. 内容维度统计 */}
            <div className="stats-2col">
              <section className="stats-card">
                <h3>
                  分类与文件夹分布
                  {stats.topCats[0] && <small> · 最爱：{stats.topCats[0][0]}</small>}
                </h3>
                {stats.topFolders.length === 0 ? (
                  <p className="muted-tip">观看视频后将在此展示分类与文件夹分布。</p>
                ) : (
                  <div className="h-bars">
                    {stats.topFolders.slice(0, 7).map(([name, cnt]) => (
                      <div key={name} className="h-bar-row">
                        <span className="h-bar-name" title={name}>{name}</span>
                        <div className="h-bar-track">
                          <div
                            className="h-bar-fill"
                            style={{ width: `${(cnt / stats.topFolders[0][1]) * 100}%` }}
                          />
                        </div>
                        <small>{cnt} 次</small>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="stats-card">
                <h3>评分分布（半星制）</h3>
                <div className="bar-chart compact">
                  {stats.ratingDist.map((b) => (
                    <div key={b.star} className="bar-col" title={`${b.star} 星：${b.count} 部`}>
                      <small className="bar-val">{b.count > 0 ? b.count : ""}</small>
                      <div className="bar-track">
                        <div
                          className="bar-fill pink"
                          style={{ height: `${Math.max(b.count > 0 ? 8 : 0, (b.count / maxRatingBucket) * 100)}%` }}
                        />
                      </div>
                      <span className="bar-label">{b.star}</span>
                    </div>
                  ))}
                </div>
              </section>
            </div>

            <div className="stats-3col">
              <section className="stats-card">
                <h3>视频格式与分辨率</h3>
                <div className="pill-stat-group">
                  {stats.topFormats.map(([ext, cnt]) => (
                    <span key={ext} className="stat-chip">
                      {ext} <b>{cnt}</b>
                    </span>
                  ))}
                  {stats.topRes.map(([res, cnt]) => (
                    <span key={res} className="stat-chip pink">
                      {res} <b>{cnt}</b>
                    </span>
                  ))}
                  {stats.topFormats.length === 0 && <p className="muted-tip">暂无数据</p>}
                </div>
              </section>

              <section className="stats-card">
                <h3>最常重看的作品</h3>
                {stats.topRewatched.length === 0 ? (
                  <p className="muted-tip">多次观看同一视频后会出现在这里。</p>
                ) : (
                  <ul className="rank-list">
                    {stats.topRewatched.map((item, idx) => (
                      <li key={item.title}>
                        <span className="rank-idx">{idx + 1}</span>
                        <span className="rank-name" title={item.title}>{item.title}</span>
                        <small>{item.count} 次</small>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="stats-card">
                <h3>标签使用频率</h3>
                {stats.topTags.length === 0 ? (
                  <p className="muted-tip">在评分评价中添加标签后会统计频率。</p>
                ) : (
                  <div className="pill-stat-group">
                    {stats.topTags.map(([tag, cnt]) => (
                      <span key={tag} className="stat-chip">
                        #{tag} <b>{cnt}</b>
                      </span>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </>
        ) : (
          /* 4. 年度观影报告 */
          <section className="annual-report">
            <div className="report-banner">
              <span className="report-kicker">YOUR {reportYear} WATCH REPORT</span>
              <h1>{reportYear} 年度观影总结</h1>
              <p>共记录 {report.uniqueCount} 部不同作品，真实沉浸观影 {formatWatchDuration(report.totalSec)}</p>
            </div>

            <div className="report-hero-grid">
              <div className="report-hero-item">
                <strong>{report.count}</strong>
                <span>观看次数</span>
              </div>
              <div className="report-hero-item">
                <strong>{Math.round(report.totalSec / 3600)}h</strong>
                <span>累计观看时长</span>
              </div>
              <div className="report-hero-item">
                <strong>{report.avgRating !== null ? report.avgRating.toFixed(1) : "—"}</strong>
                <span>平均评分</span>
              </div>
              <div className="report-hero-item">
                <strong>{report.rewatchCount}</strong>
                <span>重看次数</span>
              </div>
            </div>

            <div className="stats-card">
              <h3>月度观看趋势（{reportYear}）</h3>
              <div className="bar-chart">
                {report.months.map((m) => (
                  <div
                    key={m.month}
                    className="bar-col"
                    title={`${m.month}月：${m.count} 次 · ${m.minutes} 分钟`}
                  >
                    <small className="bar-val">{m.count > 0 ? `${m.count}次` : ""}</small>
                    <div className="bar-track">
                      <div
                        className="bar-fill"
                        style={{ height: `${Math.max(m.count > 0 ? 8 : 0, (m.count / maxReportMonth) * 100)}%` }}
                      />
                    </div>
                    <span className="bar-label">{m.month}月</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="report-highlights">
              <div className="highlight-row">
                <Icon name="folder" size={16} />
                <span>最喜欢的分类</span>
                <strong>{report.favCat}</strong>
              </div>
              <div className="highlight-row">
                <Icon name="calendar" size={16} />
                <span>观看最频繁的月份</span>
                <strong>{report.peakMonth}</strong>
              </div>
              <div className="highlight-row">
                <Icon name="star" size={16} />
                <span>最高评分作品</span>
                <strong>
                  {report.topRated ? `${report.topRated.title}（${report.topRated.rating.toFixed(1)} ★）` : "—"}
                </strong>
              </div>
              <div className="highlight-row">
                <Icon name="loop" size={16} />
                <span>最常重看的作品</span>
                <strong>
                  {report.mostRewatched ? `${report.mostRewatched.title}（${report.mostRewatched.count} 次）` : "—"}
                </strong>
              </div>
              <div className="highlight-row">
                <Icon name="flame" size={16} />
                <span>年度最长连续观影</span>
                <strong>{report.longestStreak} 天</strong>
              </div>
              <div className="highlight-row">
                <Icon name="clock" size={16} />
                <span>最常观影时段</span>
                <strong>{report.peakSlot}</strong>
              </div>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
