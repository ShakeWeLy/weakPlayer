import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { displayTitle, formatTime } from "../format";
import Icon from "../icons";
import type { PlayerStatus, VideoItem } from "../types";

type WallLayout = "1x2" | "2x2" | "2x3" | "3x3";

const LAYOUT_META: Record<WallLayout, { label: string; cols: number; rows: number; count: number }> = {
  "1x2": { label: "2 分屏", cols: 2, rows: 1, count: 2 },
  "2x2": { label: "4 分屏 (2×2)", cols: 2, rows: 2, count: 4 },
  "2x3": { label: "6 分屏 (2×3)", cols: 3, rows: 2, count: 6 },
  "3x3": { label: "9 分屏 (3×3)", cols: 3, rows: 3, count: 9 },
};

const VIDEO_EXTS = [
  "mp4", "mkv", "ts", "m2ts", "mts", "avi", "mov", "flv", "webm", "wmv",
  "mpg", "mpeg", "vob", "m4v", "rmvb", "3gp", "ogv",
];

interface Props {
  videos: VideoItem[];
  stagedPaths: string[];
  onSetStagedPaths: (next: string[] | ((prev: string[]) => string[])) => void;
  onPopout: (path: string, title: string) => void;
  onToast?: (msg: string) => void;
  onError: (msg: string) => void;
}

