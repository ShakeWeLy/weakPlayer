import { useMemo } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { displayTitle, effectiveRelDir, effectiveRootId, formatBytes, formatTime, progressPercent, resolutionBadge } from "../format";
import Icon from "../icons";
import type { MediaRoot, NavTarget, Playlist, VideoItem } from "../types";

interface Props {
  roots: MediaRoot[];
  videos: VideoItem[];
  playlists: Playlist[];
  onNav: (target: NavTarget) => void;
  onPlay: (video: VideoItem, fromStart?: boolean, queue?: VideoItem[]) => void;
  onOpenDetail: (video: VideoItem) => void;
  onContextMenu: (video: VideoItem, x: number, y: number) => void;
  onAddRoot: () => void;
  onOpenFile: () => void;
}

function Shelf({
  title,
  items,
  rootMap,
  onMore,
  onPlay,
  onOpenDetail,
  onContextMenu,
}: {
  title: string;
  items: VideoItem[];
  rootMap: Map<number, MediaRoot>;
  onMore: () => void;
  onPlay: (v: VideoItem, fromStart?: boolean, queue?: VideoItem[]) => void;
  onOpenDetail: (v: VideoItem) => void;
  onContextMenu: (v: VideoItem, x: number, y: number) => void;
}) {
  if (items.length === 0) return null;
  return (
    <section className="home-shelf">
      <div className="shelf-head">
        <h2>{title}</h2>
        <button className="mini-btn" onClick={onMore}>
          查看全部 →
        </button>
      </div>
      <div className="shelf-row">
        {items.slice(0, 12).map((v) => {
          const pct = progressPercent(v);
          const res = resolutionBadge(v.width, v.height);
          const src = v.thumbPath ? convertFileSrc(v.thumbPath) : null;
          const effRootName = rootMap.get(effectiveRootId(v))?.name ?? "";
          const effDir = effectiveRelDir(v);
          const name = displayTitle(v);

          return (
            <article
              key={v.path}
              className="video-card shelf-card"
              onClick={() => onPlay(v, false, items)}
              onContextMenu={(e) => {
                e.preventDefault();
                onContextMenu(v, e.clientX, e.clientY);
              }}
            >
              <div className="poster-wrap">
                {src ? (
                  <img src={src} alt={name} loading="lazy" />
                ) : (
                  <div className="poster-placeholder">
                    <Icon name="film" size={26} />
                    <span>{v.ext}</span>
                  </div>
                )}
                <div className="poster-hover">
                  <span className="hover-play">
                    <Icon name="play" size={20} />
                  </span>
                </div>
                <div className="badge-top-left">
                  {res && <span className="pill accent">{res}</span>}
                  <span className="pill">{v.ext}</span>
                </div>
                <button
                  className="detail-btn"
                  title="查看详情"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenDetail(v);
                  }}
                >
                  <Icon name="info" size={14} />
                </button>
                <span className="play-count-pill" title={`点击播放 ${v.playCount ?? 0} 次`}>
                  <Icon name="play" size={10} />
                  {v.playCount ?? 0}
                </span>
                {v.duration > 0 && <span className="duration-pill">{formatTime(v.duration)}</span>}
                {pct > 0 && (
                  <div className="card-progress">
                    <div className="card-progress-fill" style={{ width: `${pct}%` }} />
                  </div>
                )}
              </div>
              <div className="card-body">
                <h3 title={name}>{name}</h3>
                <div className="card-meta">
                  <span className="card-cat">{effDir || effRootName || "根目录"}</span>
                  <span>{pct > 0 && !v.completed ? `已看 ${pct}%` : formatBytes(v.fileSize)}</span>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

export default function HomeView({
  roots,
  videos,
  playlists,
  onNav,
  onPlay,
  onOpenDetail,
  onContextMenu,
  onAddRoot,
  onOpenFile,
}: Props) {
  const rootMap = useMemo(() => new Map(roots.map((r) => [r.id, r])), [roots]);

  const continueWatching = useMemo(
    () =>
      videos
        .filter((v) => v.position > 2 && !v.completed)
        .sort((a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0)),
    [videos],
  );

  const recentPlayed = useMemo(
    () =>
      videos
        .filter((v) => v.lastPlayedAt !== null)
        .sort((a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0)),
    [videos],
  );

  const recentAdded = useMemo(
    () => [...videos].sort((a, b) => b.addedAt - a.addedAt || b.modifiedAt - a.modifiedAt),
    [videos],
  );

  const favorites = useMemo(() => videos.filter((v) => v.favorite), [videos]);

  const totalBytes = useMemo(() => videos.reduce((acc, v) => acc + (v.fileSize || 0), 0), [videos]);

  if (videos.length === 0 && roots.length === 0) {
    return (
      <main className="library-main">
        <div className="library-content">
          <div className="empty-state">
            <div className="empty-orb">
              <Icon name="film" size={34} />
            </div>
            <h2>欢迎使用 weakPlayer</h2>
            <p>
              添加一个或多个本地视频目录，子文件夹层级会自动成为你的视频分类；也可以直接打开或拖入任意本地视频（支持 MP4、MKV、TS、MOV 等全格式）。
            </p>
            <div className="empty-actions">
              <button className="primary" onClick={onAddRoot}>
                <Icon name="folderPlus" size={16} />
                添加本地视频目录
              </button>
              <button onClick={onOpenFile}>
                <Icon name="fileOpen" size={16} />
                打开本地视频文件
              </button>
            </div>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="library-main">
      <header className="library-header">
        <div className="header-left">
          <span className="crumb-current">首页总览</span>
        </div>
        <div className="header-tools">
          <button onClick={onOpenFile}>
            <Icon name="fileOpen" size={14} />
            打开文件
          </button>
          <button className="primary" onClick={onAddRoot}>
            <Icon name="folderPlus" size={14} />
            添加目录
          </button>
        </div>
      </header>

      <div className="library-content home-content">
        <div className="stats-strip">
          <div className="stat-card" onClick={() => onNav({ kind: "all" })}>
            <span className="stat-icon">
              <Icon name="film" size={18} />
            </span>
            <div>
              <strong>{videos.length}</strong>
              <small>全部视频 · {formatBytes(totalBytes)}</small>
            </div>
          </div>
          <div className="stat-card" onClick={() => onNav({ kind: "continue" })}>
            <span className="stat-icon pink">
              <Icon name="sparkle" size={18} />
            </span>
            <div>
              <strong>{continueWatching.length}</strong>
              <small>继续观看</small>
            </div>
          </div>
          <div className="stat-card" onClick={() => onNav({ kind: "favorites" })}>
            <span className="stat-icon pink">
              <Icon name="heartFill" size={18} />
            </span>
            <div>
              <strong>{favorites.length}</strong>
              <small>我的收藏</small>
            </div>
          </div>
          <div className="stat-card">
            <span className="stat-icon">
              <Icon name="playlist" size={18} />
            </span>
            <div>
              <strong>{playlists.length}</strong>
              <small>播放列表 · {roots.length} 个根目录</small>
            </div>
          </div>
        </div>

        <Shelf
          title="继续观看"
          items={continueWatching}
          rootMap={rootMap}
          onMore={() => onNav({ kind: "continue" })}
          onPlay={onPlay}
          onOpenDetail={onOpenDetail}
          onContextMenu={onContextMenu}
        />

        <Shelf
          title="最近添加"
          items={recentAdded}
          rootMap={rootMap}
          onMore={() => onNav({ kind: "recentAdded" })}
          onPlay={onPlay}
          onOpenDetail={onOpenDetail}
          onContextMenu={onContextMenu}
        />

        <Shelf
          title="最近播放"
          items={recentPlayed}
          rootMap={rootMap}
          onMore={() => onNav({ kind: "recent" })}
          onPlay={onPlay}
          onOpenDetail={onOpenDetail}
          onContextMenu={onContextMenu}
        />

        <Shelf
          title="我的收藏"
          items={favorites}
          rootMap={rootMap}
          onMore={() => onNav({ kind: "favorites" })}
          onPlay={onPlay}
          onOpenDetail={onOpenDetail}
          onContextMenu={onContextMenu}
        />
      </div>
    </main>
  );
}
