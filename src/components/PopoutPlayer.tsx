import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { localDateKey } from "../format";
import type { AppConfig, LibrarySnapshot, PlayerStatus, VideoBookmark, VideoReview, WatchSession } from "../types";
import PlayerOverlay from "./PlayerOverlay";
import ReviewModal from "./ReviewModal";

const IDLE_STATUS: PlayerStatus = {
  path: null,
  timePos: 0,
  duration: 0,
  paused: false,
  buffering: true,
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

export default function PopoutPlayer({ path, title }: { path: string; title: string }) {
  const [status, setStatus] = useState<PlayerStatus>(IDLE_STATUS);
  const [seekStep, setSeekStep] = useState(10);
  const [hwdec, setHwdec] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [existingReview, setExistingReview] = useState<VideoReview | null>(null);
  const [bookmarks, setBookmarks] = useState<VideoBookmark[]>([]);

  const sessionIdRef = useRef<number | null>(null);
  const watchedSecRef = useRef(0);
  const statusRef = useRef(status);
  statusRef.current = status;

  const flushSession = useCallback(async (finalizing: boolean) => {
    const sid = sessionIdRef.current;
    const s = statusRef.current;
    if (s.timePos > 1) {
      await invoke("save_progress", {
        path,
        position: s.timePos,
        duration: s.duration,
      }).catch(() => {});
    }
    if (sid === null) return;
    const watched = watchedSecRef.current;
    if (finalizing) {
      sessionIdRef.current = null;
      watchedSecRef.current = 0;
      if (watched < 3) {
        await invoke("delete_watch_session", { id: sid }).catch(() => {});
      } else {
        const completed = s.duration > 10 && s.timePos / s.duration >= 0.92;
        await invoke("update_watch_session", {
          sessionId: sid,
          watchedSeconds: watched,
          endPos: s.timePos,
          videoDuration: s.duration,
          completed,
        }).catch(() => {});
      }
      await invoke("notify_diary_updated").catch(() => {});
    } else if (watched >= 3) {
      const completed = s.duration > 10 && s.timePos / s.duration >= 0.92;
      await invoke("update_watch_session", {
        sessionId: sid,
        watchedSeconds: watched,
        endPos: s.timePos,
        videoDuration: s.duration,
        completed,
      }).catch(() => {});
      await invoke("notify_diary_updated").catch(() => {});
    }
  }, [path]);

  useEffect(() => {
    document.documentElement.classList.add("player-active");
    document.body.classList.add("player-active");

    const subs = [
      listen<PlayerStatus>("player-status", (e) => setStatus(e.payload)),
      listen<string>("player-error", (e) => setError(e.payload)),
    ];

    (async () => {
      const [cfg, snap, revs, bms] = await Promise.all([
        invoke<AppConfig>("get_config").catch(() => null),
        invoke<LibrarySnapshot>("get_library").catch(() => null),
        invoke<VideoReview[]>("list_reviews").catch(() => [] as VideoReview[]),
        invoke<VideoBookmark[]>("list_bookmarks", { videoPath: path }).catch(() => [] as VideoBookmark[]),
      ]);
      if (cfg) {
        setSeekStep(cfg.seekStep);
        setHwdec(cfg.hwdec);
      }
      setExistingReview(revs.find((r) => r.videoPath === path) ?? null);
      setBookmarks(bms);

      const video = snap?.videos.find((v) => v.path === path);
      const root = video ? snap?.roots.find((r) => r.id === video.rootId) : undefined;
      const category = video
        ? video.relDir
          ? `${root?.name ?? ""} / ${video.relDir}`
          : root?.name ?? ""
        : "独立窗口";
      const startPos =
        cfg?.autoResume && video && !video.completed && video.position > 2 ? video.position : 0;

      const created = await invoke<WatchSession>("start_watch_session", {
        videoPath: path,
        videoTitle: title,
        category,
        watchDate: localDateKey(),
        startPos,
        videoDuration: video?.duration ?? 0,
      }).catch(() => null);
      if (created) {
        sessionIdRef.current = created.id;
        watchedSecRef.current = 0;
      }

      const st = await invoke<PlayerStatus>("player_load", {
        path,
        start: startPos,
        paused: false,
      });
      setStatus(st);
    })().catch((e) => setError(String(e)));

    const unlistenClose = getCurrentWindow().onCloseRequested(async () => {
      await flushSession(true);
      await invoke("player_stop").catch(() => {});
    });

    return () => {
      subs.forEach((p) => void p.then((off) => off()));
      void unlistenClose.then((off) => off());
      void flushSession(true);
      void invoke("player_stop").catch(() => {});
    };
  }, [path, title, flushSession]);

  // 1-second active watch ticker (counts ONLY real playback when !paused && !buffering)
  useEffect(() => {
    let ticks = 0;
    const id = window.setInterval(() => {
      const s = statusRef.current;
      if (!s.paused && !s.buffering && !s.eofReached) {
        watchedSecRef.current += 1;
      }
      ticks += 1;
      if (ticks % 8 === 0) {
        void flushSession(false);
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [flushSession]);

  const handleClose = async () => {
    await flushSession(true);
    await invoke("player_stop").catch(() => {});
    await getCurrentWindow().close();
  };

  return (
    <>
      <PlayerOverlay
        videoTitle={title}
        videoCategory="独立播放窗口"
        videoPath={path}
        queue={[]}
        bookmarks={bookmarks}
        status={status}
        playMode="loop-one"
        seekStep={seekStep}
        hwdec={hwdec}
        modalOpen={reviewOpen}
        playerError={error}
        onBack={() => void handleClose()}
        onRetry={() => {
          setError(null);
          void invoke<PlayerStatus>("player_load", { path, start: status.timePos, paused: false })
            .then(setStatus)
            .catch((e) => setError(String(e)));
        }}
        onPlayQueueItem={() => {}}
        onStepQueue={() => {}}
        onCyclePlayMode={() => {}}
        onToggleHwdec={(enabled) => {
          setHwdec(enabled);
          void invoke("player_set_hwdec", { enabled }).catch((e) => setError(String(e)));
        }}
        onAddBookmark={async (timePos, label) => {
          const created = await invoke<VideoBookmark>("add_bookmark", {
            videoPath: path,
            timePos,
            label,
          }).catch(() => null);
          if (created) setBookmarks((prev) => [...prev, created].sort((a, b) => a.timePos - b.timePos));
        }}
        onDeleteBookmark={async (id) => {
          await invoke("delete_bookmark", { id }).catch(() => {});
          setBookmarks((prev) => prev.filter((b) => b.id !== id));
        }}
        onOpenReview={() => setReviewOpen(true)}
        onStatusPatch={setStatus}
        onError={setError}
      />
      {reviewOpen && (
        <ReviewModal
          videoPath={path}
          videoTitle={title}
          existing={existingReview}
          currentTimePos={status.timePos}
          onSave={async (r) => {
            const saved = await invoke<VideoReview>("save_review", { review: r }).catch(() => null);
            if (saved) setExistingReview(saved);
            await invoke("notify_diary_updated").catch(() => {});
          }}
          onDelete={async (vp) => {
            await invoke("delete_review", { videoPath: vp }).catch(() => {});
            setExistingReview(null);
            await invoke("notify_diary_updated").catch(() => {});
          }}
          onClose={() => setReviewOpen(false)}
        />
      )}
    </>
  );
}
