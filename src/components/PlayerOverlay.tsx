import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import { displayTitle, formatTime, resolutionBadge, trackDisplayName } from "../format";
import Icon, { type IconName } from "../icons";
import type { PlayMode, PlayerStatus, VideoBookmark, VideoItem } from "../types";

interface Props {
  videoTitle: string;
  videoCategory: string;
  videoPath: string;
  queue: VideoItem[];
  bookmarks?: VideoBookmark[];
  status: PlayerStatus;
  playMode: PlayMode;
  seekStep: number;
  hwdec: boolean;
  modalOpen?: boolean;
  playerError: string | null;
  onBack: () => void;
  onRetry: () => void;
  onPlayQueueItem: (item: VideoItem) => void;
  onStepQueue: (dir: 1 | -1) => void;
  onCyclePlayMode: () => void;
  onToggleHwdec: (enabled: boolean) => void;
  onAddBookmark?: (timePos: number, label: string) => void;
  onDeleteBookmark?: (id: number) => void;
  onOpenReview: () => void;
  onStatusPatch: (st: PlayerStatus | ((prev: PlayerStatus) => PlayerStatus)) => void;
  onError: (msg: string) => void;
}

type PopoverKind = "sub" | "audio" | "video" | "speed" | null;
type DrawerTab = "queue" | "chapters" | "bookmarks";

const SPEEDS = [0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 3.0];
const ASPECTS: [string, string][] = [
  ["-1", "原始"],
  ["16:9", "16:9"],
  ["4:3", "4:3"],
  ["2.35:1", "2.35:1"],
  ["1:1", "1:1"],
];
const FILL_MODES: [string, string][] = [
  ["fit", "自适应"],
  ["stretch", "拉伸填充"],
  ["crop", "裁剪填充"],
];
const SUB_COLORS = ["#FFFFFF", "#FFE875", "#FFB8DC", "#D5C6FF", "#9EEBFF"];
const PLAY_MODE_META: Record<PlayMode, { label: string; icon: IconName }> = {
  order: { label: "顺序连播", icon: "playlist" },
  "loop-list": { label: "列表循环", icon: "loop" },
  "loop-one": { label: "单曲循环", icon: "repeatOne" },
  shuffle: { label: "随机播放", icon: "shuffle" },
};

const sliderFill = (value: number, min: number, max: number): CSSProperties =>
  ({
    "--fill": `${max > min ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100)) : 0}%`,
  }) as CSSProperties;

