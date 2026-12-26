import { useMemo, useState } from "react";
import { displayTitle, localDateKey } from "../format";
import Icon from "../icons";
import type { MediaRoot, VideoItem, WatchSession } from "../types";
import StarRating from "./StarRating";

interface Props {
  videos: VideoItem[];
  roots: MediaRoot[];
  editing?: WatchSession | null;
  defaultDate?: string;
  onSaveManual: (payload: {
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
  }) => void;
  onSaveEdit: (payload: {
    id: number;
    watchDate: string;
    watchedSeconds: number;
    completed: boolean;
    isRewatch: boolean;
    sessionRating: number | null;
    note: string;
  }) => void;
  onClose: () => void;
}

export default function SessionModal({
  videos,
  roots,
  editing,
  defaultDate,
  onSaveManual,
  onSaveEdit,
  onClose,
}: Props) {
  const rootMap = useMemo(() => new Map(roots.map((r) => [r.id, r])), [roots]);
  const [selectedPath, setSelectedPath] = useState(editing?.videoPath ?? videos[0]?.path ?? "");
  const [customTitle, setCustomTitle] = useState(editing?.videoTitle ?? "");
  const [customCategory, setCustomCategory] = useState(editing?.category ?? "");
  const [watchDate, setWatchDate] = useState(editing?.watchDate ?? defaultDate ?? localDateKey());
  const [startTime, setStartTime] = useState("20:00");
  const [minutes, setMinutes] = useState(() =>
    editing
      ? Math.max(1, Math.round(editing.watchedSeconds / 60))
      : videos[0]?.duration
        ? Math.max(1, Math.round(videos[0].duration / 60))
        : 60,
  );
  const [completed, setCompleted] = useState(editing?.completed ?? true);
  const [isRewatch, setIsRewatch] = useState(editing?.isRewatch ?? false);
  const [sessionRating, setSessionRating] = useState<number | null>(editing?.sessionRating ?? null);
  const [note, setNote] = useState(editing?.note ?? "");

  const pickedVideo = videos.find((v) => v.path === selectedPath) ?? null;

  const handleSelectVideo = (path: string) => {
    setSelectedPath(path);
    const v = videos.find((item) => item.path === path);
    if (v && v.duration > 60) {
      setMinutes(Math.round(v.duration / 60));
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const watchedSeconds = Math.max(60, minutes * 60);
    if (editing) {
      onSaveEdit({
        id: editing.id,
        watchDate,
        watchedSeconds,
        completed,
        isRewatch,
        sessionRating,
        note,
      });
      onClose();
      return;
    }

    const startDt = new Date(`${watchDate}T${startTime || "20:00"}:00`);
    const startedAt = Number.isNaN(startDt.getTime())
      ? Math.floor(Date.now() / 1000)
      : Math.floor(startDt.getTime() / 1000);
    const endedAt = startedAt + watchedSeconds;

    if (pickedVideo) {
      const rootName = rootMap.get(pickedVideo.rootId)?.name ?? "";
      const cat = pickedVideo.relDir ? `${rootName} / ${pickedVideo.relDir}` : rootName;
      onSaveManual({
        videoPath: pickedVideo.path,
        videoTitle: displayTitle(pickedVideo),
        category: cat,
        watchDate,
        startedAt,
        endedAt,
        watchedSeconds,
        videoDuration: pickedVideo.duration || watchedSeconds,
        completed,
        isRewatch,
        sessionRating,
        note,
      });
    } else {
      const title = customTitle.trim();
      if (!title) return;
      onSaveManual({
        videoPath: `manual://${title}`,
        videoTitle: title,
        category: customCategory.trim() || "手动补录",
        watchDate,
        startedAt,
        endedAt,
        watchedSeconds,
        videoDuration: watchedSeconds,
        completed,
        isRewatch,
        sessionRating,
        note,
      });
    }
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card session-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{editing ? "编辑观影记录" : "补录历史观影记录"}</h2>
          <button className="icon-btn" onClick={onClose}>
            <Icon name="close" size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-body">
            {editing ? (
              <div className="setting-row">
                <div>
                  <strong>{editing.videoTitle}</strong>
                  <small>{editing.category || "未分类"}</small>
                </div>
              </div>
            ) : (
              <>
                <div className="form-field">
                  <label>选择视频库作品（或选「手动填写片名」）</label>
                  <select value={selectedPath} onChange={(e) => handleSelectVideo(e.target.value)}>
                    <option value="">手动填写片名（库外影片/影院观看）</option>
                    {videos.map((v) => (
                      <option key={v.path} value={v.path}>
                        {displayTitle(v)}
                      </option>
                    ))}
                  </select>
                </div>
                {!pickedVideo && (
                  <div className="form-grid-2">
                    <div className="form-field">
                      <label>影片名称</label>
                      <input
                        required
                        value={customTitle}
                        onChange={(e) => setCustomTitle(e.target.value)}
                        placeholder="例如：星际穿越"
                      />
                    </div>
                    <div className="form-field">
                      <label>分类</label>
                      <input
                        value={customCategory}
                        onChange={(e) => setCustomCategory(e.target.value)}
                        placeholder="例如：科幻 / 电影"
                      />
                    </div>
                  </div>
                )}
              </>
            )}

            <div className="form-grid-3">
              <div className="form-field">
                <label>观看日期</label>
                <input
                  type="date"
                  required
                  value={watchDate}
                  onChange={(e) => setWatchDate(e.target.value)}
                />
              </div>
              {!editing && (
                <div className="form-field">
                  <label>开始时间</label>
                  <input
                    type="time"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                  />
                </div>
              )}
              <div className="form-field">
                <label>实际观看时长（分钟）</label>
                <input
                  type="number"
                  min={1}
                  max={1440}
                  value={minutes}
                  onChange={(e) => setMinutes(Math.max(1, Number(e.target.value)))}
                />
              </div>
            </div>

            <div className="check-row">
              <label className="check-item">
                <input
                  type="checkbox"
                  className="switch"
                  checked={completed}
                  onChange={(e) => setCompleted(e.target.checked)}
                />
                <span>本次已看完</span>
              </label>
              <label className="check-item">
                <input
                  type="checkbox"
                  className="switch"
                  checked={isRewatch}
                  onChange={(e) => setIsRewatch(e.target.checked)}
                />
                <span>标记为重看（二刷及以上）</span>
              </label>
            </div>

            <div className="form-field">
              <label>本次观影独立评分（可选，支持半星，便于对比二刷心境变化）</label>
              <div className="session-rating-row">
                <StarRating value={sessionRating} onChange={setSessionRating} size={22} showNumber />
                {sessionRating !== null && (
                  <button
                    type="button"
                    className="mini-btn"
                    onClick={() => setSessionRating(null)}
                  >
                    清除评分
                  </button>
                )}
              </div>
            </div>

            <div className="form-field">
              <label>本次观影随记（输入 [MM:SS] 时间戳可点击直达）</label>
              <textarea
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="记录这次观看的场景、同伴或即时想法…"
              />
            </div>
          </div>

          <div className="modal-footer">
            <span />
            <div className="row-ops">
              <button type="button" onClick={onClose}>
                取消
              </button>
              <button type="submit" className="primary">
                保存记录
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
