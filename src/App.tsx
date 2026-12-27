import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ask, open } from "@tauri-apps/plugin-dialog";
import ActorsView, { recordCinemaHistory } from "./components/ActorsView";
import CalendarView from "./components/CalendarView";
import ContextMenu, { type MenuEntry } from "./components/ContextMenu";
import DiaryView from "./components/DiaryView";
import HomeView from "./components/HomeView";
import LibraryView from "./components/LibraryView";
import MissingMovieModal from "./components/MissingMovieModal";
import MonitorWallView from "./components/MonitorWallView";
import MoveToFolderModal, { type VirtualFolderModalRequest } from "./components/MoveToFolderModal";
import PlayerOverlay from "./components/PlayerOverlay";
import ReviewModal from "./components/ReviewModal";
import ScreenshotsView from "./components/ScreenshotsView";
import SessionModal from "./components/SessionModal";
import SettingsModal from "./components/SettingsModal";
import Sidebar from "./components/Sidebar";
import StatsView from "./components/StatsView";
import VideoDetailModal from "./components/VideoDetailModal";
import {
  displayTitle,
  effectiveRelDir,
  effectiveRootId,
  isPreviewVideo,
  isVirtualMoved,
  isVirtualRoot,
  localDateKey,
  parseTags,
  resolutionTier,
  sortVideos,
} from "./format";
import { usePointerDrag } from "./hooks/usePointerDrag";
import Icon from "./icons";
import {
  WATCH_LATER_PLAYLIST,
  type AppConfig,
  type EnvironmentInfo,
  type LibrarySnapshot,
  type MediaRoot,
  type NavTarget,
  type PlayMode,
  type PlayerStatus,
  type Playlist,
  type ScanProgress,
  type ScrapeBatchMode,
  type ScrapeProgress,
  type ScreenshotItem,
  type SeriesCatalogItem,
  type SortState,
  type VideoBookmark,
  type VideoItem,
  type VideoMetadata,
  type VideoReview,
  type VirtualFolder,
  type WatchSession,
} from "./types";

const VIDEO_EXTS = [
  "mp4", "mkv", "ts", "m2ts", "mts", "avi", "mov", "flv", "webm", "wmv",
  "mpg", "mpeg", "vob", "m4v", "rmvb", "3gp", "ogv",
];
const SUB_EXTS = ["srt", "ass", "ssa", "vtt", "sub", "sup", "idx", "lrc"];
const PLAY_MODES: PlayMode[] = ["order", "loop-list", "loop-one", "shuffle"];

const DEFAULT_CONFIG: AppConfig = {
  volume: 100,
  defaultSpeed: 1,
  hwdec: true,
  seekStep: 10,
  playMode: "order",
  endAction: "next",
  autoNext: true,
  autoResume: true,
  autoLoadSubs: true,
  defaultSubLang: "zh,chi,zho,chs,cht,sc,tc,en,eng",
  defaultAudioLang: "zh,chi,zho,jpn,ja,en,eng",
  defaultAspect: "-1",
  subFont: "",
  subScale: 1,
  subColor: "#FFFFFF",
  subBorderSize: 2.2,
  subBackAlpha: 0,
  subPos: 100,
  subCodepage: "auto",
  subAssOverride: false,
  includeSubfolders: true,
  viewMode: "grid",
  theme: "system",
  excludedFolders: ["@eaDir", ".Trash", "node_modules"],
  libmpvPath: null,
  ffmpegPath: null,
  screenshotDir: null,
  scraperPythonPath: null,
  scraperProjectDir: null,
  scraperProxy: null,
  scraperSites: [],
  scraperJavdbCookie: null,
  scraperApplyTitle: true,
  scraperApplyCover: true,
  hoverPreview: true,
};

const IDLE_STATUS: PlayerStatus = {
  path: null,
  timePos: 0,
  duration: 0,
  paused: true,
  buffering: false,
  eofReached: false,
  volume: 100,
  muted: false,
  speed: 1,
  sid: "auto",
  secondarySid: "no",
  aid: "auto",
  subDelay: 0,
  subScale: 1,
  subPos: 100,
  subFont: "",
  subColor: "#FFFFFF",
  subBorderSize: 2.2,
  subBackAlpha: 0,
  subCodepage: "auto",
  subAssOverride: false,
  audioDelay: 0,
  abLoopA: null,
  abLoopB: null,
  aspect: "-1",
  fillMode: "fit",
  rotate: 0,
  hflip: false,
  vflip: false,
  brightness: 0,
  contrast: 0,
  saturation: 0,
  gamma: 0,
  hwdec: "auto",
  tracks: [],
  chapters: [],
  info: { videoCodec: "", audioCodec: "", width: 0, height: 0, fps: 0, hwdecCurrent: "" },
};

interface ActivePlayback {
  path: string;
  title: string;
  category: string;
  queue: VideoItem[];
}