export default function PlayerOverlay({
  videoTitle,
  videoCategory,
  videoPath,
  queue,
  bookmarks = [],
  status,
  playMode,
  seekStep,
  hwdec,
  modalOpen = false,
  playerError,
  onBack,
  onRetry,
  onPlayQueueItem,
  onStepQueue,
  onCyclePlayMode,
  onToggleHwdec,
  onAddBookmark,
  onDeleteBookmark,
  onOpenReview,
  onStatusPatch,
  onError,
}: Props) {
  const [hudVisible, setHudVisible] = useState(true);
  const [hoveringControls, setHoveringControls] = useState(false);
  const [popover, setPopover] = useState<PopoverKind>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>("queue");
  const [infoOpen, setInfoOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  const [borderless, setBorderless] = useState(false);
  const [holdBoost, setHoldBoost] = useState(false);
  const [draggingPos, setDraggingPos] = useState<number | null>(null);
  const [hoverTime, setHoverTime] = useState<{ x: number; width: number; time: number } | null>(null);
  const [hoverThumb, setHoverThumb] = useState<string | null>(null);
  const [osd, setOsd] = useState<string | null>(null);
  const [fontDraft, setFontDraft] = useState(status.subFont);
  const [bmLabelDraft, setBmLabelDraft] = useState("");

  useEffect(() => {
    setFontDraft(status.subFont);
  }, [status.subFont]);

  const hideTimer = useRef<number | null>(null);
  const osdTimer = useRef<number | null>(null);
  const clickTimer = useRef<number | null>(null);
  const scrubTimer = useRef<number | null>(null);
  const scrubCacheRef = useRef<Map<string, string>>(new Map());
  const rightHoldTimer = useRef<number | null>(null);
  const rightHoldingRef = useRef(false);
  const prevSpeedRef = useRef(1.0);
  const speedRef = useRef(status.speed);
  speedRef.current = status.speed;
  const timePosRef = useRef(status.timePos);
  timePosRef.current = status.timePos;

  const flashOsd = useCallback((text: string) => {
    setOsd(text);
    if (osdTimer.current) window.clearTimeout(osdTimer.current);
    osdTimer.current = window.setTimeout(() => setOsd(null), 1600);
  }, []);

  const revealHud = useCallback(() => {
    setHudVisible(true);
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      setHudVisible(false);
    }, 1800);
  }, []);

  useEffect(() => {
    revealHud();
    return () => {
      if (hideTimer.current) window.clearTimeout(hideTimer.current);
      if (osdTimer.current) window.clearTimeout(osdTimer.current);
      if (clickTimer.current) window.clearTimeout(clickTimer.current);
      if (scrubTimer.current) window.clearTimeout(scrubTimer.current);
      if (rightHoldTimer.current) window.clearTimeout(rightHoldTimer.current);
    };
  }, [revealHud]);

  useEffect(() => {
    const win = getCurrentWindow();
    win.isFullscreen().then(setFullscreen).catch(() => {});
    win.isAlwaysOnTop().then(setAlwaysOnTop).catch(() => {});
    win.isDecorated().then((d) => setBorderless(!d)).catch(() => {});
  }, []);

  // Reset scrub preview cache when switching video
  useEffect(() => {
    scrubCacheRef.current.clear();
    setHoverThumb(null);
  }, [videoPath]);

  // Paused no longer locks the HUD on screen — idle mouse hides the bars cleanly even when paused!
  const keepHud =
    hudVisible || !!playerError || hoveringControls || popover !== null || drawerOpen;

  const call = useCallback(
    <T = void,>(cmd: string, args?: Record<string, unknown>) =>
      invoke<T>(cmd, args).catch((e) => {
        onError(String(e));
        return null;
      }),
    [onError],
  );

  const togglePlay = useCallback(async () => {
    const next = await call<boolean>("player_toggle_pause");
    if (next === null) return;
    onStatusPatch((prev) => ({ ...prev, paused: next }));
    flashOsd(next ? "已暂停" : "继续播放");
    if (next) {
      if (hideTimer.current) window.clearTimeout(hideTimer.current);
      setHudVisible(false);
    }
  }, [call, onStatusPatch, flashOsd]);

  const toggleFullscreen = useCallback(async () => {
    try {
      const win = getCurrentWindow();
      const next = !(await win.isFullscreen());
      await win.setFullscreen(next);
      setFullscreen(next);
    } catch (e) {
      onError(String(e));
    }
  }, [onError]);

  const toggleAlwaysOnTop = useCallback(async () => {
    try {
      const win = getCurrentWindow();
      const next = !alwaysOnTop;
      await win.setAlwaysOnTop(next);
      setAlwaysOnTop(next);
      flashOsd(next ? "窗口已置顶" : "已取消置顶");
    } catch (e) {
      onError(String(e));
    }
  }, [alwaysOnTop, flashOsd, onError]);

  const toggleBorderless = useCallback(async () => {
    try {
      const win = getCurrentWindow();
      const next = !borderless;
      await win.setDecorations(!next);
      setBorderless(next);
      flashOsd(next ? "无边框小窗（拖动顶部移动）" : "已恢复窗口边框");
    } catch (e) {
      onError(String(e));
    }
  }, [borderless, flashOsd, onError]);

  const handleBack = useCallback(async () => {
    try {
      const win = getCurrentWindow();
      if (await win.isFullscreen()) {
        await win.setFullscreen(false);
      }
      if (borderless) {
        await win.setDecorations(true);
      }
      if (alwaysOnTop) {
        await win.setAlwaysOnTop(false);
      }
    } catch {
      // ignore
    }
    onBack();
  }, [onBack, borderless, alwaysOnTop]);

  const quickAddBookmark = useCallback(() => {
    if (!onAddBookmark) return;
    const t = timePosRef.current;
    onAddBookmark(t, `书签 ${formatTime(t)}`);
    flashOsd(`已添加书签 ${formatTime(t)}`);
  }, [onAddBookmark, flashOsd]);

  const takeScreenshot = useCallback(async () => {
    try {
      const saved = await invoke<string>("player_screenshot");
      const name = saved.split(/[/\\]/).pop() ?? saved;
      flashOsd(`截图已保存：${name}`);
    } catch (e) {
      onError(String(e));
    }
  }, [flashOsd, onError]);

  const loadExternalSub = async () => {
    const picked = await open({
      multiple: false,
      filters: [{ name: "字幕文件", extensions: ["srt", "ass", "ssa", "vtt", "sub", "sup", "idx", "lrc"] }],
    });
    if (typeof picked === "string") {
      await call("player_add_subtitle", { path: picked });
      flashOsd("已加载外挂字幕");
    }
  };

  const loadExternalAudio = async () => {
    const picked = await open({
      multiple: false,
      filters: [{ name: "音频轨道", extensions: ["mp3", "aac", "flac", "mka", "ogg", "opus", "wav", "ac3", "dts", "m4a"] }],
    });
    if (typeof picked === "string") {
      await call("player_add_audio", { path: picked });
      flashOsd("已加载外部音轨");
    }
  };

  const updateSubStyle = async (patch: {
    font?: string;
    color?: string;
    borderSize?: number;
    backAlpha?: number;
  }) => {
    const st = await call<PlayerStatus>("player_set_sub_style", {
      font: patch.font ?? null,
      color: patch.color ?? null,
      borderSize: patch.borderSize ?? null,
      backAlpha: patch.backAlpha ?? null,
    });
    if (st) onStatusPatch(st);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (modalOpen) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;

      switch (e.key) {
        case " ":
          e.preventDefault();
          void togglePlay();
          break;
        case "ArrowLeft":
          e.preventDefault();
          void call("player_seek_relative", { delta: -seekStep });
          flashOsd(`快退 ${seekStep} 秒`);
          revealHud();
          break;
        case "ArrowRight":
          e.preventDefault();
          if (e.repeat) return;
          if (!rightHoldTimer.current && !rightHoldingRef.current) {
            prevSpeedRef.current = speedRef.current;
            rightHoldTimer.current = window.setTimeout(() => {
              rightHoldTimer.current = null;
              rightHoldingRef.current = true;
              setHoldBoost(true);
              void call("player_set_speed", { speed: 2.5 });
            }, 240);
          }
          break;
        case "b":
        case "B":
          e.preventDefault();
          quickAddBookmark();
          break;
        case "PageUp":
          if (status.chapters.length > 0) {
            e.preventDefault();
            void call("player_step_chapter", { delta: -1 });
            flashOsd("上一章节");
          }
          break;
        case "PageDown":
          if (status.chapters.length > 0) {
            e.preventDefault();
            void call("player_step_chapter", { delta: 1 });
            flashOsd("下一章节");
          }
          break;
        case "ArrowUp": {
          e.preventDefault();
          const v = Math.min(150, Math.round(status.volume + 5));
          void call("player_set_volume", { volume: v });
          flashOsd(`音量 ${v}%`);
          break;
        }
        case "ArrowDown": {
          e.preventDefault();
          const v = Math.max(0, Math.round(status.volume - 5));
          void call("player_set_volume", { volume: v });
          flashOsd(`音量 ${v}%`);
          break;
        }
        case "f":
        case "F":
          e.preventDefault();
          void toggleFullscreen();
          break;
        case "m":
        case "M":
          e.preventDefault();
          void call("player_set_muted", { muted: !status.muted });
          flashOsd(!status.muted ? "已静音" : "取消静音");
          break;
        case "[": {
          e.preventDefault();
          const next = Math.max(0.25, Number((status.speed - 0.25).toFixed(2)));
          void call("player_set_speed", { speed: next });
          flashOsd(`倍速 ${next}x`);
          break;
        }
        case "]": {
          e.preventDefault();
          const next = Math.min(4.0, Number((status.speed + 0.25).toFixed(2)));
          void call("player_set_speed", { speed: next });
          flashOsd(`倍速 ${next}x`);
          break;
        }
        case "Backspace":
          e.preventDefault();
          void call("player_set_speed", { speed: 1.0 });
          flashOsd("倍速 1.0x");
          break;
        case ",":
          e.preventDefault();
          void call("player_frame_step", { forward: false });
          flashOsd("上一帧");
          break;
        case ".":
          e.preventDefault();
          void call("player_frame_step", { forward: true });
          flashOsd("下一帧");
          break;
        case "z":
        case "Z": {
          e.preventDefault();
          const d = Number((status.subDelay - 0.2).toFixed(2));
          void call("player_set_sub_delay", { seconds: d });
          flashOsd(`字幕延迟 ${d >= 0 ? "+" : ""}${d}s`);
          break;
        }
        case "x":
        case "X": {
          e.preventDefault();
          const d = Number((status.subDelay + 0.2).toFixed(2));
          void call("player_set_sub_delay", { seconds: d });
          flashOsd(`字幕延迟 ${d >= 0 ? "+" : ""}${d}s`);
          break;
        }
        case "s":
        case "S":
          e.preventDefault();
          void takeScreenshot();
          break;
        case "Escape":
          e.preventDefault();
          if (popover) setPopover(null);
          else if (drawerOpen) setDrawerOpen(false);
          else if (fullscreen) void toggleFullscreen();
          else void handleBack();
          break;
      }
    };

    const endRightBoost = (doShortSeek: boolean) => {
      if (rightHoldTimer.current) {
        window.clearTimeout(rightHoldTimer.current);
        rightHoldTimer.current = null;
        if (doShortSeek) {
          void call("player_seek_relative", { delta: seekStep });
          flashOsd(`快进 ${seekStep} 秒`);
          revealHud();
        }
      } else if (rightHoldingRef.current) {
        rightHoldingRef.current = false;
        setHoldBoost(false);
        void call("player_set_speed", { speed: prevSpeedRef.current });
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") {
        endRightBoost(true);
      }
    };
    const onBlur = () => endRightBoost(false);

    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [
    togglePlay,
    toggleFullscreen,
    handleBack,
    takeScreenshot,
    quickAddBookmark,
    call,
    flashOsd,
    revealHud,
    seekStep,
    status.volume,
    status.muted,
    status.speed,
    status.subDelay,
    status.chapters.length,
    popover,
    drawerOpen,
    fullscreen,
    modalOpen,
  ]);

  const subTracks = useMemo(() => status.tracks.filter((t) => t.trackType === "sub"), [status.tracks]);
  const audioTracks = useMemo(() => status.tracks.filter((t) => t.trackType === "audio"), [status.tracks]);

  const duration = status.duration || 0;
  const position = draggingPos ?? status.timePos;
  const currentIdx = queue.findIndex((q) => q.path === videoPath);
  const resTag = resolutionBadge(status.info.width, status.info.height);
  const modeMeta = PLAY_MODE_META[playMode];

  const hoveredChapter = useMemo(() => {
    if (!hoverTime || status.chapters.length === 0) return null;
    let match = status.chapters[0];
    for (const ch of status.chapters) {
      if (ch.time <= hoverTime.time) match = ch;
      else break;
    }
    return match;
  }, [hoverTime, status.chapters]);

  const requestScrubThumb = useCallback(
    (timeSec: number) => {
      const bucket = Math.round(Math.max(0, timeSec) / 2) * 2;
      const key = `${videoPath}@${bucket}`;
      const cached = scrubCacheRef.current.get(key);
      if (cached) {
        setHoverThumb(cached);
        return;
      }
      if (scrubTimer.current) window.clearTimeout(scrubTimer.current);
      scrubTimer.current = window.setTimeout(() => {
        invoke<string | null>("get_scrub_preview", { videoPath, timestamp: bucket })
          .then((img) => {
            if (img) {
              scrubCacheRef.current.set(key, img);
              setHoverThumb(img);
            }
          })
          .catch(() => {});
      }, 95);
    },
    [videoPath],
  );

  const handleStageClick = () => {
    if (popover) {
      setPopover(null);
      return;
    }
    if (clickTimer.current) {
      window.clearTimeout(clickTimer.current);
      clickTimer.current = null;
      void toggleFullscreen();
    } else {
      clickTimer.current = window.setTimeout(() => {
        clickTimer.current = null;
        void togglePlay();
      }, 210);
    }
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (popover || drawerOpen) return;
    if (e.shiftKey) {
      const delta = e.deltaY < 0 ? 5 : -5;
      void call("player_seek_relative", { delta });
      flashOsd(delta > 0 ? "快进 5 秒" : "快退 5 秒");
    } else {
      const step = e.deltaY < 0 ? 4 : -4;
      const v = Math.max(0, Math.min(150, Math.round(status.volume + step)));
      void call("player_set_volume", { volume: v });
      flashOsd(`音量 ${v}%`);
    }
  };

  return (
    <div
      className={`player-overlay ${keepHud ? "hud-visible" : "hud-hidden"}`}
      onMouseMove={revealHud}
      onWheel={handleWheel}
    >
      <div className="player-stage" onClick={handleStageClick} />

      {osd && !holdBoost && <div className="osd-pill">{osd}</div>}
      {holdBoost && <div className="osd-pill boost-pill">⏩ 2.5x 长按倍速中</div>}

      {status.buffering && !playerError && (
        <div className="buffer-pill">
          <span className="spinner" />
          <span>正在加载缓冲…</span>
        </div>
      )}

      {playerError && (
        <div className="player-error-card">
          <Icon name="alert" size={24} />
          <strong>播放遇到异常</strong>
          <p>{playerError}</p>
          <div className="row-ops">
            <button className="primary small" onClick={onRetry}>
              重试加载
            </button>
            <button className="small" onClick={() => void handleBack()}>
              返回媒体库
            </button>
          </div>
        </div>
      )}

      {/* Top Floating Bar */}
      <header
        className="hud-top"
        data-tauri-drag-region
        onMouseEnter={() => setHoveringControls(true)}
        onMouseLeave={() => setHoveringControls(false)}
      >
        <div className="hud-top-left">
          <button className="hud-btn back-btn" onClick={() => void handleBack()} title="停止并返回媒体库 (Esc)">
            <Icon name="back" size={18} />
            <span>媒体库</span>
          </button>
          <div className="hud-title-wrap" data-tauri-drag-region>
            <h1 title={videoTitle} data-tauri-drag-region>{videoTitle}</h1>
            <div className="hud-meta-line">
              {videoCategory && <span>{videoCategory}</span>}
              {resTag && <span className="hud-badge">{resTag}</span>}
              {status.info.videoCodec && <span className="hud-badge">{status.info.videoCodec.toUpperCase()}</span>}
              {status.info.hwdecCurrent && status.info.hwdecCurrent !== "no" && (
                <span className="hud-badge accent">HW</span>
              )}
            </div>
          </div>
        </div>

        <div className="hud-top-right">
          {onAddBookmark && (
            <button
              className="hud-icon"
              onClick={quickAddBookmark}
              title="在当前时间添加书签 (B)"
            >
              <Icon name="bookmark" size={16} />
            </button>
          )}
          <button
            className="hud-icon"
            onClick={onOpenReview}
            title="评分、记录台词与当前精彩片段"
          >
            <Icon name="star" size={16} />
          </button>
          <button
            className={`hud-icon ${alwaysOnTop ? "active" : ""}`}
            onClick={() => void toggleAlwaysOnTop()}
            title={alwaysOnTop ? "取消窗口置顶" : "窗口置顶（画中画）"}
          >
            <Icon name="pin" size={16} />
          </button>
          <button
            className={`hud-icon ${borderless ? "active" : ""}`}
            onClick={() => void toggleBorderless()}
            title={borderless ? "恢复窗口标题栏" : "无边框小窗模式"}
          >
            <Icon name="frame" size={16} />
          </button>
          <button
            className={`hud-icon ${infoOpen ? "active" : ""}`}
            onClick={() => setInfoOpen((v) => !v)}
            title="媒体技术信息"
          >
            <Icon name="info" size={17} />
          </button>
          <button className="hud-icon" onClick={() => void takeScreenshot()} title="截图 (S)">
            <Icon name="camera" size={17} />
          </button>
          {(queue.length > 1 || status.chapters.length > 0 || bookmarks.length > 0 || !!onAddBookmark) && (
            <button
              className={`hud-btn ${drawerOpen ? "active" : ""}`}
              onClick={() => {
                if (!drawerOpen) {
                  if (queue.length > 1) setDrawerTab("queue");
                  else if (status.chapters.length > 0) setDrawerTab("chapters");
                  else setDrawerTab("bookmarks");
                }
                setDrawerOpen((v) => !v);
              }}
              title="播放队列 / 章节 / 视频书签"
            >
              <Icon name="playlist" size={16} />
              <span>
                {queue.length > 1
                  ? `队列 ${currentIdx >= 0 ? `${currentIdx + 1}/${queue.length}` : queue.length}`
                  : status.chapters.length > 0
                    ? `章节 (${status.chapters.length})`
                    : `书签 (${bookmarks.length})`}
              </span>
            </button>
          )}
        </div>
      </header>

      {/* Technical Info Floating Card */}
      {infoOpen && (
        <div
          className="info-card"
          onMouseEnter={() => setHoveringControls(true)}
          onMouseLeave={() => setHoveringControls(false)}
        >
          <div className="popover-head">
            <strong>播放信息</strong>
            <button className="mini-x" onClick={() => setInfoOpen(false)}>
              <Icon name="close" size={13} />
            </button>
          </div>
          <dl>
            <dt>分辨率</dt>
            <dd>
              {status.info.width && status.info.height
                ? `${status.info.width} × ${status.info.height}`
                : "—"}
            </dd>
            <dt>帧率</dt>
            <dd>{status.info.fps ? `${status.info.fps.toFixed(2)} fps` : "—"}</dd>
            <dt>视频编码</dt>
            <dd>{status.info.videoCodec || "—"}</dd>
            <dt>音频编码</dt>
            <dd>{status.info.audioCodec || "—"}</dd>
            <dt>硬件解码</dt>
            <dd>{status.info.hwdecCurrent || "软件解码"}</dd>
            <dt>文件路径</dt>
            <dd className="mono" title={videoPath}>{videoPath}</dd>
          </dl>
        </div>
      )}

      {/* Collapsible Queue / Chapters / Bookmarks Drawer */}
      {drawerOpen && (
        <aside
          className="queue-drawer"
          onMouseEnter={() => setHoveringControls(true)}
          onMouseLeave={() => setHoveringControls(false)}
        >
          <div className="popover-head">
            <div className="drawer-tabs">
              {queue.length > 1 && (
                <button
                  className={drawerTab === "queue" ? "active" : ""}
                  onClick={() => setDrawerTab("queue")}
                >
                  队列 {queue.length}
                </button>
              )}
              {status.chapters.length > 0 && (
                <button
                  className={drawerTab === "chapters" ? "active" : ""}
                  onClick={() => setDrawerTab("chapters")}
                >
                  章节 {status.chapters.length}
                </button>
              )}
              <button
                className={drawerTab === "bookmarks" ? "active" : ""}
                onClick={() => setDrawerTab("bookmarks")}
              >
                书签 {bookmarks.length}
              </button>
            </div>
            <button className="mini-x" onClick={() => setDrawerOpen(false)}>
              <Icon name="close" size={14} />
            </button>
          </div>

          {drawerTab === "queue" && (
            <ul>
              {queue.map((item, idx) => {
                const active = item.path === videoPath;
                const name = displayTitle(item);
                return (
                  <li
                    key={item.path}
                    className={active ? "active" : ""}
                    onClick={() => onPlayQueueItem(item)}
                  >
                    <span className="q-idx">{active ? "▶" : idx + 1}</span>
                    <div className="q-info">
                      <span title={name}>{name}</span>
                      <small>{item.duration > 0 ? formatTime(item.duration) : item.ext}</small>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {drawerTab === "chapters" && (
            <ul>
              {status.chapters.map((ch, idx) => {
                const nextT = status.chapters[idx + 1]?.time ?? Infinity;
                const active = status.timePos >= ch.time && status.timePos < nextT;
                return (
                  <li
                    key={`${ch.time}-${idx}`}
                    className={active ? "active" : ""}
                    onClick={() => {
                      void call("player_seek", { position: ch.time });
                      flashOsd(`跳转章节：${ch.title}`);
                    }}
                  >
                    <span className="q-idx">{active ? "▶" : idx + 1}</span>
                    <div className="q-info">
                      <span title={ch.title}>{ch.title}</span>
                      <small>{formatTime(ch.time)}</small>
                    </div>
                  </li>
                );
              })}
              {status.chapters.length === 0 && (
                <div className="pop-empty">当前视频不包含内嵌章节</div>
              )}
            </ul>
          )}

          {drawerTab === "bookmarks" && (
            <div className="bm-drawer-body">
              {onAddBookmark && (
                <div className="bm-add-row">
                  <input
                    value={bmLabelDraft}
                    onChange={(e) => setBmLabelDraft(e.target.value)}
                    placeholder={`在 ${formatTime(status.timePos)} 标记书签…`}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        onAddBookmark(status.timePos, bmLabelDraft.trim() || `书签 ${formatTime(status.timePos)}`);
                        setBmLabelDraft("");
                        flashOsd("已保存书签");
                      }
                    }}
                  />
                  <button
                    className="primary small"
                    onClick={() => {
                      onAddBookmark(status.timePos, bmLabelDraft.trim() || `书签 ${formatTime(status.timePos)}`);
                      setBmLabelDraft("");
                      flashOsd("已保存书签");
                    }}
                  >
                    标记
                  </button>
                </div>
              )}
              <ul>
                {bookmarks.map((bm) => (
                  <li
                    key={bm.id}
                    onClick={() => {
                      void call("player_seek", { position: bm.timePos });
                      flashOsd(`跳转书签：${formatTime(bm.timePos)}`);
                    }}
                  >
                    <span className="q-idx">
                      <Icon name="bookmark" size={12} />
                    </span>
                    <div className="q-info">
                      <span title={bm.label}>{bm.label || "未命名书签"}</span>
                      <small>{formatTime(bm.timePos)}</small>
                    </div>
                    {onDeleteBookmark && (
                      <button
                        className="bm-del-btn"
                        title="删除书签"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteBookmark(bm.id);
                        }}
                      >
                        <Icon name="close" size={12} />
                      </button>
                    )}
                  </li>
                ))}
                {bookmarks.length === 0 && (
                  <div className="pop-empty">暂无书签，播放中按 B 键或点击上方标记即可快速记录精彩时间点</div>
                )}
              </ul>
            </div>
          )}
        </aside>
      )}

      {/* Bottom Floating Glass Control Bar */}
      <footer
        className="hud-bottom"
        onMouseEnter={() => setHoveringControls(true)}
        onMouseLeave={() => setHoveringControls(false)}
      >
        {popover === "sub" && (
          <div className="hud-popover sub-popover">
            <div className="popover-head">
              <strong>字幕中心</strong>
              <button className="primary small" onClick={() => void loadExternalSub()}>
                + 加载外挂字幕
              </button>
            </div>

            <div className="pop-section">
              <label className="pop-label">主字幕轨道（自动记忆选择）</label>
              <div className="track-list">
                <button
                  className={`track-option ${status.sid === "no" ? "active" : ""}`}
                  onClick={() => {
                    void call("player_set_sid", { sid: "no" });
                    flashOsd("已关闭字幕");
                  }}
                >
                  <span>关闭字幕</span>
                  {status.sid === "no" && <Icon name="check" size={14} />}
                </button>
                {subTracks.map((t) => {
                  const sel = status.sid === String(t.id) || (status.sid === "auto" && t.selected);
                  return (
                    <div key={t.id} className="track-row-wrap">
                      <button
                        className={`track-option ${sel ? "active" : ""}`}
                        onClick={() => {
                          void call("player_set_sid", { sid: String(t.id) });
                          flashOsd(`主字幕：#${t.id}`);
                        }}
                      >
                        <span>{trackDisplayName(t)}</span>
                        {sel && <Icon name="check" size={14} />}
                      </button>
                      {t.external && (
                        <button
                          className="unload-btn"
                          title="卸载此外部字幕"
                          onClick={() => {
                            void call("player_remove_subtitle", { sid: t.id });
                            flashOsd("已卸载外部字幕");
                          }}
                        >
                          <Icon name="close" size={12} />
                        </button>
                      )}
                    </div>
                  );
                })}
                {subTracks.length === 0 && (
                  <div className="pop-empty">未检测到字幕，可点击右上角加载或直接拖入字幕文件。</div>
                )}
              </div>
            </div>

            {subTracks.length > 1 && (
              <div className="pop-section">
                <label className="pop-label">副字幕（双语同时显示）</label>
                <select
                  className="pop-select"
                  value={status.secondarySid}
                  onChange={(e) => {
                    void call("player_set_secondary_sid", { sid: e.target.value });
                    flashOsd(e.target.value === "no" ? "已关闭副字幕" : `双语副字幕：#${e.target.value}`);
                  }}
                >
                  <option value="no">关闭双语副字幕</option>
                  {subTracks.map((t) => (
                    <option key={t.id} value={String(t.id)}>
                      {trackDisplayName(t)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="pop-section">
              <label className="pop-label">
                时间轴偏移：<span>{status.subDelay >= 0 ? "+" : ""}{status.subDelay.toFixed(1)}s</span>
              </label>
              <div className="delay-row">
                {[-0.5, -0.1, 0, 0.1, 0.5].map((delta) => (
                  <button
                    key={delta}
                    onClick={() => {
                      const next = delta === 0 ? 0 : Number((status.subDelay + delta).toFixed(2));
                      void call("player_set_sub_delay", { seconds: next });
                    }}
                  >
                    {delta === 0 ? "归零" : `${delta > 0 ? "+" : ""}${delta}s`}
                  </button>
                ))}
              </div>
            </div>

            <div className="pop-grid-2">
              <div>
                <label className="pop-label">
                  字号：<span>{Math.round(status.subScale * 100)}%</span>
                </label>
                <input
                  type="range"
                  min={0.5}
                  max={2.0}
                  step={0.05}
                  value={status.subScale}
                  style={sliderFill(status.subScale, 0.5, 2.0)}
                  onChange={(e) => void call("player_set_sub_scale", { scale: Number(e.target.value) })}
                />
              </div>
              <div>
                <label className="pop-label">
                  位置：<span>{status.subPos}%</span>
                </label>
                <input
                  type="range"
                  min={60}
                  max={100}
                  step={1}
                  value={status.subPos}
                  style={sliderFill(status.subPos, 60, 100)}
                  onChange={(e) => void call("player_set_sub_pos", { pos: Number(e.target.value) })}
                />
              </div>
            </div>

            <div className="pop-grid-2">
              <div>
                <label className="pop-label">
                  描边：<span>{status.subBorderSize.toFixed(1)}</span>
                </label>
                <input
                  type="range"
                  min={0}
                  max={5}
                  step={0.2}
                  value={status.subBorderSize}
                  style={sliderFill(status.subBorderSize, 0, 5)}
                  onChange={(e) => void updateSubStyle({ borderSize: Number(e.target.value) })}
                />
              </div>
              <div>
                <label className="pop-label">
                  背景遮罩：<span>{Math.round(status.subBackAlpha * 100)}%</span>
                </label>
                <input
                  type="range"
                  min={0}
                  max={0.85}
                  step={0.05}
                  value={status.subBackAlpha}
                  style={sliderFill(status.subBackAlpha, 0, 0.85)}
                  onChange={(e) => void updateSubStyle({ backAlpha: Number(e.target.value) })}
                />
              </div>
            </div>

            <div className="pop-section">
              <label className="pop-label">字幕颜色与字体</label>
              <div className="color-swatches">
                {SUB_COLORS.map((hex) => (
                  <button
                    key={hex}
                    className={`swatch ${status.subColor.toUpperCase() === hex ? "active" : ""}`}
                    style={{ background: hex }}
                    onClick={() => void updateSubStyle({ color: hex })}
                    title={hex}
                  />
                ))}
                <input
                  type="color"
                  className="swatch-picker"
                  value={status.subColor.slice(0, 7)}
                  onChange={(e) => void updateSubStyle({ color: e.target.value })}
                  title="自定义颜色"
                />
                <input
                  className="font-input"
                  value={fontDraft}
                  placeholder="字体（如 PingFang SC）"
                  onChange={(e) => setFontDraft(e.target.value)}
                  onBlur={() => void updateSubStyle({ font: fontDraft })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void updateSubStyle({ font: fontDraft });
                  }}
                />
              </div>
            </div>

            <div className="pop-section">
              <label className="pop-label">字符编码（解决外挂字幕乱码）</label>
              <select
                className="pop-select"
                value={status.subCodepage}
                onChange={async (e) => {
                  const st = await call<PlayerStatus>("player_set_sub_codepage", {
                    codepage: e.target.value,
                  });
                  if (st) onStatusPatch(st);
                  flashOsd(`字幕编码：${e.target.value}`);
                }}
              >
                <option value="auto">自动检测</option>
                <option value="utf-8">UTF-8</option>
                <option value="gb18030">简体中文 (GB18030/GBK)</option>
                <option value="big5">繁体中文 (Big5)</option>
                <option value="shift_jis">日文 (Shift-JIS)</option>
              </select>
            </div>

            <div className="pop-row-between">
              <span title="覆盖 ASS/SSA 特效字幕自带的字体、字号和颜色，统一按上方样式渲染">
                强制覆盖 ASS 字幕原样式
              </span>
              <input
                type="checkbox"
                className="switch"
                checked={status.subAssOverride}
                onChange={async (e) => {
                  const st = await call<PlayerStatus>("player_set_sub_ass_override", {
                    force: e.target.checked,
                  });
                  if (st) onStatusPatch(st);
                  flashOsd(e.target.checked ? "已强制覆盖 ASS 样式" : "已恢复 ASS 原样式");
                }}
              />
            </div>
          </div>
        )}

        {popover === "audio" && (
          <div className="hud-popover">
            <div className="popover-head">
              <strong>音轨与音频</strong>
              <button className="primary small" onClick={() => void loadExternalAudio()}>
                + 加载外部音轨
              </button>
            </div>
            <div className="pop-section">
              <label className="pop-label">音轨选择（自动记忆偏好）</label>
              <div className="track-list">
                {audioTracks.map((t) => {
                  const sel = status.aid === String(t.id) || (status.aid === "auto" && t.selected);
                  return (
                    <button
                      key={t.id}
                      className={`track-option ${sel ? "active" : ""}`}
                      onClick={() => {
                        void call("player_set_aid", { aid: String(t.id) });
                        flashOsd(`音轨：#${t.id}`);
                      }}
                    >
                      <span>{trackDisplayName(t)}</span>
                      {sel && <Icon name="check" size={14} />}
                    </button>
                  );
                })}
                {audioTracks.length === 0 && <div className="pop-empty">无可用音轨</div>}
              </div>
            </div>
            <div className="pop-section">
              <label className="pop-label">
                音频同步延迟：<span>{status.audioDelay >= 0 ? "+" : ""}{status.audioDelay.toFixed(2)}s</span>
              </label>
              <div className="delay-row">
                {[-0.2, -0.05, 0, 0.05, 0.2].map((delta) => (
                  <button
                    key={delta}
                    onClick={() => {
                      const next = delta === 0 ? 0 : Number((status.audioDelay + delta).toFixed(2));
                      void call("player_set_audio_delay", { seconds: next });
                    }}
                  >
                    {delta === 0 ? "归零" : `${delta > 0 ? "+" : ""}${delta}s`}
                  </button>
                ))}
              </div>
            </div>
            <div className="pop-section">
              <label className="pop-label">
                音量增益：<span>{Math.round(status.volume)}%</span>
              </label>
              <input
                type="range"
                min={0}
                max={150}
                step={1}
                value={status.volume}
                style={sliderFill(status.volume, 0, 150)}
                onChange={(e) => void call("player_set_volume", { volume: Number(e.target.value) })}
              />
            </div>
          </div>
        )}

        {popover === "speed" && (
          <div className="hud-popover speed-popover">
            <div className="popover-head">
              <strong>播放倍速</strong>
            </div>
            <div className="speed-grid">
              {SPEEDS.map((sp) => (
                <button
                  key={sp}
                  className={Math.abs(status.speed - sp) < 0.01 ? "active" : ""}
                  onClick={() => {
                    void call("player_set_speed", { speed: sp });
                    flashOsd(`倍速 ${sp}x`);
                    setPopover(null);
                  }}
                >
                  {sp}x
                </button>
              ))}
            </div>
          </div>
        )}

        {popover === "video" && (
          <div className="hud-popover video-popover">
            <div className="popover-head">
              <strong>画面与工具</strong>
              <button
                className="mini-btn"
                onClick={async () => {
                  void call("player_set_video_eq", { prop: "brightness", value: 0 });
                  void call("player_set_video_eq", { prop: "contrast", value: 0 });
                  void call("player_set_video_eq", { prop: "saturation", value: 0 });
                  void call("player_set_video_eq", { prop: "gamma", value: 0 });
                  void call("player_set_aspect", { aspect: "-1" });
                  void call("player_set_rotate", { degrees: 0 });
                  const s1 = await call<PlayerStatus>("player_set_fill_mode", { mode: "fit" });
                  if (s1) onStatusPatch(s1);
                  const s2 = await call<PlayerStatus>("player_set_flip", { hflip: false, vflip: false });
                  if (s2) onStatusPatch(s2);
                  flashOsd("已重置全部画面参数");
                }}
              >
                全部重置
              </button>
            </div>

            <div className="pop-section">
              <label className="pop-label">画面比例</label>
              <div className="pill-row">
                {ASPECTS.map(([val, label]) => (
                  <button
                    key={val}
                    className={status.aspect === val ? "active" : ""}
                    onClick={() => void call("player_set_aspect", { aspect: val })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="pop-section">
              <label className="pop-label">窗口填充模式</label>
              <div className="pill-row">
                {FILL_MODES.map(([val, label]) => (
                  <button
                    key={val}
                    className={status.fillMode === val ? "active" : ""}
                    onClick={async () => {
                      const st = await call<PlayerStatus>("player_set_fill_mode", { mode: val });
                      if (st) onStatusPatch(st);
                      flashOsd(`画面模式：${label}`);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="pop-section">
              <label className="pop-label">旋转与镜像翻转</label>
              <div className="pill-row">
                {[0, 90, 180, 270].map((deg) => (
                  <button
                    key={deg}
                    className={status.rotate === deg ? "active" : ""}
                    onClick={() => void call("player_set_rotate", { degrees: deg })}
                  >
                    {deg}°
                  </button>
                ))}
                <button
                  className={status.hflip ? "active" : ""}
                  title="水平翻转"
                  onClick={async () => {
                    const st = await call<PlayerStatus>("player_set_flip", {
                      hflip: !status.hflip,
                      vflip: status.vflip,
                    });
                    if (st) onStatusPatch(st);
                  }}
                >
                  <Icon name="flipH" size={14} />
                </button>
                <button
                  className={status.vflip ? "active" : ""}
                  title="垂直翻转"
                  onClick={async () => {
                    const st = await call<PlayerStatus>("player_set_flip", {
                      hflip: status.hflip,
                      vflip: !status.vflip,
                    });
                    if (st) onStatusPatch(st);
                  }}
                >
                  <Icon name="flipV" size={14} />
                </button>
              </div>
            </div>

            <div className="pop-section">
              <label className="pop-label">逐帧步进（快捷键 , / .）</label>
              <div className="pill-row">
                <button onClick={() => void call("player_frame_step", { forward: false })}>
                  <Icon name="stepBack" size={13} /> 上一帧
                </button>
                <button onClick={() => void call("player_frame_step", { forward: true })}>
                  下一帧 <Icon name="stepForward" size={13} />
                </button>
              </div>
            </div>

            <div className="pop-section">
              <label className="pop-label">
                A-B 片段循环
                {status.abLoopA !== null && (
                  <span>
                    {" "}
                    A:{formatTime(status.abLoopA)}
                    {status.abLoopB !== null ? ` → B:${formatTime(status.abLoopB)}` : ""}
                  </span>
                )}
              </label>
              <div className="pill-row">
                <button
                  onClick={() => {
                    void call("player_set_ab_loop", { point: "a", value: status.timePos });
                    flashOsd(`循环起点 A (${formatTime(status.timePos)})`);
                  }}
                >
                  设为 A
                </button>
                <button
                  onClick={() => {
                    void call("player_set_ab_loop", { point: "b", value: status.timePos });
                    flashOsd(`循环终点 B (${formatTime(status.timePos)})`);
                  }}
                >
                  设为 B
                </button>
                <button
                  onClick={() => {
                    void call("player_set_ab_loop", { point: "a", value: null });
                    void call("player_set_ab_loop", { point: "b", value: null });
                    flashOsd("已清除 A-B 循环");
                  }}
                >
                  清除
                </button>
              </div>
            </div>

            <div className="pop-section eq-sliders">
              {(
                [
                  ["brightness", "亮度", status.brightness],
                  ["contrast", "对比度", status.contrast],
                  ["saturation", "饱和度", status.saturation],
                  ["gamma", "伽马", status.gamma],
                ] as const
              ).map(([key, label, val]) => (
                <div key={key} className="eq-row">
                  <span>{label}</span>
                  <input
                    type="range"
                    min={-50}
                    max={50}
                    step={1}
                    value={val}
                    style={sliderFill(val, -50, 50)}
                    onChange={(e) => void call("player_set_video_eq", { prop: key, value: Number(e.target.value) })}
                  />
                  <small>{val}</small>
                </div>
              ))}
            </div>

            <div className="pop-row-between">
              <span>硬件解码加速</span>
              <input
                type="checkbox"
                className="switch"
                checked={hwdec}
                onChange={(e) => onToggleHwdec(e.target.checked)}
              />
            </div>
          </div>
        )}

        {/* Row 1: Time + Full-Width Scrubber + Duration */}
        <div className="scrubber-row">
          <span className="scrub-time">{formatTime(position)}</span>
          <div
            className="scrubber-wrap"
            onMouseMove={(e) => {
              if (duration <= 0) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const x = e.clientX - rect.left;
              const ratio = Math.max(0, Math.min(1, x / rect.width));
              const t = ratio * duration;
              setHoverTime({ x, width: rect.width, time: t });
              requestScrubThumb(t);
            }}
            onMouseLeave={() => {
              setHoverTime(null);
              if (scrubTimer.current) window.clearTimeout(scrubTimer.current);
            }}
          >
            {hoverTime && duration > 0 && (
              <div
                className={`scrub-tooltip ${hoverThumb ? "has-thumb" : ""}`}
                style={{
                  left: `${Math.max(88, Math.min(hoverTime.width - 88, hoverTime.x))}px`,
                }}
              >
                {hoverThumb && <img src={hoverThumb} alt="" className="scrub-preview-img" />}
                <div className="scrub-preview-meta">
                  <strong>{formatTime(hoverTime.time)}</strong>
                  {hoveredChapter && <span title={hoveredChapter.title}>{hoveredChapter.title}</span>}
                </div>
              </div>
            )}
            {status.chapters.map((ch, idx) =>
              ch.time > 0 && duration > 0 ? (
                <span
                  key={`ch-${idx}`}
                  className="chapter-tick"
                  style={{ left: `${Math.min(100, (ch.time / duration) * 100)}%` }}
                  title={`${ch.title} (${formatTime(ch.time)})`}
                />
              ) : null,
            )}
            {bookmarks.map((bm) =>
              duration > 0 ? (
                <span
                  key={`bm-${bm.id}`}
                  className="bookmark-tick"
                  style={{ left: `${Math.min(100, (bm.timePos / duration) * 100)}%` }}
                  title={`书签：${bm.label} (${formatTime(bm.timePos)})`}
                />
              ) : null,
            )}
            {status.abLoopA !== null && duration > 0 && (
              <span
                className="ab-marker"
                style={{ left: `${(status.abLoopA / duration) * 100}%` }}
                title={`A: ${formatTime(status.abLoopA)}`}
              />
            )}
            {status.abLoopB !== null && duration > 0 && (
              <span
                className="ab-marker b"
                style={{ left: `${(status.abLoopB / duration) * 100}%` }}
                title={`B: ${formatTime(status.abLoopB)}`}
              />
            )}
            <input
              type="range"
              className="scrubber"
              min={0}
              max={duration || 1}
              step={0.1}
              value={Math.min(position, duration || 1)}
              style={sliderFill(position, 0, duration || 1)}
              onChange={(e) => setDraggingPos(Number(e.target.value))}
              onPointerUp={() => {
                if (draggingPos !== null) {
                  void call("player_seek", { position: draggingPos });
                  setDraggingPos(null);
                }
              }}
              onKeyUp={() => {
                if (draggingPos !== null) {
                  void call("player_seek", { position: draggingPos });
                  setDraggingPos(null);
                }
              }}
            />
          </div>
          <span className="scrub-time total">{formatTime(duration)}</span>
        </div>

        {/* Row 2: 3-Zone Cinema Controls (Left: Sound | Center: Transport | Right: Tools & Fullscreen) */}
        <div className="hud-controls">
          <div className="hud-group left">
            <div className="volume-box">
              <button
                className="hud-ghost-icon"
                onClick={() => void call("player_set_muted", { muted: !status.muted })}
                title="静音 (M)"
              >
                <Icon name={status.muted || status.volume <= 0 ? "mute" : "volume"} size={17} />
              </button>
              <input
                type="range"
                min={0}
                max={150}
                step={1}
                value={status.muted ? 0 : status.volume}
                style={sliderFill(status.muted ? 0 : status.volume, 0, 150)}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (status.muted && v > 0) void call("player_set_muted", { muted: false });
                  void call("player_set_volume", { volume: v });
                }}
              />
            </div>

            {queue.length > 1 && (
              <button
                className="hud-ghost-icon"
                onClick={() => {
                  onCyclePlayMode();
                  flashOsd(`播放模式：${modeMeta.label}`);
                }}
                title={`当前：${modeMeta.label}（点击切换）`}
              >
                <Icon name={modeMeta.icon} size={16} />
              </button>
            )}
          </div>

          <div className="hud-group center">
            {queue.length > 1 && (
              <button className="hud-ghost-icon" onClick={() => onStepQueue(-1)} title="上一个视频">
                <Icon name="prev" size={19} />
              </button>
            )}
            <button
              className="hud-ghost-icon"
              onClick={() => {
                void call("player_seek_relative", { delta: -seekStep });
                flashOsd(`快退 ${seekStep} 秒`);
              }}
              title={`快退 ${seekStep} 秒 (←)`}
            >
              <Icon name="rewind" size={18} />
            </button>
            <button className="hud-play" onClick={() => void togglePlay()} title="播放 / 暂停 (空格)">
              <Icon name={status.paused ? "play" : "pause"} size={21} />
            </button>
            <button
              className="hud-ghost-icon"
              onClick={() => {
                void call("player_seek_relative", { delta: seekStep });
                flashOsd(`快进 ${seekStep} 秒`);
              }}
              title={`快进 ${seekStep} 秒 (→)`}
            >
              <Icon name="forward" size={18} />
            </button>
            {queue.length > 1 && (
              <button className="hud-ghost-icon" onClick={() => onStepQueue(1)} title="下一个视频">
                <Icon name="next" size={19} />
              </button>
            )}
          </div>

          <div className="hud-group right">
            <button
              className={`hud-ghost-pill ${popover === "speed" || status.speed !== 1 ? "active" : ""}`}
              onClick={() => setPopover((p) => (p === "speed" ? null : "speed"))}
              title="播放倍速 ([ / ])"
            >
              {status.speed}x
            </button>

            <button
              className={`hud-ghost-pill ${popover === "sub" ? "active" : ""}`}
              onClick={() => setPopover((p) => (p === "sub" ? null : "sub"))}
              title="字幕中心与样式"
            >
              <Icon name="subtitle" size={15} />
              <span>字幕</span>
            </button>

            <button
              className={`hud-ghost-pill ${popover === "audio" ? "active" : ""}`}
              onClick={() => setPopover((p) => (p === "audio" ? null : "audio"))}
              title="音轨与外挂音频"
            >
              <Icon name="audio" size={15} />
              <span>音轨</span>
            </button>

            <button
              className={`hud-ghost-pill ${popover === "video" || status.abLoopA !== null ? "active" : ""}`}
              onClick={() => setPopover((p) => (p === "video" ? null : "video"))}
              title="画面比例、填充、旋转翻转、A-B循环、逐帧"
            >
              <Icon name="sliders" size={15} />
              <span>画面</span>
            </button>

            <button
              className="hud-ghost-icon"
              onClick={() => void toggleFullscreen()}
              title="全屏切换 (F)"
            >
              <Icon name={fullscreen ? "exitFullscreen" : "fullscreen"} size={17} />
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