export default function MonitorWallView({
  videos,
  stagedPaths,
  onSetStagedPaths,
  onPopout,
  onToast,
  onError,
}: Props) {
  const [layout, setLayout] = useState<WallLayout>(() => {
    const n = stagedPaths.length;
    if (n > 6) return "3x3";
    if (n > 4) return "2x3";
    if (n === 2) return "1x2";
    return "2x2";
  });
  // Tracks which slots are currently LIVE (playing in libmpv) vs staged (待播放)
  const [liveSlots, setLiveSlots] = useState<Record<string, { path: string; muted: boolean }>>({});
  const [statuses, setStatuses] = useState<Record<string, PlayerStatus>>({});
  const [zoomSlot, setZoomSlot] = useState<string | null>(null);
  const [pickerIdx, setPickerIdx] = useState<number | null>(null);
  const [pickerSearch, setPickerSearch] = useState("");
  const [allMuted, setAllMuted] = useState(false);

  const cellRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const videoMap = useMemo(() => new Map(videos.map((v) => [v.path, v])), [videos]);
  const meta = LAYOUT_META[layout];
  const slotIds = Array.from({ length: meta.count }, (_, i) => `wall-${i}`);

  useEffect(() => {
    document.documentElement.classList.add("wall-active");
    document.body.classList.add("wall-active");
    return () => {
      document.documentElement.classList.remove("wall-active");
      document.body.classList.remove("wall-active");
      void invoke("wall_close_all").catch(() => {});
    };
  }, []);

  useEffect(() => {
    const sub = listen<{ slotId: string; status: PlayerStatus }>("wall-status", (e) => {
      setStatuses((prev) => ({ ...prev, [e.payload.slotId]: e.payload.status }));
    });
    return () => void sub.then((off) => off());
  }, []);

  const syncAllRects = useCallback(() => {
    for (const sid of Object.keys(liveSlots)) {
      const visibleInLayout = slotIds.includes(sid) && (!zoomSlot || zoomSlot === sid) && pickerIdx === null;
      const el = cellRefs.current[sid];
      if (!el || !visibleInLayout) {
        void invoke("wall_set_rect", { slotId: sid, x: 0, y: 0, w: 1, h: 1, visible: false }).catch(() => {});
        continue;
      }
      const rect = el.getBoundingClientRect();
      void invoke("wall_set_rect", {
        slotId: sid,
        x: rect.left,
        y: rect.top,
        w: rect.width,
        h: rect.height,
        visible: rect.width > 10 && rect.height > 10,
      }).catch(() => {});
    }
  }, [liveSlots, slotIds, zoomSlot, pickerIdx]);

  useLayoutEffect(() => {
    const id = requestAnimationFrame(syncAllRects);
    const onResize = () => requestAnimationFrame(syncAllRects);
    window.addEventListener("resize", onResize);
    const ro = new ResizeObserver(() => requestAnimationFrame(syncAllRects));
    Object.values(cellRefs.current).forEach((el) => {
      if (el) ro.observe(el);
    });
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener("resize", onResize);
      ro.disconnect();
    };
  }, [syncAllRects, layout, zoomSlot, pickerIdx]);

  const startSlot = useCallback(
    async (slotId: string, path: string, muted: boolean) => {
      setLiveSlots((prev) => ({ ...prev, [slotId]: { path, muted } }));
      await new Promise((r) => requestAnimationFrame(r));
      const el = cellRefs.current[slotId];
      const rect = el?.getBoundingClientRect() ?? { left: 260, top: 80, width: 400, height: 240 };
      try {
        const st = await invoke<PlayerStatus>("wall_load_slot", {
          slotId,
          path,
          muted,
          x: rect.left,
          y: rect.top,
          w: rect.width,
          h: rect.height,
        });
        setStatuses((prev) => ({ ...prev, [slotId]: st }));
      } catch (e) {
        onError(String(e));
      }
    },
    [onError],
  );

  const stopSlotBackToStaged = async (slotId: string) => {
    await invoke("wall_close_slot", { slotId }).catch(() => {});
    setLiveSlots((prev) => {
      const next = { ...prev };
      delete next[slotId];
      return next;
    });
    setStatuses((prev) => {
      const next = { ...prev };
      delete next[slotId];
      return next;
    });
    if (zoomSlot === slotId) setZoomSlot(null);
  };

  const removeSlotCompletely = async (idx: number, slotId: string) => {
    await stopSlotBackToStaged(slotId);
    onSetStagedPaths((prev) => prev.filter((_, i) => i !== idx));
  };

  const startAllStaged = async () => {
    let hasUnmuted = Object.values(liveSlots).some((s) => !s.muted);
    for (let i = 0; i < meta.count; i++) {
      const path = stagedPaths[i];
      const sid = `wall-${i}`;
      if (!path) continue;
      if (liveSlots[sid]?.path === path) {
        await invoke("wall_set_paused_all", { paused: false }).catch(() => {});
        continue;
      }
      const shouldMute = hasUnmuted;
      hasUnmuted = true;
      await startSlot(sid, path, shouldMute);
    }
  };

  const stopAllToStaged = async () => {
    await invoke("wall_close_all").catch(() => {});
    setLiveSlots({});
    setStatuses({});
    setZoomSlot(null);
  };

  const clearAll = async () => {
    await stopAllToStaged();
    onSetStagedPaths([]);
  };

  const autoFillStaged = () => {
    if (videos.length === 0) return;
    onSetStagedPaths((prev) => {
      const set = new Set(prev);
      const next = [...prev];
      for (const v of videos) {
        if (next.length >= meta.count) break;
        if (!set.has(v.path)) {
          next.push(v.path);
          set.add(v.path);
        }
      }
      return next;
    });
  };

  const assignVideoToIndex = async (idx: number, path: string, autoStart = false) => {
    const sid = `wall-${idx}`;
    onSetStagedPaths((prev) => {
      const next = [...prev];
      if (idx < next.length) {
        next[idx] = path;
      } else {
        while (next.length < idx) {
          // append tightly without holes
          break;
        }
        next.push(path);
      }
      return next;
    });
    if (autoStart || liveSlots[sid]) {
      const hasUnmuted = Object.entries(liveSlots).some(([k, s]) => k !== sid && !s.muted);
      await startSlot(sid, path, hasUnmuted);
    }
  };

  const pickLocalFile = async (idx: number) => {
    const picked = await open({
      multiple: false,
      title: "选择监控画面视频",
      filters: [{ name: "视频文件", extensions: VIDEO_EXTS }],
    });
    if (typeof picked === "string") {
      await assignVideoToIndex(idx, picked, false);
      setPickerIdx(null);
    }
  };

  const toggleMute = async (slotId: string) => {
    const cur = statuses[slotId]?.muted ?? liveSlots[slotId]?.muted ?? false;
    const next = !cur;
    await invoke("wall_set_muted", { slotId, muted: next }).catch(onError);
    setLiveSlots((prev) => (prev[slotId] ? { ...prev, [slotId]: { ...prev[slotId], muted: next } } : prev));
  };

  const soloAudio = async (slotId: string) => {
    await invoke("wall_solo_audio", { slotId }).catch(onError);
    setLiveSlots((prev) => {
      const next: Record<string, { path: string; muted: boolean }> = {};
      for (const [k, v] of Object.entries(prev)) {
        next[k] = { ...v, muted: k !== slotId };
      }
      return next;
    });
    setAllMuted(false);
  };

  const filteredPickerVideos = videos.filter((v) => {
    const q = pickerSearch.trim().toLowerCase();
    return !q || `${displayTitle(v)} ${v.relDir} ${v.ext}`.toLowerCase().includes(q);
  });

  const liveCount = slotIds.filter((id) => !!liveSlots[id]).length;
  const visibleStagedCount = Math.min(stagedPaths.length, meta.count);
  const pendingCount = Math.max(0, visibleStagedCount - liveCount);

  return (
    <main className="library-main wall-main">
      <header className="library-header wall-header">
        <div className="header-left">
          <span className="crumb-current">多画面监控墙</span>
          <span className="count-pill">
            {liveCount} 播放中 · {pendingCount} 待播放
          </span>
        </div>

        <div className="header-tools">
          <div className="settings-tabs">
            {(Object.keys(LAYOUT_META) as WallLayout[]).map((key) => (
              <button
                key={key}
                className={`tab-btn ${layout === key ? "active" : ""}`}
                onClick={() => {
                  setZoomSlot(null);
                  setLayout(key);
                }}
              >
                {LAYOUT_META[key].label}
              </button>
            ))}
          </div>

          <button
            className="primary small"
            disabled={visibleStagedCount === 0}
            onClick={() => void startAllStaged()}
          >
            <Icon name="play" size={13} />
            全部开始播放
          </button>

          <button
            className="small"
            disabled={videos.length === 0 || stagedPaths.length >= meta.count}
            onClick={autoFillStaged}
            title="从媒体库自动补齐待播放槽位"
          >
            <Icon name="sparkle" size={13} />
            一键填充
          </button>

          <button
            className="small"
            disabled={liveCount === 0}
            onClick={() => void invoke("wall_set_paused_all", { paused: true }).catch(onError)}
          >
            全部暂停
          </button>

          <button
            className="small"
            disabled={liveCount === 0}
            onClick={() => void stopAllToStaged()}
          >
            全部待机
          </button>

          <button
            className="small"
            disabled={liveCount === 0}
            onClick={() => {
              const next = !allMuted;
              setAllMuted(next);
              void invoke("wall_mute_all", { muted: next }).catch(onError);
            }}
          >
            {allMuted ? "解除静音" : "全部静音"}
          </button>

          <button
            className="small danger-btn"
            disabled={stagedPaths.length === 0 && liveCount === 0}
            onClick={() => void clearAll()}
          >
            清空队列
          </button>
        </div>
      </header>

      <div
        className={`wall-grid ${zoomSlot ? "zoomed" : ""}`}
        style={
          zoomSlot
            ? { gridTemplateColumns: "1fr", gridTemplateRows: "1fr" }
            : {
                gridTemplateColumns: `repeat(${meta.cols}, minmax(0, 1fr))`,
                gridTemplateRows: `repeat(${meta.rows}, minmax(0, 1fr))`,
              }
        }
      >
        {slotIds.map((sid, idx) => {
          if (zoomSlot && zoomSlot !== sid) return null;
          const stagedPath = stagedPaths[idx] ?? null;
          const live = liveSlots[sid] ?? null;
          const isLive = !!live;
          const video = stagedPath ? videoMap.get(stagedPath) : undefined;
          const title = video
            ? displayTitle(video)
            : stagedPath
              ? (stagedPath.split(/[/\\]/).pop() ?? stagedPath).replace(/\.[^.]+$/, "")
              : "";
          const thumb = video?.thumbPath ? convertFileSrc(video.thumbPath) : null;
          const st = statuses[sid];
          const muted = st?.muted ?? live?.muted ?? true;
          const paused = st?.paused ?? false;
          const dur = st?.duration ?? video?.duration ?? 0;
          const pos = st?.timePos ?? 0;
          const ch = `CH-${String(idx + 1).padStart(2, "0")}`;

          return (
            <div key={sid} className={`wall-cell ${isLive ? "live" : stagedPath ? "staged" : "empty"}`}>
              {/* Exact transparent cutout aligned to native libmpv CAOpenGLLayer when live */}
              <div
                ref={(el) => {
                  cellRefs.current[sid] = el;
                }}
                className="wall-video-hole"
                onClick={() => {
                  if (isLive) {
                    void invoke<boolean>("wall_toggle_pause", { slotId: sid }).catch(onError);
                  }
                }}
              />

              {!stagedPath ? (
                <div className="wall-empty-slot">
                  <span className="wall-ch-tag">{ch} · 空闲</span>
                  <div className="row-ops">
                    <button className="small primary" onClick={() => setPickerIdx(idx)}>
                      <Icon name="plus" size={13} />
                      从库添加
                    </button>
                    <button className="small" onClick={() => void pickLocalFile(idx)}>
                      打开文件
                    </button>
                  </div>
                </div>
              ) : !isLive ? (
                /* Staged (待播放) card with cover thumbnail + Start button */
                <div className="wall-staged-slot">
                  {thumb && <img className="wall-staged-bg" src={thumb} alt="" />}
                  <div className="wall-staged-scrim">
                    <div className="wall-staged-top">
                      <span className="wall-ch-badge standby">
                        <i>●</i> {ch} · 待播放
                      </span>
                      <div className="wall-cell-tools">
                        <button className="wall-mini-btn" onClick={() => setPickerIdx(idx)}>
                          换片
                        </button>
                        <button
                          className="wall-mini-btn"
                          onClick={() => onPopout(stagedPath, title)}
                          title="独立新窗口播放"
                        >
                          <Icon name="external" size={13} />
                        </button>
                        <button
                          className="wall-mini-btn danger"
                          onClick={() => void removeSlotCompletely(idx, sid)}
                          title="移出监控墙"
                        >
                          <Icon name="close" size={13} />
                        </button>
                      </div>
                    </div>

                    <button
                      className="wall-start-btn"
                      onClick={() => {
                        const hasUnmuted = Object.values(liveSlots).some((s) => !s.muted);
                        void startSlot(sid, stagedPath, hasUnmuted);
                      }}
                      title="开始播放此监控画面"
                    >
                      <Icon name="play" size={22} />
                    </button>

                    <div className="wall-staged-foot">
                      <strong title={title}>{title}</strong>
                      <small>{dur > 0 ? formatTime(dur) : "待播放"}</small>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="wall-cell-hud">
                  <div className="wall-cell-top">
                    <span className={`wall-ch-badge ${paused ? "paused" : ""}`}>
                      <i>●</i> {ch}
                    </span>
                    <span className="wall-cell-title" title={title}>
                      {title}
                    </span>
                    <div className="wall-cell-tools">
                      <button
                        className={`wall-mini-btn ${!muted ? "active" : ""}`}
                        onClick={() => void toggleMute(sid)}
                        title={muted ? "取消静音" : "静音此画面"}
                      >
                        <Icon name={muted ? "mute" : "volume"} size={13} />
                      </button>
                      <button
                        className="wall-mini-btn"
                        onClick={() => void soloAudio(sid)}
                        title="仅听此路声音"
                      >
                        独奏
                      </button>
                      <button
                        className="wall-mini-btn"
                        onClick={() => {
                          void invoke<string>("wall_screenshot", { slotId: sid })
                            .then((saved) => {
                              const name = saved.split(/[/\\]/).pop() ?? saved;
                              onToast?.(`${ch} 截图已保存：${name}`);
                            })
                            .catch(onError);
                        }}
                        title="截取此画面并关联影片"
                      >
                        <Icon name="camera" size={13} />
                      </button>
                      <button className="wall-mini-btn" onClick={() => setPickerIdx(idx)}>
                        换片
                      </button>
                      <button
                        className="wall-mini-btn"
                        onClick={() => onPopout(stagedPath, title)}
                        title="在独立新窗口打开"
                      >
                        <Icon name="external" size={13} />
                      </button>
                      <button
                        className="wall-mini-btn"
                        onClick={() => setZoomSlot(zoomSlot === sid ? null : sid)}
                        title={zoomSlot === sid ? "恢复多画面" : "放大此画面"}
                      >
                        <Icon name={zoomSlot === sid ? "exitFullscreen" : "fullscreen"} size={13} />
                      </button>
                      <button
                        className="wall-mini-btn"
                        onClick={() => void stopSlotBackToStaged(sid)}
                        title="停止并回到待播放"
                      >
                        <Icon name="stop" size={12} />
                      </button>
                      <button
                        className="wall-mini-btn danger"
                        onClick={() => void removeSlotCompletely(idx, sid)}
                        title="移出监控墙"
                      >
                        <Icon name="close" size={13} />
                      </button>
                    </div>
                  </div>

                  <div className="wall-cell-bottom">
                    <button
                      className="wall-mini-btn"
                      onClick={() => void invoke("wall_toggle_pause", { slotId: sid }).catch(onError)}
                    >
                      <Icon name={paused ? "play" : "pause"} size={13} />
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={dur || 1}
                      step={0.5}
                      value={Math.min(pos, dur || 1)}
                      onChange={(e) =>
                        void invoke("wall_seek", { slotId: sid, position: Number(e.target.value) }).catch(() => {})
                      }
                    />
                    <small>
                      {formatTime(pos)} / {formatTime(dur)}
                    </small>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {pickerIdx !== null && (
        <div className="modal-backdrop" onClick={() => setPickerIdx(null)}>
          <div className="modal-card picker-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>添加视频到监控墙（待播放）</h2>
              <button className="icon-btn" onClick={() => setPickerIdx(null)}>
                <Icon name="close" size={16} />
              </button>
            </div>
            <div className="modal-body">
              <div className="picker-bar">
                <input
                  autoFocus
                  placeholder="搜索库内视频…"
                  value={pickerSearch}
                  onChange={(e) => setPickerSearch(e.target.value)}
                />
                <button className="small" onClick={() => void pickLocalFile(pickerIdx)}>
                  <Icon name="fileOpen" size={14} />
                  选磁盘文件
                </button>
              </div>
              <div className="picker-list">
                {filteredPickerVideos.map((v) => (
                  <button
                    key={v.path}
                    className="picker-item"
                    onClick={() => {
                      void assignVideoToIndex(pickerIdx, v.path, false);
                      setPickerIdx(null);
                    }}
                  >
                    <span title={displayTitle(v)}>{displayTitle(v)}</span>
                    <small>
                      {v.ext} · {v.duration > 0 ? formatTime(v.duration) : "—"}
                    </small>
                  </button>
                ))}
                {filteredPickerVideos.length === 0 && (
                  <p className="muted-tip">没有找到匹配视频，也可点右侧「选磁盘文件」。</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