export default function App() {
  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG);
  const [env, setEnv] = useState<EnvironmentInfo | null>(null);
  const [roots, setRoots] = useState<MediaRoot[]>([]);
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [virtualFolders, setVirtualFolders] = useState<VirtualFolder[]>([]);
  const [sessions, setSessions] = useState<WatchSession[]>([]);
  const [reviews, setReviews] = useState<VideoReview[]>([]);
  const [metadataList, setMetadataList] = useState<VideoMetadata[]>([]);
  const [favoriteActorsList, setFavoriteActorsList] = useState<string[]>([]);
  const [favoriteSeriesList, setFavoriteSeriesList] = useState<string[]>([]);
  const [seriesCatalogList, setSeriesCatalogList] = useState<SeriesCatalogItem[]>([]);
  const [fetchingSeriesName, setFetchingSeriesName] = useState<string | null>(null);
  const [missingModalItem, setMissingModalItem] = useState<SeriesCatalogItem | null>(null);
  const [loadingMissingDetail, setLoadingMissingDetail] = useState(false);
  const [scrapingPaths, setScrapingPaths] = useState<Set<string>>(() => new Set());
  const [scrapeProgress, setScrapeProgress] = useState<ScrapeProgress | null>(null);
  const [scrapeLogOpen, setScrapeLogOpen] = useState(false);
  const [bookmarks, setBookmarks] = useState<VideoBookmark[]>([]);
  const [screenshots, setScreenshots] = useState<ScreenshotItem[]>([]);
  const [wallQueue, setWallQueue] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem("weakplayer_wall_queue");
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  });
  const [nav, setNav] = useState<NavTarget>(() => {
    try {
      const raw = localStorage.getItem("weakplayer_last_nav");
      if (raw) {
        const parsed = JSON.parse(raw) as NavTarget;
        if (parsed && typeof parsed.kind === "string") return parsed;
      }
    } catch {
      // ignore
    }
    return { kind: "home" };
  });
  const [search, setSearch] = useState("");
  const [formatFilter, setFormatFilter] = useState("");
  const [resFilter, setResFilter] = useState("");
  const [durationFilter, setDurationFilter] = useState(() => {
    try {
      return localStorage.getItem("weakplayer_filter_duration") ?? "";
    } catch {
      return "";
    }
  });
  const [statusFilter, setStatusFilter] = useState(() => {
    try {
      return localStorage.getItem("weakplayer_filter_status") ?? "";
    } catch {
      return "";
    }
  });
  const [ratingFilter, setRatingFilter] = useState(() => {
    try {
      return localStorage.getItem("weakplayer_filter_rating") ?? "";
    } catch {
      return "";
    }
  });
  const [tagFilter, setTagFilter] = useState("");
  const [sort, setSort] = useState<SortState>(() => {
    try {
      const raw = localStorage.getItem("weakplayer_library_sort");
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<SortState>;
        if (typeof parsed.key === "string" && typeof parsed.asc === "boolean") {
          return { key: parsed.key as SortState["key"], asc: parsed.asc };
        }
      }
    } catch {
      // ignore
    }
    return { key: "title", asc: true };
  });
  const [scanning, setScanning] = useState(false);
  const [scanStatus, setScanStatus] = useState<ScanProgress | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [detailPath, setDetailPath] = useState<string | null>(null);
  const [moveModal, setMoveModal] = useState<VirtualFolderModalRequest | null>(null);
  const [autoExpandKey, setAutoExpandKey] = useState<string | null>(null);
  const [reviewTarget, setReviewTarget] = useState<{ path: string; title: string; timePos?: number | null } | null>(null);
  const [sessionModal, setSessionModal] = useState<{ editing?: WatchSession | null; defaultDate?: string } | null>(null);
  const [menu, setMenu] = useState<{ items: MenuEntry[]; x: number; y: number } | null>(null);
  const [banner, setBanner] = useState<{ kind: "error" | "info"; text: string } | null>(null);
  const [dropping, setDropping] = useState(false);

  // Resizable & minimizable sidebar state
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem("weakplayer_sidebar_width"));
      return Number.isFinite(saved) && saved >= 180 && saved <= 420 ? saved : 248;
    } catch {
      return 248;
    }
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("weakplayer_sidebar_collapsed") === "1";
    } catch {
      return false;
    }
  });
  const [resizingSidebar, setResizingSidebar] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem("weakplayer_sidebar_width", String(sidebarWidth));
    } catch {
      // ignore
    }
  }, [sidebarWidth]);

  useEffect(() => {
    try {
      localStorage.setItem("weakplayer_sidebar_collapsed", sidebarCollapsed ? "1" : "0");
    } catch {
      // ignore
    }
  }, [sidebarCollapsed]);

  // Persist current navigation selection & library filter/sort selections
  useEffect(() => {
    try {
      localStorage.setItem("weakplayer_last_nav", JSON.stringify(nav));
    } catch {
      // ignore
    }
    if (nav.kind === "actor" || nav.kind === "studio" || nav.kind === "series") {
      recordCinemaHistory(nav.kind, nav.name);
    }
  }, [nav]);

  useEffect(() => {
    try {
      localStorage.setItem("weakplayer_library_sort", JSON.stringify(sort));
      localStorage.setItem("weakplayer_filter_duration", durationFilter);
      localStorage.setItem("weakplayer_filter_status", statusFilter);
      localStorage.setItem("weakplayer_filter_rating", ratingFilter);
    } catch {
      // ignore
    }
  }, [sort, durationFilter, statusFilter, ratingFilter]);

  // Cmd+\ / Ctrl+\ toggles sidebar minimize
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
        e.preventDefault();
        setSidebarCollapsed((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const startSidebarResize = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = sidebarWidth;
      setResizingSidebar(true);
      const onMove = (ev: MouseEvent) => {
        const next = Math.max(180, Math.min(420, Math.round(startW + (ev.clientX - startX))));
        setSidebarWidth(next);
      };
      const onUp = () => {
        setResizingSidebar(false);
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [sidebarWidth],
  );

  const [active, setActive] = useState<ActivePlayback | null>(null);
  const [status, setStatus] = useState<PlayerStatus>(IDLE_STATUS);
  const [playerError, setPlayerError] = useState<string | null>(null);

  // Active watch diary session tracker (accumulates ONLY real playing seconds, not paused/idle time!)
  const currentSessionId = useRef<number | null>(null);
  const activeWatchedSec = useRef<number>(0);

  const rootMap = useMemo(() => new Map(roots.map((r) => [r.id, r])), [roots]);
  const videoMap = useMemo(() => new Map(videos.map((v) => [v.path, v])), [videos]);
  const reviewMap = useMemo(() => new Map(reviews.map((r) => [r.videoPath, r])), [reviews]);
  const metadataMap = useMemo(
    () => new Map(metadataList.map((m) => [m.videoPath, m])),
    [metadataList],
  );
  const favoriteActors = useMemo(() => new Set(favoriteActorsList), [favoriteActorsList]);
  const favoriteSeries = useMemo(() => new Set(favoriteSeriesList), [favoriteSeriesList]);
  const seriesCatalogMap = useMemo(() => {
    const map = new Map<string, SeriesCatalogItem[]>();
    for (const item of seriesCatalogList) {
      const arr = map.get(item.seriesName);
      if (arr) arr.push(item);
      else map.set(item.seriesName, [item]);
    }
    return map;
  }, [seriesCatalogList]);
  const allLocalNumberKeys = useMemo(() => {
    const set = new Set<string>();
    const validPaths = new Set(videos.map((v) => v.path));
    for (const m of metadataList) {
      if (!validPaths.has(m.videoPath) || !m.number) continue;
      set.add(m.number.replace(/[^A-Za-z0-9]/g, "").toUpperCase());
    }
    return set;
  }, [metadataList, videos]);
  const wallSet = useMemo(() => new Set(wallQueue), [wallQueue]);
  const detailVideo = detailPath ? (videoMap.get(detailPath) ?? null) : null;

  const actorCount = useMemo(() => {
    const set = new Set<string>();
    for (const m of metadataList) {
      for (const a of m.actors) if (a.trim()) set.add(a);
    }
    return set.size;
  }, [metadataList]);

  useEffect(() => {
    try {
      localStorage.setItem("weakplayer_wall_queue", JSON.stringify(wallQueue));
    } catch {
      // ignore
    }
  }, [wallQueue]);

  const allFormats = useMemo(() => {
    const set = new Set<string>();
    for (const v of videos) if (v.ext) set.add(v.ext);
    return [...set].sort();
  }, [videos]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const r of reviews) {
      for (const t of parseTags(r.tags)) set.add(t);
    }
    for (const m of metadataList) {
      for (const g of m.genres) if (g.trim()) set.add(g.trim());
    }
    return [...set].sort((a, b) => a.localeCompare(b, "zh-CN"));
  }, [reviews, metadataList]);

  const ratingMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of reviews) {
      if (r.rating != null) map.set(r.videoPath, r.rating);
    }
    return map;
  }, [reviews]);

  const showError = useCallback((e: unknown) => {
    const msg = String(e);
    if (msg.includes("LIBMPV_NOT_FOUND")) {
      setBanner({
        kind: "error",
        text: "未找到 libmpv 动态库，请点击左上角设置手动指定 libmpv.2.dylib / libmpv-2.dll，或先安装 mpv。",
      });
      setSettingsOpen(true);
    } else {
      setBanner({ kind: "error", text: msg });
    }
  }, []);

  const bannerTimer = useRef<number | null>(null);
  const showInfo = useCallback((text: string) => {
    setBanner({ kind: "info", text });
    if (bannerTimer.current) window.clearTimeout(bannerTimer.current);
    bannerTimer.current = window.setTimeout(() => {
      setBanner((b) => (b?.kind === "info" ? null : b));
    }, 2800);
  }, []);

  const applySnapshot = useCallback((snap: LibrarySnapshot) => {
    setRoots(snap.roots);
    setVideos(snap.videos);
    setPlaylists(snap.playlists ?? []);
    setVirtualFolders(snap.virtualFolders ?? []);
  }, []);

  // Theme application (system / light / dark)
  useEffect(() => {
    if (config.theme === "system") {
      document.documentElement.removeAttribute("data-theme");
    } else {
      document.documentElement.setAttribute("data-theme", config.theme);
    }
  }, [config.theme]);

  // Transparent webview toggle when playing
  useEffect(() => {
    const playing = active !== null;
    document.documentElement.classList.toggle("player-active", playing);
    document.body.classList.toggle("player-active", playing);
    void getCurrentWindow()
      .setTitle(playing ? `${active.title} — weakPlayer` : "weakPlayer")
      .catch(() => {});
  }, [active]);

  const refreshDiaryData = useCallback(async () => {
    const [sess, revs, bms, metas, favActors, favSeries, sCatalog] = await Promise.all([
      invoke<WatchSession[]>("list_watch_sessions").catch(() => [] as WatchSession[]),
      invoke<VideoReview[]>("list_reviews").catch(() => [] as VideoReview[]),
      invoke<VideoBookmark[]>("list_bookmarks", { videoPath: null }).catch(() => [] as VideoBookmark[]),
      invoke<VideoMetadata[]>("list_video_metadata").catch(() => [] as VideoMetadata[]),
      invoke<string[]>("list_favorite_actors").catch(() => [] as string[]),
      invoke<string[]>("list_favorite_series").catch(() => [] as string[]),
      invoke<SeriesCatalogItem[]>("list_series_catalog", { seriesName: null }).catch(
        () => [] as SeriesCatalogItem[],
      ),
    ]);
    setSessions(sess);
    setReviews(revs);
    setBookmarks(bms);
    setMetadataList(metas);
    setFavoriteActorsList(favActors);
    setFavoriteSeriesList(favSeries);
    setSeriesCatalogList(sCatalog);
  }, []);

  const refreshScreenshots = useCallback(async () => {
    const list = await invoke<ScreenshotItem[]>("list_screenshots").catch(() => [] as ScreenshotItem[]);
    setScreenshots(list);
  }, []);

  // Initial load
  const booted = useRef(false);
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    (async () => {
      const [cfg, envInfo, snap, sess, revs, metas, favActors, favSeries, sCatalog, bms, shots, pendingOpen] = await Promise.all([
        invoke<AppConfig>("get_config"),
        invoke<EnvironmentInfo>("get_env_info"),
        invoke<LibrarySnapshot>("get_library"),
        invoke<WatchSession[]>("list_watch_sessions"),
        invoke<VideoReview[]>("list_reviews"),
        invoke<VideoMetadata[]>("list_video_metadata").catch(() => [] as VideoMetadata[]),
        invoke<string[]>("list_favorite_actors").catch(() => [] as string[]),
        invoke<string[]>("list_favorite_series").catch(() => [] as string[]),
        invoke<SeriesCatalogItem[]>("list_series_catalog", { seriesName: null }).catch(
          () => [] as SeriesCatalogItem[],
        ),
        invoke<VideoBookmark[]>("list_bookmarks", { videoPath: null }),
        invoke<ScreenshotItem[]>("list_screenshots"),
        invoke<string | null>("take_pending_open").catch(() => null),
      ]);
      setConfig({ ...DEFAULT_CONFIG, ...cfg });
      setEnv(envInfo);
      applySnapshot(snap);
      setSessions(sess);
      setReviews(revs);
      setMetadataList(metas);
      setFavoriteActorsList(favActors);
      setFavoriteSeriesList(favSeries);
      setSeriesCatalogList(sCatalog);
      setBookmarks(bms);
      setScreenshots(shots);
      if (pendingOpen) {
        window.setTimeout(() => void handlersRef.current.playExternalPath(pendingOpen), 80);
      }
      if (snap.roots.length > 0) {
        setScanning(true);
        try {
          const refreshed = await invoke<LibrarySnapshot>("scan_library", { rootId: null });
          applySnapshot(refreshed);
        } finally {
          setScanning(false);
        }
      }
    })().catch(showError);
  }, [applySnapshot, showError]);

  const saveConfig = useCallback(
    async (next: AppConfig) => {
      setConfig(next);
      try {
        await invoke("save_config", { config: next });
        const envInfo = await invoke<EnvironmentInfo>("get_env_info");
        setEnv(envInfo);
      } catch (e) {
        showError(e);
      }
    },
    [showError],
  );

  const activePlaylist = useMemo(
    () => (nav.kind === "playlist" ? playlists.find((p) => p.id === nav.playlistId) ?? null : null),
    [nav, playlists],
  );

  const visibleVideos = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list: VideoItem[] = videos;

    switch (nav.kind) {
      case "continue":
        list = list.filter((v) => v.position > 2 && !v.completed);
        break;
      case "recent":
        list = list.filter((v) => v.lastPlayedAt !== null);
        break;
      case "recentAdded":
        list = [...list].sort((a, b) => b.addedAt - a.addedAt || b.modifiedAt - a.modifiedAt);
        break;
      case "favorites":
        list = list.filter((v) => v.favorite);
        break;
      case "actor":
        list = list.filter((v) => metadataMap.get(v.path)?.actors.includes(nav.name) ?? false);
        break;
      case "studio":
        list = list.filter((v) => metadataMap.get(v.path)?.studio === nav.name);
        break;
      case "series":
        list = list.filter((v) => metadataMap.get(v.path)?.series === nav.name);
        break;
      case "playlist": {
        const pl = playlists.find((p) => p.id === nav.playlistId);
        if (!pl) return [];
        list = pl.itemPaths
          .map((p) => videoMap.get(p))
          .filter((v): v is VideoItem => !!v);
        break;
      }
      case "folder":
        list = list.filter((v) => {
          const effRoot = effectiveRootId(v);
          const effDir = effectiveRelDir(v);
          if (effRoot !== nav.rootId) return false;
          if (config.includeSubfolders) {
            return nav.relDir === "" || effDir === nav.relDir || effDir.startsWith(`${nav.relDir}/`);
          }
          return effDir === nav.relDir;
        });
        break;
    }

    if (formatFilter) {
      list = list.filter((v) => v.ext === formatFilter);
    }
    if (resFilter) {
      list = list.filter((v) => resolutionTier(v.width, v.height) === resFilter);
    }
    if (durationFilter === "preview") {
      list = list.filter((v) => isPreviewVideo(v));
    } else if (durationFilter === "feature") {
      list = list.filter((v) => !isPreviewVideo(v));
    }
    if (statusFilter === "unwatched") {
      list = list.filter((v) => !v.completed && v.position <= 2 && v.lastPlayedAt === null && (v.playCount ?? 0) === 0);
    } else if (statusFilter === "watched") {
      list = list.filter((v) => v.completed || v.position > 2 || v.lastPlayedAt !== null || (v.playCount ?? 0) > 0);
    } else if (statusFilter === "watching") {
      list = list.filter((v) => !v.completed && v.position > 2);
    } else if (statusFilter === "completed") {
      list = list.filter((v) => v.completed);
    }
    if (ratingFilter === "4+") {
      list = list.filter((v) => (ratingMap.get(v.path) ?? 0) >= 4);
    } else if (ratingFilter === "3+") {
      list = list.filter((v) => (ratingMap.get(v.path) ?? 0) >= 3);
    } else if (ratingFilter === "rated") {
      list = list.filter((v) => ratingMap.has(v.path));
    } else if (ratingFilter === "unrated") {
      list = list.filter((v) => !ratingMap.has(v.path));
    }
    if (tagFilter) {
      list = list.filter((v) => {
        const r = reviewMap.get(v.path);
        const m = metadataMap.get(v.path);
        const inRev = r ? parseTags(r.tags).includes(tagFilter) : false;
        const inGenres = m ? m.genres.includes(tagFilter) : false;
        return inRev || inGenres;
      });
    }
    if (q) {
      list = list.filter((v) => {
        const rootName = rootMap.get(effectiveRootId(v))?.name ?? "";
        const effDir = effectiveRelDir(v);
        const r = reviewMap.get(v.path);
        const m = metadataMap.get(v.path);
        const metaText = m
          ? `${m.number} ${m.title ?? ""} ${m.originTitle ?? ""} ${m.actors.join(" ")} ${m.studio ?? ""} ${m.publisher ?? ""} ${m.series ?? ""} ${m.genres.join(" ")} ${m.director ?? ""}`
          : "";
        return `${displayTitle(v)} ${v.filename} ${effDir} ${v.relDir} ${rootName} ${v.ext} ${v.videoCodec} ${r?.tags ?? ""} ${r?.shortReview ?? ""} ${metaText}`
          .toLowerCase()
          .includes(q);
      });
    }

    if (nav.kind === "playlist" || nav.kind === "recentAdded") {
      return list;
    }
    if (nav.kind === "continue" || nav.kind === "recent") {
      return [...list].sort((a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0));
    }
    return sortVideos(list, sort, ratingMap);
  }, [
    videos,
    playlists,
    videoMap,
    reviewMap,
    metadataMap,
    ratingMap,
    nav,
    search,
    formatFilter,
    resFilter,
    durationFilter,
    statusFilter,
    ratingFilter,
    tagFilter,
    sort,
    config.includeSubfolders,
    rootMap,
  ]);

  // ---------- Playback & Active Watch Session Tracking ----------

  const finalizeCurrentSession = useCallback(async (endPos: number, duration: number) => {
    const sid = currentSessionId.current;
    if (sid === null) return;
    const watched = activeWatchedSec.current;
    currentSessionId.current = null;
    activeWatchedSec.current = 0;

    if (watched < 3) {
      // Drop accidental micro-clicks (< 3s real playback)
      await invoke("delete_watch_session", { id: sid }).catch(() => {});
    } else {
      const completed = duration > 10 && endPos / duration >= 0.92;
      await invoke("update_watch_session", {
        sessionId: sid,
        watchedSeconds: watched,
        endPos,
        videoDuration: duration,
        completed,
      }).catch(() => {});
    }
    void refreshDiaryData();
  }, [refreshDiaryData]);

  const beginSession = useCallback(
    async (videoPath: string, videoTitle: string, category: string, startPos: number, videoDuration: number) => {
      await finalizeCurrentSession(progressRef.current.status.timePos, progressRef.current.status.duration);
      try {
        const created = await invoke<WatchSession>("start_watch_session", {
          videoPath,
          videoTitle,
          category,
          watchDate: localDateKey(),
          startPos,
          videoDuration,
        });
        currentSessionId.current = created.id;
        activeWatchedSec.current = 0;
      } catch {
        // ignore
      }
    },
    [finalizeCurrentSession],
  );

  const playVideo = useCallback(
    async (video: VideoItem, fromStart = false, queueOverride?: VideoItem[], startPosOverride?: number) => {
      const shouldResume = config.autoResume && !fromStart && !video.completed && video.position > 2;
      const startPos = startPosOverride !== undefined ? Math.max(0, startPosOverride) : shouldResume ? video.position : 0;
      const rootName = rootMap.get(video.rootId)?.name ?? "";
      const category = video.relDir ? `${rootName} / ${video.relDir}` : rootName;
      const queue = queueOverride ?? visibleVideos;
      const title = displayTitle(video);

      setBanner(null);
      setPlayerError(null);
      setActive({
        path: video.path,
        title,
        category,
        queue,
      });
      setStatus((s) => ({
        ...s,
        path: video.path,
        timePos: startPos,
        duration: video.duration,
        paused: false,
        buffering: true,
      }));
      void beginSession(video.path, title, category, startPos, video.duration);
      try {
        const st = await invoke<PlayerStatus>("player_load", {
          path: video.path,
          start: startPos,
          paused: false,
        });
        setStatus(st);
      } catch (e) {
        setPlayerError(String(e));
        showError(e);
      }
    },
    [config.autoResume, rootMap, visibleVideos, beginSession, showError],
  );

  const playExternalPath = useCallback(
    async (filePath: string, startPosOverride?: number) => {
      const existing = videoMap.get(filePath);
      if (existing) {
        await playVideo(existing, false, undefined, startPosOverride);
        return;
      }
      const base = filePath.split(/[/\\]/).pop() ?? filePath;
      const title = base.replace(/\.[^.]+$/, "");
      const startPos = Math.max(0, startPosOverride ?? 0);
      setBanner(null);
      setPlayerError(null);
      setActive({
        path: filePath,
        title,
        category: "本地文件",
        queue: [],
      });
      void beginSession(filePath, title, "本地文件", startPos, 0);
      try {
        const st = await invoke<PlayerStatus>("player_load", {
          path: filePath,
          start: startPos,
          paused: false,
        });
        setStatus(st);
      } catch (e) {
        setPlayerError(String(e));
        showError(e);
      }
    },
    [videoMap, playVideo, beginSession, showError],
  );

  const closePlayer = useCallback(async () => {
    await finalizeCurrentSession(status.timePos, status.duration);
    if (active && status.timePos > 0.5) {
      await invoke("save_progress", {
        path: active.path,
        position: status.timePos,
        duration: status.duration,
      }).catch(() => {});
    }
    await invoke("player_stop").catch(() => {});
    setActive(null);
    setPlayerError(null);
    setStatus(IDLE_STATUS);
    const snap = await invoke<LibrarySnapshot>("get_library").catch(() => null);
    if (snap) applySnapshot(snap);
  }, [active, status.timePos, status.duration, finalizeCurrentSession, applySnapshot]);

  const stepQueue = useCallback(
    (dir: 1 | -1, automatic = false) => {
      if (!active) return;
      if (automatic) {
        if (config.playMode === "loop-one" || config.endAction === "loop") {
          const cur = videoMap.get(active.path);
          if (cur) void playVideo(cur, true, active.queue);
          else void invoke("player_load", { path: active.path, start: 0, paused: false });
          return;
        }
        if (config.endAction === "stop" && config.playMode === "order") return;
      }

      if (active.queue.length <= 1) return;
      const idx = active.queue.findIndex((v) => v.path === active.path);
      if (idx < 0) return;

      if (config.playMode === "shuffle") {
        const others = active.queue.filter((v) => v.path !== active.path);
        const pick = others[Math.floor(Math.random() * others.length)] ?? active.queue[0];
        void playVideo(pick, false, active.queue);
        return;
      }

      if (automatic && config.playMode === "order" && idx + dir >= active.queue.length) {
        return;
      }

      const nextIdx = (idx + dir + active.queue.length) % active.queue.length;
      void playVideo(active.queue[nextIdx], false, active.queue);
    },
    [active, config.playMode, config.endAction, videoMap, playVideo],
  );

  // 1-second active playback ticker (strictly counts ONLY real watching time when !paused && !buffering)
  const progressRef = useRef({ active, status });
  progressRef.current = { active, status };
  useEffect(() => {
    if (!active) return;
    let tickCount = 0;
    const id = window.setInterval(() => {
      const { active: a, status: s } = progressRef.current;
      if (!a) return;
      if (!s.paused && !s.buffering && !s.eofReached) {
        activeWatchedSec.current += 1;
      }
      tickCount += 1;
      if (tickCount % 8 === 0) {
        if (!s.paused && s.timePos > 1) {
          void invoke("save_progress", {
            path: a.path,
            position: s.timePos,
            duration: s.duration,
          }).catch(() => {});
        }
        if (currentSessionId.current !== null && activeWatchedSec.current >= 3) {
          const completed = s.duration > 10 && s.timePos / s.duration >= 0.92;
          void invoke("update_watch_session", {
            sessionId: currentSessionId.current,
            watchedSeconds: activeWatchedSec.current,
            endPos: s.timePos,
            videoDuration: s.duration,
            completed,
          }).catch(() => {});
        }
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [active]);

  // Backend events
  const handlersRef = useRef({ active, stepQueue, playExternalPath, showError, showInfo });
  handlersRef.current = { active, stepQueue, playExternalPath, showError, showInfo };

  useEffect(() => {
    const subs = [
      listen<PlayerStatus>("player-status", (e) => setStatus(e.payload)),
      listen("player-ended", () => {
        handlersRef.current.stepQueue(1, true);
      }),
      listen<string>("player-error", (e) => {
        setPlayerError(e.payload);
      }),
      listen<VideoItem>("video-updated", (e) => {
        const updated = e.payload;
        setVideos((prev) => prev.map((v) => (v.path === updated.path ? updated : v)));
      }),
      listen<VideoMetadata>("metadata-updated", (e) => {
        const updated = e.payload;
        setMetadataList((prev) => {
          const exists = prev.some((m) => m.videoPath === updated.videoPath);
          return exists
            ? prev.map((m) => (m.videoPath === updated.videoPath ? updated : m))
            : [updated, ...prev];
        });
      }),
      listen<string>("metadata-deleted", (e) => {
        const target = e.payload;
        setMetadataList((prev) => prev.filter((m) => m.videoPath !== target));
      }),
      listen<ScrapeProgress>("scrape-progress", (e) => {
        setScrapeProgress(e.payload);
      }),
      listen<ScanProgress>("scan-progress", (e) => {
        setScanStatus(e.payload);
        if (!e.payload.scanning) {
          window.setTimeout(() => setScanStatus(null), 3200);
        }
      }),
      listen("screenshot-saved", () => {
        void refreshScreenshots();
      }),
      listen("diary-updated", () => {
        void refreshDiaryData();
        void invoke<LibrarySnapshot>("get_library")
          .then(applySnapshot)
          .catch(() => {});
      }),
      listen<LibrarySnapshot>("library-changed", (e) => {
        applySnapshot(e.payload);
        handlersRef.current.showInfo("检测到媒体目录变动，已自动更新视频库");
      }),
      listen<string>("open-external-file", (e) => {
        if (e.payload) void handlersRef.current.playExternalPath(e.payload);
      }),
      listen<string>("media-key", (e) => {
        if (!handlersRef.current.active) return;
        switch (e.payload) {
          case "play":
            void invoke<boolean>("player_set_paused", { paused: false })
              .then((p) => setStatus((prev) => ({ ...prev, paused: p })))
              .catch(() => {});
            break;
          case "pause":
            void invoke<boolean>("player_set_paused", { paused: true })
              .then((p) => setStatus((prev) => ({ ...prev, paused: p })))
              .catch(() => {});
            break;
          case "toggle":
            void invoke<boolean>("player_toggle_pause")
              .then((p) => setStatus((prev) => ({ ...prev, paused: p })))
              .catch(() => {});
            break;
          case "next":
            handlersRef.current.stepQueue(1, false);
            break;
          case "previous":
            handlersRef.current.stepQueue(-1, false);
            break;
        }
      }),
    ];
    return () => subs.forEach((p) => void p.then((off) => off()));
  }, [refreshScreenshots, refreshDiaryData, applySnapshot]);

  // Drag & Drop support
  useEffect(() => {
    const sub = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === "enter") {
        setDropping(payload.paths.length > 0);
      } else if (payload.type === "leave") {
        setDropping(false);
      } else if (payload.type === "drop") {
        setDropping(false);
        const first = payload.paths[0];
        if (!first) return;
        const ext = first.split(".").pop()?.toLowerCase() ?? "";
        const h = handlersRef.current;
        if (SUB_EXTS.includes(ext) && h.active) {
          void invoke("player_add_subtitle", { path: first })
            .then(() => h.showInfo("已加载拖入的外挂字幕"))
            .catch(h.showError);
        } else if (VIDEO_EXTS.includes(ext)) {
          void h.playExternalPath(first);
        } else {
          h.showInfo(`不支持的文件类型：.${ext}`);
        }
      }
    });
    return () => void sub.then((off) => off());
  }, []);

  // ---------- Library & Playlist Actions ----------

  const addRoot = async () => {
    const dir = await open({ directory: true, title: "选择本地视频目录" });
    if (typeof dir !== "string") return;
    setScanning(true);
    try {
      const snap = await invoke<LibrarySnapshot>("add_media_root", { path: dir, name: null });
      applySnapshot(snap);
      const added = snap.roots.find((r) => r.path === dir);
      if (added) setNav({ kind: "folder", rootId: added.id, relDir: "" });
      showInfo(`已加载目录「${added?.name ?? dir}」`);
    } catch (e) {
      showError(e);
    } finally {
      setScanning(false);
    }
  };

  const openLocalFile = async () => {
    const picked = await open({
      multiple: false,
      title: "打开本地视频",
      filters: [{ name: "视频文件", extensions: VIDEO_EXTS }],
    });
    if (typeof picked === "string") {
      await playExternalPath(picked);
    }
  };

  const scanLibrary = async (rootId: number | null) => {
    setScanning(true);
    try {
      const snap = await invoke<LibrarySnapshot>("scan_library", { rootId });
      applySnapshot(snap);
    } catch (e) {
      showError(e);
    } finally {
      setScanning(false);
    }
  };

  const toggleFavorite = async (video: VideoItem) => {
    const next = !video.favorite;
    setVideos((prev) => prev.map((v) => (v.path === video.path ? { ...v, favorite: next } : v)));
    await invoke("toggle_favorite", { path: video.path, favorite: next }).catch(showError);
  };

  const toggleWatchLater = async (video: VideoItem) => {
    const next = !video.watchLater;
    try {
      const snap = await invoke<LibrarySnapshot>("toggle_watch_later", {
        path: video.path,
        watchLater: next,
      });
      applySnapshot(snap);
      showInfo(next ? `已加入「稍后再看」：${displayTitle(video)}` : `已移出「稍后再看」`);
    } catch (e) {
      showError(e);
    }
  };

  const clearWatchLaterCompleted = async () => {
    try {
      const [snap, removed] = await invoke<[LibrarySnapshot, number]>("clear_watch_later_completed");
      applySnapshot(snap);
      showInfo(
        removed > 0 ? `已从「稍后再看」清理 ${removed} 部已看完影片` : "没有可清理的已看完影片",
      );
    } catch (e) {
      showError(e);
    }
  };

  const createVirtualRoot = async (name: string) => {
    try {
      const [snap, created] = await invoke<[LibrarySnapshot, MediaRoot]>("create_virtual_root", {
        name,
      });
      applySnapshot(snap);
      setNav({ kind: "folder", rootId: created.id, relDir: "" });
      showInfo(`已创建顶层虚拟分类「${created.name}」（可直接拖入视频或文件夹）`);
    } catch (e) {
      showError(e);
    }
  };

  const renameMediaRoot = async (rootId: number, name: string) => {
    try {
      const snap = await invoke<LibrarySnapshot>("rename_media_root", { rootId, name });
      applySnapshot(snap);
      showInfo(`已将目录重命名为「${name}」`);
    } catch (e) {
      showError(e);
    }
  };

  const setMediaRootGroup = async (rootId: number, groupLabel: string) => {
    try {
      const snap = await invoke<LibrarySnapshot>("set_media_root_group", {
        rootId,
        groupLabel,
      });
      applySnapshot(snap);
      showInfo(groupLabel ? `已设置目录分类标签为「${groupLabel}」` : "已取消该目录的分类标签");
    } catch (e) {
      showError(e);
    }
  };

  const promoteFolderToTop = async (srcRootId: number, srcRelDir: string, name: string) => {
    try {
      const [, created] = await invoke<[LibrarySnapshot, MediaRoot]>("create_virtual_root", {
        name,
      });
      await moveFolderVirtual(srcRootId, srcRelDir, created.id, "");
    } catch (e) {
      showError(e);
    }
  };

  const createVirtualFolder = async (rootId: number, relDir: string) => {
    try {
      const snap = await invoke<LibrarySnapshot>("create_virtual_folder", { rootId, relDir });
      applySnapshot(snap);
      setNav({ kind: "folder", rootId, relDir });
      showInfo(`已创建虚拟分类「${relDir}」（不影响磁盘目录）`);
    } catch (e) {
      showError(e);
    }
  };

  const moveVideosVirtual = async (paths: string[], targetRootId: number, targetRelDir: string) => {
    if (paths.length === 0) return;
    try {
      const [snap, moved] = await invoke<[LibrarySnapshot, number]>("move_videos_virtual", {
        paths,
        targetRootId,
        targetRelDir,
      });
      applySnapshot(snap);
      const rName = snap.roots.find((r) => r.id === targetRootId)?.name ?? "目录";
      const targetLabel = targetRelDir ? `${rName} / ${targetRelDir}` : rName;
      showInfo(`已将 ${moved} 部影片虚拟映射到「${targetLabel}」（原磁盘文件未变动）`);
    } catch (e) {
      showError(e);
    }
  };

  const moveFolderVirtual = async (
    srcRootId: number,
    srcRelDir: string,
    dstRootId: number,
    dstRelDir: string,
  ) => {
    try {
      const [snap, moved] = await invoke<[LibrarySnapshot, number]>("move_folder_virtual", {
        srcRootId,
        srcRelDir,
        dstRootId,
        dstRelDir,
      });
      applySnapshot(snap);
      if (
        nav.kind === "folder" &&
        nav.rootId === srcRootId &&
        (nav.relDir === srcRelDir || nav.relDir.startsWith(`${srcRelDir}/`))
      ) {
        const suffix = nav.relDir === srcRelDir ? "" : nav.relDir.slice(srcRelDir.length + 1);
        const nextRel = dstRelDir
          ? suffix
            ? `${dstRelDir}/${suffix}`
            : dstRelDir
          : suffix;
        setNav({ kind: "folder", rootId: dstRootId, relDir: nextRel });
      }
      const rName = snap.roots.find((r) => r.id === dstRootId)?.name ?? "目录";
      const dstLabel = dstRelDir ? `${rName} / ${dstRelDir}` : rName;
      showInfo(`已将目录「${srcRelDir}」虚拟移动到「${dstLabel}」（含 ${moved} 部影片，磁盘未改动）`);
    } catch (e) {
      showError(e);
    }
  };

  const resetVideosVirtual = async (paths: string[]) => {
    if (paths.length === 0) return;
    try {
      const [snap, count] = await invoke<[LibrarySnapshot, number]>("reset_videos_virtual", { paths });
      applySnapshot(snap);
      showInfo(`已将 ${count} 部影片还原回真实磁盘目录`);
    } catch (e) {
      showError(e);
    }
  };

  const deleteVirtualFolder = async (rootId: number, relDir: string) => {
    try {
      const snap = await invoke<LibrarySnapshot>("delete_virtual_folder", { rootId, relDir });
      applySnapshot(snap);
      if (
        nav.kind === "folder" &&
        nav.rootId === rootId &&
        (nav.relDir === relDir || nav.relDir.startsWith(`${relDir}/`))
      ) {
        setNav({ kind: "folder", rootId, relDir: "" });
      }
      showInfo(`已删除空虚拟分类「${relDir}」`);
    } catch (e) {
      showError(e);
    }
  };

  const toggleFavoriteActor = async (name: string, favorite: boolean) => {
    try {
      const updated = await invoke<string[]>("toggle_favorite_actor", { name, favorite });
      setFavoriteActorsList(updated);
      showInfo(favorite ? `已收藏并置顶演员「${name}」` : `已取消收藏演员「${name}」`);
    } catch (e) {
      showError(e);
    }
  };

  const toggleFavoriteSeries = async (name: string, favorite: boolean) => {
    try {
      const updated = await invoke<string[]>("toggle_favorite_series", { name, favorite });
      setFavoriteSeriesList(updated);
      showInfo(favorite ? `已收藏并置顶系列「${name}」` : `已取消收藏系列「${name}」`);
    } catch (e) {
      showError(e);
    }
  };

  const fetchSeriesCatalog = async (seriesName: string, seedNumbers: string[]) => {
    if (fetchingSeriesName) return;
    setFetchingSeriesName(seriesName);
    showInfo(`正在获取系列「${seriesName}」的全部官方作品…`);
    try {
      const items = await invoke<SeriesCatalogItem[]>("fetch_series_catalog", {
        seriesName,
        seedNumbers,
      });
      setSeriesCatalogList((prev) => [
        ...prev.filter((x) => x.seriesName !== seriesName),
        ...items,
      ]);
      const missingCount = items.filter(
        (it) => !allLocalNumberKeys.has(it.number.replace(/[^A-Za-z0-9]/g, "").toUpperCase()),
      ).length;
      showInfo(
        `系列「${seriesName}」共获取 ${items.length} 部官方作品，其中本地缺失 ${missingCount} 部`,
      );
    } catch (e) {
      showError(e);
    } finally {
      setFetchingSeriesName(null);
    }
  };

  const fetchMissingSeriesItemDetail = async (seriesName: string, number: string) => {
    setLoadingMissingDetail(true);
    try {
      const updated = await invoke<SeriesCatalogItem>("fetch_missing_series_item_detail", {
        seriesName,
        number,
      });
      setSeriesCatalogList((prev) =>
        prev.map((x) =>
          x.seriesName === updated.seriesName &&
          x.number.toUpperCase() === updated.number.toUpperCase()
            ? updated
            : x,
        ),
      );
      setMissingModalItem(updated);
      showInfo(`已获取 ${updated.number} 的完整作品信息`);
    } catch (e) {
      showError(e);
    } finally {
      setLoadingMissingDetail(false);
    }
  };

  const setCompleted = async (video: VideoItem, completed: boolean) => {
    setVideos((prev) =>
      prev.map((v) =>
        v.path === video.path ? { ...v, completed, position: completed ? v.position : 0 } : v,
      ),
    );
    await invoke("set_video_completed", { path: video.path, completed }).catch(showError);
  };

  const saveCustomTitle = async (path: string, customTitle: string | null) => {
    setVideos((prev) => prev.map((v) => (v.path === path ? { ...v, customTitle } : v)));
    await invoke("set_custom_title", { path, customTitle }).catch(showError);
    showInfo("已更新视频显示名称");
  };

  const setManualProgress = async (path: string, position: number) => {
    setVideos((prev) =>
      prev.map((v) =>
        v.path === path
          ? { ...v, position, completed: v.duration > 10 && position / v.duration >= 0.95 }
          : v,
      ),
    );
    await invoke("set_manual_progress", { path, position }).catch(showError);
  };

  const removeVideoIndex = async (video: VideoItem) => {
    await invoke("remove_video_index", { path: video.path }).catch(showError);
    setVideos((prev) => prev.filter((v) => v.path !== video.path));
    showInfo(`已从媒体库移除「${displayTitle(video)}」（原文件未删除）`);
  };

  const trashVideo = async (video: VideoItem) => {
    const ok = await ask(`确定将本地文件「${video.filename}」移到废纸篓？`, {
      title: "删除本地文件",
      kind: "warning",
      okLabel: "移到废纸篓",
      cancelLabel: "取消",
    });
    if (!ok) return;
    try {
      const snap = await invoke<LibrarySnapshot>("trash_video", { path: video.path });
      applySnapshot(snap);
      showInfo(`已将「${displayTitle(video)}」移到废纸篓`);
    } catch (e) {
      const msg = String(e);
      if (msg.includes("TRASH_UNSUPPORTED:")) {
        const confirmPerm = await ask(
          `当前存储卷不支持系统废纸篓。\n是否改为直接永久删除本地文件「${video.filename}」？（删除后不可恢复）`,
          {
            title: "永久删除本地文件",
            kind: "warning",
            okLabel: "永久删除",
            cancelLabel: "取消",
          },
        );
        if (!confirmPerm) return;
        try {
          const snap = await invoke<LibrarySnapshot>("delete_video_permanently", {
            path: video.path,
          });
          applySnapshot(snap);
          showInfo(`已永久删除「${displayTitle(video)}」`);
        } catch (permErr) {
          showError(permErr);
        }
        return;
      }
      showError(e);
    }
  };

  const clearHistory = async () => {
    const ok = await ask("清空所有视频的播放历史和上次观看记录？", {
      title: "清空播放历史",
      kind: "warning",
      okLabel: "清空",
      cancelLabel: "取消",
    });
    if (!ok) return;
    const snap = await invoke<LibrarySnapshot>("clear_history").catch((e) => {
      showError(e);
      return null;
    });
    if (snap) {
      applySnapshot(snap);
      showInfo("已清空播放历史");
    }
  };

  const createPlaylist = async (name: string) => {
    const snap = await invoke<LibrarySnapshot>("create_playlist", { name }).catch((e) => {
      showError(e);
      return null;
    });
    if (snap) {
      applySnapshot(snap);
      const created = snap.playlists[snap.playlists.length - 1];
      if (created) setNav({ kind: "playlist", playlistId: created.id });
    }
  };

  const renamePlaylist = async (id: number, name: string) => {
    const snap = await invoke<LibrarySnapshot>("rename_playlist", { id, name }).catch((e) => {
      showError(e);
      return null;
    });
    if (snap) applySnapshot(snap);
  };

  const deletePlaylist = async (pl: Playlist) => {
    const ok = await ask(`删除播放列表「${pl.name}」？（不会删除视频文件）`, {
      title: "删除播放列表",
      kind: "warning",
      okLabel: "删除",
      cancelLabel: "取消",
    });
    if (!ok) return;
    const snap = await invoke<LibrarySnapshot>("delete_playlist", { id: pl.id }).catch((e) => {
      showError(e);
      return null;
    });
    if (snap) {
      applySnapshot(snap);
      if (nav.kind === "playlist" && nav.playlistId === pl.id) setNav({ kind: "home" });
    }
  };

  const addToPlaylist = async (playlistId: number, paths: string[]) => {
    const snap = await invoke<LibrarySnapshot>("add_to_playlist", { playlistId, paths }).catch((e) => {
      showError(e);
      return null;
    });
    if (snap) {
      applySnapshot(snap);
      const pl = snap.playlists.find((p) => p.id === playlistId);
      showInfo(`已添加到播放列表「${pl?.name ?? ""}」`);
    }
  };

  const removeFromPlaylist = async (playlistId: number, videoPath: string) => {
    const snap = await invoke<LibrarySnapshot>("remove_from_playlist", { playlistId, videoPath }).catch((e) => {
      showError(e);
      return null;
    });
    if (snap) applySnapshot(snap);
  };

  const movePlaylistItem = async (playlistId: number, index: number, delta: -1 | 1) => {
    const pl = playlists.find((p) => p.id === playlistId);
    if (!pl) return;
    const next = [...pl.itemPaths];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    const snap = await invoke<LibrarySnapshot>("reorder_playlist", {
      playlistId,
      orderedPaths: next,
    }).catch((e) => {
      showError(e);
      return null;
    });
    if (snap) applySnapshot(snap);
  };

  const toggleMonitorWall = (video: VideoItem) => {
    if (wallSet.has(video.path)) {
      setWallQueue((prev) => prev.filter((p) => p !== video.path));
      showInfo(`已从监控墙移出「${displayTitle(video)}」`);
    } else {
      setWallQueue((prev) => (prev.includes(video.path) ? prev : [...prev, video.path]));
      showInfo(`已添加到监控墙（待播放）：「${displayTitle(video)}」`);
    }
  };

  const handleBatchAction = async (paths: string[], action: string, playlistId?: number) => {
    if (paths.length === 0) return;
    if (action === "add_wall") {
      setWallQueue((prev) => {
        const set = new Set(prev);
        const next = [...prev];
        for (const p of paths) {
          if (!set.has(p)) {
            next.push(p);
            set.add(p);
          }
        }
        return next;
      });
      showInfo(`已将 ${paths.length} 个视频添加到监控墙（待播放）`);
      return;
    }
    if (action === "add_playlist" && playlistId) {
      await addToPlaylist(playlistId, paths);
      return;
    }
    if (action === "trash") {
      const ok = await ask(`确定将选中的 ${paths.length} 个本地视频移到废纸篓？`, {
        title: "批量删除本地文件",
        kind: "warning",
        okLabel: "移到废纸篓",
        cancelLabel: "取消",
      });
      if (!ok) return;
      try {
        const snap = await invoke<LibrarySnapshot>("batch_update_videos", { paths, action });
        applySnapshot(snap);
        showInfo(`已将 ${paths.length} 个视频移到废纸篓`);
      } catch (e) {
        const msg = String(e);
        if (msg.includes("TRASH_UNSUPPORTED:")) {
          const confirmPerm = await ask(
            `当前存储卷不支持系统废纸篓。\n是否改为直接永久删除这 ${paths.length} 个本地文件？（删除后不可恢复）`,
            {
              title: "批量永久删除",
              kind: "warning",
              okLabel: "永久删除",
              cancelLabel: "取消",
            },
          );
          if (!confirmPerm) return;
          try {
            const snap = await invoke<LibrarySnapshot>("batch_update_videos", {
              paths,
              action: "delete_permanent",
            });
            applySnapshot(snap);
            showInfo(`已永久删除 ${paths.length} 个本地视频`);
          } catch (permErr) {
            showError(permErr);
          }
          return;
        }
        showError(e);
      }
      return;
    }
    const snap = await invoke<LibrarySnapshot>("batch_update_videos", { paths, action }).catch((e) => {
      showError(e);
      return null;
    });
    if (snap) {
      applySnapshot(snap);
      showInfo(`已完成对 ${paths.length} 个视频的批量操作`);
    }
  };

  const removeMediaRoot = async (root: MediaRoot) => {
    const virtual = isVirtualRoot(root);
    const ok = await ask(
      virtual
        ? `确定删除顶层虚拟分类「${root.name}」？（其中的视频会自动还原回原磁盘目录，不会删除任何本地文件）`
        : `确定将目录「${root.name}」从媒体库移除？（仅移除索引，不会删除磁盘文件）`,
      {
        title: virtual ? "删除虚拟分类" : "移除媒体目录",
        kind: "warning",
        okLabel: virtual ? "删除分类" : "移除",
        cancelLabel: "取消",
      },
    );
    if (!ok) return;
    const snap = await invoke<LibrarySnapshot>("remove_media_root", { rootId: root.id }).catch((e) => {
      showError(e);
      return null;
    });
    if (snap) {
      applySnapshot(snap);
      if (nav.kind === "folder" && nav.rootId === root.id) setNav({ kind: "home" });
      showInfo(virtual ? `已删除虚拟分类「${root.name}」` : `已移除目录「${root.name}」`);
    }
  };

  const relocateMediaRoot = async (root: MediaRoot) => {
    const newDir = await open({
      directory: true,
      title: `为「${root.name}」选择新的本地目录位置（换硬盘 / 跨系统迁移）`,
    });
    if (typeof newDir !== "string" || newDir === root.path) return;
    try {
      const res = await invoke<{ snapshot: LibrarySnapshot; migratedVideos: number }>(
        "relocate_media_root",
        { rootId: root.id, newPath: newDir },
      );
      applySnapshot(res.snapshot);
      await refreshDiaryData();
      await refreshScreenshots();
      showInfo(`已重定位「${root.name}」→ ${newDir}，无损迁移 ${res.migratedVideos} 部影片的全部记录与元数据`);
    } catch (e) {
      showError(e);
    }
  };

  const buildRootMenu = (root: MediaRoot): MenuEntry[] => {
    const virtual = isVirtualRoot(root);
    const existingLabels = Array.from(
      new Set(roots.map((r) => r.groupLabel?.trim()).filter((x): x is string => Boolean(x))),
    );
    const rootVideos = videos.filter(
      (v) => effectiveRootId(v) === root.id && !v.broken && !isPreviewVideo(v),
    );
    const movedPaths = videos
      .filter((v) => effectiveRootId(v) === root.id && isVirtualMoved(v))
      .map((v) => v.path);
    const missingPaths = rootVideos.filter((v) => !metadataMap.has(v.path)).map((v) => v.path);
    const allPaths = rootVideos.map((v) => v.path);
    const running = Boolean(scrapeProgress?.running);

    if (virtual) {
      return [
        {
          label: "新建虚拟子分类…",
          action: () =>
            setMoveModal({ kind: "create_folder", initialRootId: root.id, parentRelDir: "" }),
        },
        {
          label: root.groupLabel ? `设置分类标签（当前：${root.groupLabel}）…` : "设置目录分类标签…",
          action: () =>
            setMoveModal({
              kind: "set_group_label",
              rootId: root.id,
              rootName: root.name,
              currentLabel: root.groupLabel ?? "",
              existingLabels,
            }),
        },
        {
          label: "重命名此虚拟分类…",
          action: () =>
            setMoveModal({ kind: "rename_root", rootId: root.id, currentName: root.name }),
        },
        {
          label: "移动到其他目录下…",
          disabled: roots.filter((r) => r.enabled && r.id !== root.id).length === 0,
          action: () =>
            setMoveModal({
              kind: "move_folder",
              srcRootId: root.id,
              srcRelDir: "",
              srcName: root.name,
            }),
        },
        ...(movedPaths.length > 0
          ? [
              "separator" as const,
              {
                label: `还原此分类内视频到原磁盘 (${movedPaths.length})`,
                action: () => void resetVideosVirtual(movedPaths),
              },
            ]
          : []),
        "separator",
        {
          label: `下载此分类缺失元数据 (${missingPaths.length})`,
          disabled: missingPaths.length === 0 || running,
          action: () => void scrapeBatchVideos(missingPaths, "missing"),
        },
        "separator",
        {
          label: "删除此虚拟分类（不删真实文件）…",
          action: () => void removeMediaRoot(root),
          danger: true,
        },
      ];
    }

    return [
      {
        label: "新建虚拟子分类…",
        action: () =>
          setMoveModal({ kind: "create_folder", initialRootId: root.id, parentRelDir: "" }),
      },
      {
        label: root.groupLabel ? `设置分类标签（当前：${root.groupLabel}）…` : "设置目录分类标签…",
        action: () =>
          setMoveModal({
            kind: "set_group_label",
            rootId: root.id,
            rootName: root.name,
            currentLabel: root.groupLabel ?? "",
            existingLabels,
          }),
      },
      {
        label: "重命名显示名称…",
        action: () =>
          setMoveModal({ kind: "rename_root", rootId: root.id, currentName: root.name }),
      },
      {
        label: "将此目录内影片虚拟移动到其他分类…",
        disabled: roots.filter((r) => r.enabled && r.id !== root.id).length === 0,
        action: () =>
          setMoveModal({
            kind: "move_folder",
            srcRootId: root.id,
            srcRelDir: "",
            srcName: root.name,
          }),
      },
      ...(movedPaths.length > 0
        ? [
            {
              label: `还原此目录内虚拟映射 (${movedPaths.length})`,
              action: () => void resetVideosVirtual(movedPaths),
            },
          ]
        : []),
      "separator",
      { label: "重新扫描此目录", action: () => void scanLibrary(root.id) },
      {
        label: "重新定位目录路径（换硬盘/跨系统迁移）…",
        action: () => void relocateMediaRoot(root),
      },
      "separator",
      {
        label: `下载此目录缺失元数据 (${missingPaths.length})`,
        disabled: missingPaths.length === 0 || running,
        action: () => void scrapeBatchVideos(missingPaths, "missing"),
      },
      {
        label: "补全此目录残缺内容（封面/剧情/演员）",
        disabled: allPaths.length === 0 || running,
        action: () => void scrapeBatchVideos(allPaths, "incomplete"),
      },
      {
        label: `增量刷新此目录全部元数据 (${allPaths.length})`,
        disabled: allPaths.length === 0 || running,
        action: () => void scrapeBatchVideos(allPaths, "merge_refresh"),
      },
      "separator",
      {
        label: "在访达 / 文件管理器中打开",
        action: () => void invoke("reveal_file", { path: root.path }).catch(showError),
      },
      {
        label: "复制目录路径",
        action: () => {
          void navigator.clipboard.writeText(root.path);
          showInfo("已复制目录路径");
        },
      },
      "separator",
      { label: "从媒体库移除…", action: () => void removeMediaRoot(root), danger: true },
    ];
  };

  const buildFolderMenu = (rootId: number, relDir: string): MenuEntry[] => {
    const inSubtree = videos.filter((v) => {
      if (effectiveRootId(v) !== rootId) return false;
      const d = effectiveRelDir(v);
      return d === relDir || d.startsWith(`${relDir}/`);
    });
    const movedInSubtree = inSubtree.filter((v) => isVirtualMoved(v)).map((v) => v.path);
    const hasVirtualRecord = virtualFolders.some(
      (vf) => vf.rootId === rootId && (vf.relDir === relDir || vf.relDir.startsWith(`${relDir}/`)),
    );
    return [
      {
        label: "在此目录下新建子分类…",
        action: () =>
          setMoveModal({ kind: "create_folder", initialRootId: rootId, parentRelDir: relDir }),
      },
      {
        label: "移动 / 重命名此目录（仅虚拟映射）…",
        action: () =>
          setMoveModal({ kind: "move_folder", srcRootId: rootId, srcRelDir: relDir }),
      },
      ...(movedInSubtree.length > 0
        ? [
            "separator" as const,
            {
              label: `还原此目录内虚拟映射 (${movedInSubtree.length})`,
              action: () => void resetVideosVirtual(movedInSubtree),
            },
          ]
        : []),
      ...(hasVirtualRecord && inSubtree.length === 0
        ? [
            "separator" as const,
            {
              label: "删除空虚拟分类",
              danger: true,
              action: () => void deleteVirtualFolder(rootId, relDir),
            },
          ]
        : []),
    ];
  };

  const openPopoutWindow = async (path: string, title: string) => {
    try {
      await invoke("open_player_window", { path, title });
    } catch (e) {
      showError(e);
    }
  };

  const deleteScreenshot = async (item: ScreenshotItem) => {
    const ok = await ask(`确定将截图「${item.filename}」移到废纸篓？`, {
      title: "删除截图",
      kind: "warning",
      okLabel: "移到废纸篓",
      cancelLabel: "取消",
    });
    if (!ok) return;
    try {
      await invoke("delete_screenshot", { path: item.path });
      await refreshScreenshots();
      showInfo("已删除截图");
    } catch (e) {
      showError(e);
    }
  };

  const scrapeSingleVideo = async (
    videoPath: string,
    manualNumber?: string,
    forceRefresh = false,
  ) => {
    setScrapingPaths((prev) => new Set(prev).add(videoPath));
    try {
      const saved = await invoke<VideoMetadata>("scrape_video_metadata", {
        videoPath,
        manualNumber: manualNumber || null,
        forceRefresh,
      });
      setMetadataList((prev) => {
        const exists = prev.some((m) => m.videoPath === saved.videoPath);
        return exists
          ? prev.map((m) => (m.videoPath === saved.videoPath ? saved : m))
          : [saved, ...prev];
      });
      showInfo(
        `刮削成功：${saved.number}${saved.actors.length ? ` · ${saved.actors.slice(0, 2).join(" / ")}` : ""}${saved.source ? ` (${saved.source})` : ""}`,
      );
    } catch (e) {
      showError(e);
    } finally {
      setScrapingPaths((prev) => {
        const next = new Set(prev);
        next.delete(videoPath);
        return next;
      });
    }
  };

  const scrapeBatchVideos = async (videoPaths: string[], mode: ScrapeBatchMode = "missing") => {
    if (videoPaths.length === 0) {
      showInfo(
        mode === "missing"
          ? "当前列表所有视频均已具备元数据"
          : mode === "incomplete"
            ? "当前列表所有视频元数据均已完整"
            : "当前列表没有可刷新的视频",
      );
      return;
    }
    if (mode === "overwrite") {
      const ok = await ask(
        `确定完全重抓并覆盖这 ${videoPaths.length} 部视频的元数据？（旧记录将被最新抓取结果整体替换）`,
        {
          title: "完全重抓覆盖",
          kind: "warning",
          okLabel: "确认覆盖",
          cancelLabel: "取消",
        },
      );
      if (!ok) return;
    } else if (mode === "merge_refresh" && videoPaths.length > 10) {
      const ok = await ask(
        `确定绕过缓存增量刷新这 ${videoPaths.length} 部视频的元数据？（只增不减安全合并，不会丢失已有字段）`,
        {
          title: "增量刷新全部",
          kind: "info",
          okLabel: "开始刷新",
          cancelLabel: "取消",
        },
      );
      if (!ok) return;
    }
    try {
      const summary = await invoke<ScrapeProgress>("scrape_videos_batch", {
        videoPaths,
        mode,
      });
      setScrapeProgress(summary);
    } catch (e) {
      setScrapeProgress((prev) =>
        prev ? { ...prev, running: false, finished: true, currentLabel: String(e) } : prev,
      );
      showError(e);
    }
  };

  const cancelScrapeBatch = async () => {
    await invoke("cancel_scrape_batch").catch(showError);
    showInfo("正在停止批量刮削任务…");
  };

  const deleteVideoMetadata = async (videoPath: string) => {
    try {
      await invoke("delete_video_metadata", { videoPath, restoreThumb: true });
      setMetadataList((prev) => prev.filter((m) => m.videoPath !== videoPath));
      showInfo("已清除影院元数据并恢复原封面");
    } catch (e) {
      showError(e);
    }
  };

  const buildMenu = (video: VideoItem): MenuEntry[] => {
    const customPlaylists = playlists.filter((pl) => pl.name !== WATCH_LATER_PLAYLIST);
    return [
      { label: video.position > 2 && !video.completed ? "继续播放" : "播放", action: () => void playVideo(video) },
      ...(video.position > 2 ? [{ label: "从头播放", action: () => void playVideo(video, true) }] : []),
      { label: "在新窗口独立播放", action: () => void openPopoutWindow(video.path, displayTitle(video)) },
      {
        label: wallSet.has(video.path) ? "移出监控墙（待播放）" : "添加到监控墙（待播放）",
        action: () => toggleMonitorWall(video),
      },
      { label: "查看详情与编辑…", action: () => setDetailPath(video.path) },
      {
        label: metadataMap.has(video.path) ? "重新刮削影院元数据" : "刮削影院元数据（番号/封面/演员）",
        action: () => void scrapeSingleVideo(video.path, undefined, metadataMap.has(video.path)),
      },
      {
        label: reviewMap.has(video.path) ? "修改评分与评价…" : "评分与写观后感…",
        action: () => setReviewTarget({ path: video.path, title: displayTitle(video) }),
      },
      "separator",
      {
        label: video.watchLater ? "移出稍后再看" : "加入稍后再看",
        action: () => void toggleWatchLater(video),
      },
      { label: video.favorite ? "取消收藏" : "加入收藏", action: () => void toggleFavorite(video) },
      {
        label: video.completed ? "标记为未看" : "标记为已看",
        action: () => void setCompleted(video, !video.completed),
      },
      "separator",
      {
        label: "移动到虚拟目录…",
        action: () =>
          setMoveModal({
            kind: "move_videos",
            paths: [video.path],
            label: displayTitle(video),
            initialRootId: effectiveRootId(video),
            initialRelDir: effectiveRelDir(video),
          }),
      },
      ...(isVirtualMoved(video)
        ? [
            {
              label: "还原到原磁盘目录",
              action: () => void resetVideosVirtual([video.path]),
            },
          ]
        : []),
      ...(customPlaylists.length > 0
        ? [
            "separator" as const,
            ...customPlaylists.slice(0, 6).map((pl) => ({
              label: `加入列表：${pl.name}`,
              action: () => void addToPlaylist(pl.id, [video.path]),
            })),
          ]
        : []),
      "separator",
      {
        label: "在访达 / 文件管理器中显示",
        action: () => void invoke("reveal_file", { path: video.path }).catch(showError),
      },
      {
        label: "复制文件路径",
        action: () => {
          void navigator.clipboard.writeText(video.path);
          showInfo("已复制文件路径");
        },
      },
      {
        label: "重新生成封面缩略图",
        action: () => {
          void invoke("regenerate_thumbnail", { path: video.path }).catch(showError);
          showInfo("正在后台重新生成缩略图…");
        },
      },
      "separator",
      { label: "仅从媒体库移除索引", action: () => void removeVideoIndex(video) },
      { label: "删除本地文件…", action: () => void trashVideo(video), danger: true },
    ];
  };

  // ---------- Watch Diary & Review Handlers ----------

  const saveReview = async (review: VideoReview) => {
    try {
      await invoke("save_review", { review });
      await refreshDiaryData();
      showInfo("已保存评分与评价");
    } catch (e) {
      showError(e);
    }
  };

  const deleteReview = async (videoPath: string) => {
    try {
      await invoke("delete_review", { videoPath });
      await refreshDiaryData();
      showInfo("已删除评价");
    } catch (e) {
      showError(e);
    }
  };

  const addManualSession = async (payload: {
    videoPath: string;
    videoTitle: string;
    category: string;
    watchDate: string;
    startedAt: number;
    endedAt: number;
    watchedSeconds: number;
    videoDuration: number;
    completed: boolean;
    isRewatch: boolean;
    sessionRating: number | null;
    note: string;
  }) => {
    try {
      await invoke("add_manual_watch_session", payload);
      await refreshDiaryData();
      showInfo("已补录观影记录");
    } catch (e) {
      showError(e);
    }
  };

  const editSession = async (payload: {
    id: number;
    watchDate: string;
    watchedSeconds: number;
    completed: boolean;
    isRewatch: boolean;
    sessionRating: number | null;
    note: string;
  }) => {
    try {
      await invoke("edit_watch_session", payload);
      await refreshDiaryData();
      showInfo("已更新观影记录");
    } catch (e) {
      showError(e);
    }
  };

  const addBookmark = async (videoPath: string, timePos: number, label: string) => {
    try {
      const created = await invoke<VideoBookmark>("add_bookmark", { videoPath, timePos, label });
      setBookmarks((prev) => [...prev, created]);
    } catch (e) {
      showError(e);
    }
  };

  const deleteBookmark = async (id: number) => {
    try {
      await invoke("delete_bookmark", { id });
      setBookmarks((prev) => prev.filter((b) => b.id !== id));
    } catch (e) {
      showError(e);
    }
  };

  const deleteSession = async (session: WatchSession) => {
    const ok = await ask(`确定删除 ${session.watchDate}「${session.videoTitle}」的观影记录？`, {
      title: "删除观影日记",
      kind: "warning",
      okLabel: "删除",
      cancelLabel: "取消",
    });
    if (!ok) return;
    try {
      await invoke("delete_watch_session", { id: session.id });
      await refreshDiaryData();
      showInfo("已删除观影记录");
    } catch (e) {
      showError(e);
    }
  };

  // Bulletproof pointer-based drag-and-drop (works cleanly in Tauri macOS WKWebView & Windows WebView2)
  const { drag, activeDropKey, startVideoDrag, startFolderDrag } = usePointerDrag({
    onDropVideos: (paths, targetRootId, targetRelDir) => {
      void moveVideosVirtual(paths, targetRootId, targetRelDir);
    },
    onDropFolder: (srcRootId, srcRelDir, name, targetRootId, targetRelDir) => {
      const dstRelDir = targetRelDir ? `${targetRelDir}/${name}` : name;
      void moveFolderVirtual(srcRootId, srcRelDir, targetRootId, dstRelDir);
    },
    onPromoteFolderToTop: (srcRootId, srcRelDir, name) => {
      void promoteFolderToTop(srcRootId, srcRelDir, name);
    },
    onAutoExpand: (key) => {
      setAutoExpandKey(key);
      window.setTimeout(() => setAutoExpandKey(null), 50);
    },
  });

  // Embedded Player View
  if (active) {
    const activeBookmarks = bookmarks
      .filter((b) => b.videoPath === active.path)
      .sort((a, b) => a.timePos - b.timePos);
    return (
      <>
        <PlayerOverlay
          videoTitle={active.title}
          videoCategory={active.category}
          videoPath={active.path}
          queue={active.queue}
          bookmarks={activeBookmarks}
          status={status}
          playMode={config.playMode}
          seekStep={config.seekStep}
          hwdec={config.hwdec}
          modalOpen={reviewTarget !== null}
          playerError={playerError}
          onBack={() => void closePlayer()}
          onRetry={() => {
            setPlayerError(null);
            void invoke<PlayerStatus>("player_load", {
              path: active.path,
              start: status.timePos,
              paused: false,
            })
              .then(setStatus)
              .catch((e) => setPlayerError(String(e)));
          }}
          onPlayQueueItem={(item) => void playVideo(item, false, active.queue)}
          onStepQueue={(dir) => stepQueue(dir, false)}
          onCyclePlayMode={() => {
            const next = PLAY_MODES[(PLAY_MODES.indexOf(config.playMode) + 1) % PLAY_MODES.length];
            void saveConfig({ ...config, playMode: next });
          }}
          onToggleHwdec={(enabled) => {
            setConfig((c) => ({ ...c, hwdec: enabled }));
            void invoke("player_set_hwdec", { enabled }).catch(showError);
          }}
          onAddBookmark={(timePos, label) => void addBookmark(active.path, timePos, label)}
          onDeleteBookmark={(id) => void deleteBookmark(id)}
          onOpenReview={() =>
            setReviewTarget({
              path: active.path,
              title: active.title,
              timePos: status.timePos,
            })
          }
          onStatusPatch={setStatus}
          onError={(msg) => setPlayerError(msg)}
        />
        {reviewTarget && (
          <ReviewModal
            videoPath={reviewTarget.path}
            videoTitle={reviewTarget.title}
            existing={reviewMap.get(reviewTarget.path) ?? null}
            currentTimePos={reviewTarget.timePos}
            onSave={(r) => void saveReview(r)}
            onDelete={(p) => void deleteReview(p)}
            onClose={() => setReviewTarget(null)}
          />
        )}
        {dropping && <div className="drop-overlay">松开以播放视频或加载外挂字幕</div>}
      </>
    );
  }

  return (
    <div
      className={`app-shell ${resizingSidebar ? "is-resizing-sidebar" : ""}`}
      style={{ gridTemplateColumns: `${sidebarCollapsed ? 54 : sidebarWidth}px minmax(0, 1fr)` }}
    >
      <Sidebar
        roots={roots}
        videos={videos}
        playlists={playlists}
        virtualFolders={virtualFolders}
        actorCount={actorCount}
        tagFilter={tagFilter}
        diaryCount={sessions.length}
        screenshotCount={screenshots.length}
        wallCount={wallQueue.length}
        nav={nav}
        scanning={scanning}
        collapsed={sidebarCollapsed}
        activeDropKey={activeDropKey}
        autoExpandKey={autoExpandKey}
        onToggleCollapsed={() => setSidebarCollapsed((v) => !v)}
        onStartResize={startSidebarResize}
        onResetWidth={() => setSidebarWidth(248)}
        onNav={setNav}
        onSelectTag={setTagFilter}
        onAddRoot={() => void addRoot()}
        onCreateVirtualRoot={(name) => void createVirtualRoot(name)}
        onOpenFile={() => void openLocalFile()}
        onScanAll={() => void scanLibrary(null)}
        onScanRoot={(id) => void scanLibrary(id)}
        onRemoveRoot={(root) => void removeMediaRoot(root)}
        onRootContextMenu={(root, x, y) => setMenu({ items: buildRootMenu(root), x, y })}
        onFolderContextMenu={(rootId, relDir, x, y) =>
          setMenu({ items: buildFolderMenu(rootId, relDir), x, y })
        }
        onStartFolderDrag={startFolderDrag}
        onCreatePlaylist={(name) => void createPlaylist(name)}
        onDeletePlaylist={(pl) => void deletePlaylist(pl)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <div className="main-col">
        {scanStatus && (
          <div className="scan-bar">
            {scanStatus.scanning ? (
              <span>
                正在扫描「{scanStatus.rootName}」({scanStatus.doneRoots + 1}/{scanStatus.totalRoots})…
              </span>
            ) : (
              <span>
                扫描完成：共 {scanStatus.foundVideos} 个视频
                {scanStatus.added > 0 ? `，新增 ${scanStatus.added}` : ""}
                {scanStatus.removed > 0 ? `，移除 ${scanStatus.removed}` : ""}
              </span>
            )}
          </div>
        )}

        {scrapeProgress && (
          <div className={`scrape-notice ${scrapeProgress.running ? "running" : "done"}`}>
            <div className="scrape-notice-row">
              <div className="scrape-notice-text">
                <strong>
                  {(() => {
                    const labelMap: Record<string, string> = {
                      missing: "下载缺失元数据",
                      incomplete: "补全残缺内容",
                      merge_refresh: "增量刷新全部",
                      overwrite: "完全重抓覆盖",
                    };
                    const base = labelMap[scrapeProgress.mode] ?? "批量元数据任务";
                    if (scrapeProgress.running) return `${base}中`;
                    if (scrapeProgress.cancelled) return `${base}已停止`;
                    return `${base}结束`;
                  })()}
                </strong>
                <span>
                  处理 {scrapeProgress.done}/{scrapeProgress.total}，保存 {scrapeProgress.saved}，未命中{" "}
                  {scrapeProgress.missed}，失败 {scrapeProgress.failed}
                </span>
                {scrapeProgress.running && scrapeProgress.currentLabel && (
                  <small className="scrape-current-file" title={scrapeProgress.currentLabel}>
                    当前：{scrapeProgress.currentLabel}
                  </small>
                )}
              </div>

              <div className="scrape-notice-ops">
                {scrapeProgress.logs.length > 0 && (
                  <button
                    className="mini-btn"
                    onClick={() => setScrapeLogOpen((v) => !v)}
                  >
                    {scrapeLogOpen ? "收起明细" : `明细 (${scrapeProgress.logs.length})`}
                  </button>
                )}
                {scrapeProgress.running ? (
                  <button className="mini-btn danger" onClick={() => void cancelScrapeBatch()}>
                    停止
                  </button>
                ) : (
                  <>
                    {scrapeProgress.failed > 0 && (
                      <button
                        className="mini-btn"
                        onClick={() => {
                          const failedPaths = scrapeProgress.logs
                            .filter((l) => l.status === "failed")
                            .map((l) => l.videoPath);
                          if (failedPaths.length > 0) {
                            void scrapeBatchVideos(failedPaths, "incomplete");
                          }
                        }}
                      >
                        重试失败 ({scrapeProgress.failed})
                      </button>
                    )}
                    <button
                      className="mini-btn"
                      onClick={() => {
                        setScrapeProgress(null);
                        setScrapeLogOpen(false);
                      }}
                    >
                      关闭
                    </button>
                  </>
                )}
              </div>
            </div>

            {scrapeProgress.total > 0 && (
              <div className="scrape-progress-track">
                <div
                  className="scrape-progress-fill"
                  style={{
                    width: `${Math.min(100, Math.round((scrapeProgress.done / scrapeProgress.total) * 100))}%`,
                  }}
                />
              </div>
            )}

            {scrapeLogOpen && scrapeProgress.logs.length > 0 && (
              <div className="scrape-log-list">
                {scrapeProgress.logs
                  .slice()
                  .reverse()
                  .map((item, idx) => (
                    <div
                      key={`${item.videoPath}-${idx}`}
                      className={`scrape-log-row status-${item.status}`}
                      onClick={() => {
                        if (videoMap.has(item.videoPath)) setDetailPath(item.videoPath);
                      }}
                      title="点击打开该视频详情（可手动输入番号重刮）"
                    >
                      <span className={`scrape-log-badge ${item.status}`}>
                        {item.status === "saved" ? "已保存" : item.status === "missed" ? "未命中" : "失败"}
                      </span>
                      {item.number && <code className="scrape-log-num">{item.number}</code>}
                      <span className="scrape-log-file">{item.label}</span>
                      <small className="scrape-log-detail">{item.detail}</small>
                    </div>
                  ))}
              </div>
            )}
          </div>
        )}

        {banner && (
          <div className={`top-banner ${banner.kind}`}>
            <span>{banner.text}</span>
            <button onClick={() => setBanner(null)}>关闭</button>
          </div>
        )}

        {nav.kind === "home" ? (
          <HomeView
            roots={roots}
            videos={videos}
            playlists={playlists}
            onNav={setNav}
            onPlay={(v, fromStart, q) => void playVideo(v, fromStart, q)}
            onOpenDetail={(v) => setDetailPath(v.path)}
            onContextMenu={(video, x, y) => setMenu({ items: buildMenu(video), x, y })}
            onAddRoot={() => void addRoot()}
            onOpenFile={() => void openLocalFile()}
          />
        ) : nav.kind === "diary" ? (
          <DiaryView
            sessions={sessions}
            videos={videos}
            reviews={reviewMap}
            onPlayPath={(p, t) => void playExternalPath(p, t)}
            onOpenReview={(path, title) => setReviewTarget({ path, title })}
            onOpenBackfill={(defaultDate) => setSessionModal({ editing: null, defaultDate })}
            onEditSession={(s) => setSessionModal({ editing: s })}
            onDeleteSession={(s) => void deleteSession(s)}
          />
        ) : nav.kind === "calendar" ? (
          <CalendarView
            sessions={sessions}
            reviews={reviewMap}
            onPlayPath={(p, t) => void playExternalPath(p, t)}
            onOpenReview={(path, title) => setReviewTarget({ path, title })}
            onOpenBackfill={(defaultDate) => setSessionModal({ editing: null, defaultDate })}
            onEditSession={(s) => setSessionModal({ editing: s })}
            onDeleteSession={(s) => void deleteSession(s)}
          />
        ) : nav.kind === "stats" ? (
          <StatsView
            sessions={sessions}
            videos={videos}
            reviews={reviews}
            onToast={showInfo}
            onError={showError}
          />
        ) : nav.kind === "screenshots" ? (
          <ScreenshotsView
            screenshots={screenshots}
            videos={videos}
            screenshotDir={config.screenshotDir ?? env?.defaultScreenshotDir ?? ""}
            onRefresh={() => void refreshScreenshots()}
            onReveal={(p) => void invoke("reveal_file", { path: p }).catch(showError)}
            onDelete={(item) => void deleteScreenshot(item)}
            onCopyPath={(p) => {
              void navigator.clipboard.writeText(p);
              showInfo("已复制截图路径");
            }}
            onLinkMovie={async (shotPath, v) => {
              await invoke("link_screenshot_video", {
                path: shotPath,
                videoPath: v.path,
                videoTitle: displayTitle(v),
              }).catch(showError);
              await refreshScreenshots();
              showInfo(`已关联到《${displayTitle(v)}》`);
            }}
            onOpenMovieDetail={(vp) => {
              if (videoMap.has(vp)) {
                setDetailPath(vp);
              } else {
                showInfo("该截图对应的视频暂未收录在媒体库中");
              }
            }}
            onJumpToMoment={(vp, t) => void playExternalPath(vp, t)}
          />
        ) : nav.kind === "actors" ? (
          <ActorsView
            videos={videos}
            metadataMap={metadataMap}
            reviews={reviewMap}
            favoriteActors={favoriteActors}
            favoriteSeries={favoriteSeries}
            seriesCatalogMap={seriesCatalogMap}
            allLocalNumberKeys={allLocalNumberKeys}
            scrapeProgress={scrapeProgress}
            onNav={setNav}
            onToggleFavoriteActor={(name, fav) => void toggleFavoriteActor(name, fav)}
            onToggleFavoriteSeries={(name, fav) => void toggleFavoriteSeries(name, fav)}
            onRunBatch={(paths, mode) => void scrapeBatchVideos(paths, mode)}
            onCancelScrape={() => void cancelScrapeBatch()}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        ) : nav.kind === "wall" ? (
          <MonitorWallView
            videos={videos}
            stagedPaths={wallQueue}
            onSetStagedPaths={setWallQueue}
            onPopout={(p, t) => void openPopoutWindow(p, t)}
            onToast={showInfo}
            onError={showError}
          />
        ) : (
          <LibraryView
            roots={roots}
            videos={visibleVideos}
            allFormats={allFormats}
            allTags={allTags}
            reviews={reviewMap}
            metadataMap={metadataMap}
            favoriteActors={favoriteActors}
            favoriteSeries={favoriteSeries}
            seriesCatalogItems={
              nav.kind === "series" ? (seriesCatalogMap.get(nav.name) ?? []) : []
            }
            allLocalNumberKeys={allLocalNumberKeys}
            fetchingSeries={nav.kind === "series" && fetchingSeriesName === nav.name}
            hoverPreview={config.hoverPreview}
            scrapeProgress={scrapeProgress}
            playlists={playlists}
            wallSet={wallSet}
            activePlaylist={activePlaylist}
            nav={nav}
            search={search}
            formatFilter={formatFilter}
            resFilter={resFilter}
            durationFilter={durationFilter}
            statusFilter={statusFilter}
            ratingFilter={ratingFilter}
            tagFilter={tagFilter}
            sort={sort}
            viewMode={config.viewMode}
            includeSubfolders={config.includeSubfolders}
            scanning={scanning}
            onSearch={setSearch}
            onFormatFilter={setFormatFilter}
            onResFilter={setResFilter}
            onDurationFilter={setDurationFilter}
            onStatusFilter={setStatusFilter}
            onRatingFilter={setRatingFilter}
            onTagFilter={setTagFilter}
            onSort={setSort}
            onViewMode={(viewMode) => void saveConfig({ ...config, viewMode })}
            onIncludeSubfolders={(includeSubfolders) => void saveConfig({ ...config, includeSubfolders })}
            onNav={setNav}
            onPlay={(v, fromStart) => void playVideo(v, fromStart)}
            onOpenDetail={(v) => setDetailPath(v.path)}
            onToggleFavorite={(v) => void toggleFavorite(v)}
            onToggleWatchLater={(v) => void toggleWatchLater(v)}
            onToggleFavoriteActor={(name, fav) => void toggleFavoriteActor(name, fav)}
            onToggleFavoriteSeries={(name, fav) => void toggleFavoriteSeries(name, fav)}
            onFetchSeriesCatalog={(sname, seeds) => void fetchSeriesCatalog(sname, seeds)}
            onOpenMissingDetail={(item) => setMissingModalItem(item)}
            onContextMenu={(video, x, y) => setMenu({ items: buildMenu(video), x, y })}
            onAddRoot={() => void addRoot()}
            onOpenFile={() => void openLocalFile()}
            onClearHistory={() => void clearHistory()}
            onClearWatchLaterCompleted={() => void clearWatchLaterCompleted()}
            onOpenMoveModal={(paths, label) => {
              const first = videoMap.get(paths[0]);
              setMoveModal({
                kind: "move_videos",
                paths,
                label,
                initialRootId: first ? effectiveRootId(first) : (roots[0]?.id ?? 0),
                initialRelDir: first ? effectiveRelDir(first) : "",
              });
            }}
            onStartVideoDrag={startVideoDrag}
            onRenamePlaylist={(id, name) => void renamePlaylist(id, name)}
            onRemoveFromPlaylist={(pid, vp) => void removeFromPlaylist(pid, vp)}
            onMovePlaylistItem={(pid, i, d) => void movePlaylistItem(pid, i, d)}
            onBatchAction={(paths, action, pid) => void handleBatchAction(paths, action, pid)}
            onScrapeBatch={(paths, mode) => void scrapeBatchVideos(paths, mode)}
            onCancelScrape={() => void cancelScrapeBatch()}
          />
        )}
      </div>

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menu.items}
          onClose={() => setMenu(null)}
        />
      )}

      {detailVideo && (
        <VideoDetailModal
          video={detailVideo}
          root={rootMap.get(detailVideo.rootId)}
          roots={roots}
          playlists={playlists}
          review={reviewMap.get(detailVideo.path) ?? null}
          metadata={metadataMap.get(detailVideo.path) ?? null}
          scraping={scrapingPaths.has(detailVideo.path)}
          bookmarks={bookmarks
            .filter((b) => b.videoPath === detailVideo.path)
            .sort((a, b) => a.timePos - b.timePos)}
          screenshots={screenshots.filter((s) => s.videoPath === detailVideo.path)}
          inMonitorWall={wallSet.has(detailVideo.path)}
          watchCount={sessions.filter((s) => s.videoPath === detailVideo.path).length}
          onClose={() => setDetailPath(null)}
          onPlay={(v, fromStart, startOverride) => void playVideo(v, fromStart, undefined, startOverride)}
          onPopout={(v) => void openPopoutWindow(v.path, displayTitle(v))}
          onToggleMonitorWall={(v) => toggleMonitorWall(v)}
          onOpenReview={() =>
            setReviewTarget({ path: detailVideo.path, title: displayTitle(detailVideo) })
          }
          onScrape={(vp, manualNum, force) => void scrapeSingleVideo(vp, manualNum, force)}
          onDeleteMetadata={(vp) => void deleteVideoMetadata(vp)}
          onSelectActor={(name) => setNav({ kind: "actor", name })}
          onSelectStudio={(name) => setNav({ kind: "studio", name })}
          onSelectSeries={(name) => setNav({ kind: "series", name })}
          onSelectTag={(tag) => {
            setTagFilter(tag);
            setNav({ kind: "all" });
          }}
          onCopyText={(text, label) => {
            void navigator.clipboard.writeText(text);
            showInfo(`已复制${label}`);
          }}
          onDeleteBookmark={(id) => void deleteBookmark(id)}
          onSaveTitle={(p, t) => void saveCustomTitle(p, t)}
          onSetProgress={(p, pos) => void setManualProgress(p, pos)}
          onSetCompleted={(v, c) => void setCompleted(v, c)}
          onToggleFavorite={(v) => void toggleFavorite(v)}
          onToggleWatchLater={(v) => void toggleWatchLater(v)}
          onAddToPlaylist={(pid, p) => void addToPlaylist(pid, [p])}
          onReveal={(p) => void invoke("reveal_file", { path: p }).catch(showError)}
          onMoveVirtual={(v) =>
            setMoveModal({
              kind: "move_videos",
              paths: [v.path],
              label: displayTitle(v),
              initialRootId: effectiveRootId(v),
              initialRelDir: effectiveRelDir(v),
            })
          }
          onResetVirtual={(v) => void resetVideosVirtual([v.path])}
          onRegenerateThumb={(p) => {
            void invoke("regenerate_thumbnail", { path: p }).catch(showError);
            showInfo("正在后台重新生成缩略图…");
          }}
          onRemoveIndex={(v) => void removeVideoIndex(v)}
          onTrashFile={(v) => void trashVideo(v)}
        />
      )}

      {reviewTarget && (
        <ReviewModal
          videoPath={reviewTarget.path}
          videoTitle={reviewTarget.title}
          existing={reviewMap.get(reviewTarget.path) ?? null}
          currentTimePos={reviewTarget.timePos}
          onSave={(r) => void saveReview(r)}
          onDelete={(p) => void deleteReview(p)}
          onClose={() => setReviewTarget(null)}
        />
      )}

      {sessionModal && (
        <SessionModal
          videos={videos}
          roots={roots}
          editing={sessionModal.editing}
          defaultDate={sessionModal.defaultDate}
          onSaveManual={(p) => void addManualSession(p)}
          onSaveEdit={(p) => void editSession(p)}
          onClose={() => setSessionModal(null)}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          config={config}
          env={env}
          roots={roots}
          onSaveConfig={(next) => void saveConfig(next)}
          onAddRoot={() => void addRoot()}
          onRemoveRoot={async (rootId) => {
            const snap = await invoke<LibrarySnapshot>("remove_media_root", { rootId }).catch((e) => {
              showError(e);
              return null;
            });
            if (snap) {
              applySnapshot(snap);
              if (nav.kind === "folder" && nav.rootId === rootId) setNav({ kind: "home" });
            }
          }}
          onToggleRoot={async (rootId, enabled) => {
            const snap = await invoke<LibrarySnapshot>("set_media_root_enabled", { rootId, enabled }).catch((e) => {
              showError(e);
              return null;
            });
            if (snap) applySnapshot(snap);
          }}
          onScanRoot={(id) => void scanLibrary(id)}
          onRelocateRoot={(root) => void relocateMediaRoot(root)}
          onRestored={async () => {
            const [cfg, snap] = await Promise.all([
              invoke<AppConfig>("get_config").catch(() => null),
              invoke<LibrarySnapshot>("get_library").catch(() => null),
            ]);
            if (cfg) setConfig({ ...DEFAULT_CONFIG, ...cfg });
            if (snap) applySnapshot(snap);
            await refreshDiaryData();
            await refreshScreenshots();
          }}
          onToast={showInfo}
          onError={showError}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {missingModalItem && (
        <MissingMovieModal
          item={missingModalItem}
          loadingDetail={loadingMissingDetail}
          onClose={() => setMissingModalItem(null)}
          onFetchDetail={(sname, num) => void fetchMissingSeriesItemDetail(sname, num)}
          onSelectActor={(name) => setNav({ kind: "actor", name })}
          onSelectStudio={(name) => setNav({ kind: "studio", name })}
          onSelectTag={(tag) => {
            setTagFilter(tag);
            setNav({ kind: "all" });
          }}
          onCopyText={(text, label) => {
            void navigator.clipboard.writeText(text);
            showInfo(`已复制${label}`);
          }}
        />
      )}

      {moveModal && (
        <MoveToFolderModal
          request={moveModal}
          roots={roots}
          videos={videos}
          virtualFolders={virtualFolders}
          onClose={() => setMoveModal(null)}
          onMoveVideos={(paths, targetRootId, targetRelDir) =>
            void moveVideosVirtual(paths, targetRootId, targetRelDir)
          }
          onMoveFolder={(srcRootId, srcRelDir, dstRootId, dstRelDir) =>
            void moveFolderVirtual(srcRootId, srcRelDir, dstRootId, dstRelDir)
          }
          onCreateFolder={(rootId, relDir) => void createVirtualFolder(rootId, relDir)}
          onRenameRoot={(rootId, name) => void renameMediaRoot(rootId, name)}
          onSetGroupLabel={(rootId, label) => void setMediaRootGroup(rootId, label)}
        />
      )}

      {drag && (
        <div
          className={`pointer-drag-ghost ${drag.target ? "ready" : ""}`}
          style={{ left: `${drag.x + 14}px`, top: `${drag.y + 12}px` }}
        >
          <Icon name={drag.payload.kind === "folder" ? "folder" : "film"} size={14} />
          <span className="ghost-name">
            {drag.payload.kind === "folder" ? drag.payload.name : drag.payload.label}
          </span>
          {drag.target && (
            <em className="ghost-target">
              {drag.target.mode === "promote_top"
                ? "→ 提升为顶层分类"
                : `→ 放入「${drag.target.label}」`}
            </em>
          )}
        </div>
      )}

      {dropping && <div className="drop-overlay">松开以直接播放本地视频</div>}
    </div>
  );
}
