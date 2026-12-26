import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { buildFolderTree, effectiveRootId, isVirtualRoot } from "../format";
import Icon from "../icons";
import {
  WATCH_LATER_PLAYLIST,
  type FolderTreeNode,
  type MediaRoot,
  type NavTarget,
  type Playlist,
  type VideoItem,
  type VirtualFolder,
} from "../types";

const FOLDER_STATE_STORAGE_KEY = "weakplayer_sidebar_folder_state";
const UPPER_MENU_OPEN_KEY = "weakplayer_sidebar_upper_open";
const SIDEBAR_SCROLL_KEY = "weakplayer_sidebar_scroll_top";

function loadSavedFolderState(): Set<string> {
  try {
    const raw = localStorage.getItem(FOLDER_STATE_STORAGE_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) {
      return new Set(arr.filter((x): x is string => typeof x === "string"));
    }
  } catch {
    // ignore storage errors
  }
  return new Set();
}

function loadUpperMenuOpen(): boolean {
  try {
    return localStorage.getItem(UPPER_MENU_OPEN_KEY) === "1";
  } catch {
    return false;
  }
}

function loadSavedScrollTop(): number {
  try {
    const val = Number(localStorage.getItem(SIDEBAR_SCROLL_KEY));
    return Number.isFinite(val) && val > 0 ? val : 0;
  } catch {
    return 0;
  }
}

interface Props {
  roots: MediaRoot[];
  videos: VideoItem[];
  playlists: Playlist[];
  virtualFolders: VirtualFolder[];
  actorCount: number;
  tagFilter: string;
  diaryCount: number;
  screenshotCount: number;
  wallCount: number;
  nav: NavTarget;
  scanning: boolean;
  collapsed: boolean;
  activeDropKey: string | null;
  autoExpandKey: string | null;
  onToggleCollapsed: () => void;
  onStartResize: (e: React.MouseEvent) => void;
  onResetWidth: () => void;
  onNav: (target: NavTarget) => void;
  onSelectTag: (tag: string) => void;
  onAddRoot: () => void;
  onCreateVirtualRoot: (name: string) => void;
  onOpenFile: () => void;
  onScanAll: () => void;
  onScanRoot: (rootId: number) => void;
  onRemoveRoot: (root: MediaRoot) => void;
  onRootContextMenu: (root: MediaRoot, x: number, y: number) => void;
  onFolderContextMenu: (rootId: number, relDir: string, x: number, y: number) => void;
  onStartFolderDrag: (e: React.MouseEvent, rootId: number, relDir: string, name: string) => void;
  onCreatePlaylist: (name: string) => void;
  onDeletePlaylist: (pl: Playlist) => void;
  onOpenSettings: () => void;
}

function FolderBranch({
  node,
  depth,
  nav,
  expanded,
  activeDropKey,
  onToggle,
  onNav,
  onFolderContextMenu,
  onStartFolderDrag,
}: {
  node: FolderTreeNode;
  depth: number;
  nav: NavTarget;
  expanded: Set<string>;
  activeDropKey: string | null;
  onToggle: (key: string) => void;
  onNav: (target: NavTarget) => void;
  onFolderContextMenu: (rootId: number, relDir: string, x: number, y: number) => void;
  onStartFolderDrag: (e: React.MouseEvent, rootId: number, relDir: string, name: string) => void;
}) {
  const key = `${node.rootId}:${node.relDir}`;
  const isOpen = expanded.has(key);
  const isActive = nav.kind === "folder" && nav.rootId === node.rootId && nav.relDir === node.relDir;
  const hasChildren = node.children.length > 0;
  const isDropTarget = activeDropKey === key;
  // Stick expanded parent folders up to 2 nested levels deep (3 levels including root)
  const stickyClass =
    hasChildren && isOpen && depth <= 2 ? `sticky-parent sticky-depth-${depth}` : "";

  return (
    <li className="branch-group">
      <div
        className={`tree-row ${stickyClass} ${isActive ? "active" : ""} ${isDropTarget ? "drop-target" : ""}`}
        style={{ paddingLeft: `${12 + depth * 14}px` }}
        data-drop-key={key}
        data-drop-mode="folder"
        data-drop-root={String(node.rootId)}
        data-drop-dir={node.relDir}
        data-drop-label={node.name}
        onMouseDown={(e) => onStartFolderDrag(e, node.rootId, node.relDir, node.name)}
        onClick={() => onNav({ kind: "folder", rootId: node.rootId, relDir: node.relDir })}
        onContextMenu={(e) => {
          e.preventDefault();
          onFolderContextMenu(node.rootId, node.relDir, e.clientX, e.clientY);
        }}
        title={`${node.relDir}（按住拖动可移动位置，右键可重命名/新建子分类，不改动磁盘文件）`}
      >
        <button
          type="button"
          className={`tree-arrow ${hasChildren ? "" : "placeholder"}`}
          onClick={(e) => {
            e.stopPropagation();
            if (hasChildren) onToggle(key);
          }}
          tabIndex={-1}
        >
          {hasChildren && <Icon name={isOpen ? "chevronDown" : "chevronRight"} size={13} />}
        </button>
        <span className="tree-icon">
          <Icon name={isOpen ? "folderOpen" : "folder"} size={14} />
        </span>
        <span className="tree-label">{node.name}</span>
        <small className="tree-count">{node.totalCount}</small>
      </div>
      {hasChildren && isOpen && (
        <ul className="tree-children">
          {node.children.map((child) => (
            <FolderBranch
              key={`${child.rootId}:${child.relDir}`}
              node={child}
              depth={depth + 1}
              nav={nav}
              expanded={expanded}
              activeDropKey={activeDropKey}
              onToggle={onToggle}
              onNav={onNav}
              onFolderContextMenu={onFolderContextMenu}
              onStartFolderDrag={onStartFolderDrag}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export default function Sidebar({
  roots,
  videos,
  playlists,
  virtualFolders,
  actorCount,
  tagFilter,
  diaryCount,
  screenshotCount,
  wallCount,
  nav,
  scanning,
  collapsed,
  activeDropKey,
  autoExpandKey,
  onToggleCollapsed,
  onStartResize,
  onResetWidth,
  onNav,
  onSelectTag,
  onAddRoot,
  onCreateVirtualRoot,
  onOpenFile,
  onScanAll,
  onScanRoot,
  onRemoveRoot,
  onRootContextMenu,
  onFolderContextMenu,
  onStartFolderDrag,
  onCreatePlaylist,
  onDeletePlaylist,
  onOpenSettings,
}: Props) {
  const [expanded, setExpanded] = useState<Set<string>>(loadSavedFolderState);
  const [upperOpen, setUpperOpen] = useState<boolean>(loadUpperMenuOpen);
  const [addingPl, setAddingPl] = useState(false);
  const [plName, setPlName] = useState("");
  const [addingFolder, setAddingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const restoredScrollRef = useRef(false);

  useEffect(() => {
    try {
      localStorage.setItem(FOLDER_STATE_STORAGE_KEY, JSON.stringify([...expanded]));
    } catch {
      // ignore storage errors
    }
  }, [expanded]);

  useEffect(() => {
    try {
      localStorage.setItem(UPPER_MENU_OPEN_KEY, upperOpen ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  }, [upperOpen]);

  // Restore exact scroll position synchronously after mount (e.g. exiting playback or reopening app)
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || collapsed) return;
    const saved = loadSavedScrollTop();
    if (saved > 0) {
      el.scrollTop = saved;
    }
  }, [collapsed]);

  // Re-apply saved scrollTop once roots/videos finish initial hydration on cold start
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || collapsed || restoredScrollRef.current || roots.length === 0) return;
    restoredScrollRef.current = true;
    const saved = loadSavedScrollTop();
    if (saved > 0) {
      el.scrollTop = saved;
    }
  }, [collapsed, roots.length]);

  const handleSidebarScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const top = e.currentTarget.scrollTop;
    try {
      localStorage.setItem(SIDEBAR_SCROLL_KEY, String(Math.round(top)));
    } catch {
      // ignore
    }
  };

  // Auto-expand hovered collapsed folder while pointer-dragging
  useEffect(() => {
    if (!autoExpandKey) return;
    setExpanded((prev) => {
      if (autoExpandKey.startsWith("root:")) {
        const collapseKey = `collapse:${autoExpandKey}`;
        if (!prev.has(collapseKey)) return prev;
        const next = new Set(prev);
        next.delete(collapseKey);
        return next;
      }
      if (prev.has(autoExpandKey)) return prev;
      const next = new Set(prev);
      next.add(autoExpandKey);
      return next;
    });
  }, [autoExpandKey]);

  const watchLaterPl = useMemo(
    () => playlists.find((p) => p.name === WATCH_LATER_PLAYLIST) ?? null,
    [playlists],
  );

  const toggle = (key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const counts = useMemo(() => {
    let cont = 0;
    let recent = 0;
    let fav = 0;
    const byRoot = new Map<number, number>();
    for (const v of videos) {
      if (v.position > 2 && !v.completed) cont++;
      if (v.lastPlayedAt) recent++;
      if (v.favorite) fav++;
      const effRoot = effectiveRootId(v);
      byRoot.set(effRoot, (byRoot.get(effRoot) ?? 0) + 1);
    }
    return { all: videos.length, cont, recent, fav, byRoot };
  }, [videos]);

  const trees = useMemo(() => {
    const map = new Map<number, FolderTreeNode[]>();
    for (const r of roots) {
      map.set(r.id, buildFolderTree(r.id, videos, virtualFolders));
    }
    return map;
  }, [roots, videos, virtualFolders]);

  // Group enabled roots by custom directory category label (`groupLabel`)
  const { rootGroups, hasCustomGroups } = useMemo(() => {
    const enabled = roots.filter((r) => r.enabled);
    const hasAnyLabel = enabled.some((r) => r.groupLabel?.trim());
    if (!hasAnyLabel) {
      return {
        hasCustomGroups: false,
        rootGroups: [{ label: "", items: enabled }],
      };
    }
    const order: string[] = [];
    const byLabel = new Map<string, MediaRoot[]>();
    const ungrouped: MediaRoot[] = [];
    for (const r of enabled) {
      const lbl = r.groupLabel?.trim() ?? "";
      if (!lbl) {
        ungrouped.push(r);
        continue;
      }
      if (!byLabel.has(lbl)) {
        order.push(lbl);
        byLabel.set(lbl, []);
      }
      byLabel.get(lbl)!.push(r);
    }
    const groups: Array<{ label: string; items: MediaRoot[] }> = order.map((label) => ({
      label,
      items: byLabel.get(label)!,
    }));
    if (ungrouped.length > 0) {
      groups.push({ label: "未分组目录", items: ungrouped });
    }
    return { hasCustomGroups: true, rootGroups: groups };
  }, [roots]);

  // Compact label showing active upper section item when the upper menu drawer is collapsed
  const activeUpperBadge = useMemo(() => {
    switch (nav.kind) {
      case "home":
        return "首页";
      case "continue":
        return "继续观看";
      case "recentAdded":
        return "最近添加";
      case "recent":
        return "最近播放";
      case "favorites":
        return "我的收藏";
      case "actors":
      case "actor":
      case "studio":
      case "series":
        return "演员与片商";
      case "diary":
        return "观影日记";
      case "calendar":
        return "观影日历";
      case "stats":
        return "统计与报告";
      case "screenshots":
        return "我的截图";
      case "wall":
        return "多画面监控";
      case "playlist":
        return playlists.find((p) => p.id === nav.playlistId)?.name ?? "播放列表";
      default:
        return "";
    }
  }, [nav, playlists]);

  const submitPlaylist = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = plName.trim();
    if (!trimmed) return;
    onCreatePlaylist(trimmed);
    setPlName("");
    setAddingPl(false);
  };

  const submitTopFolder = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    onCreateVirtualRoot(trimmed);
    setNewFolderName("");
    setAddingFolder(false);
  };

  const watchLaterCount = watchLaterPl?.itemPaths.length ?? 0;

  const renderRootItem = (root: MediaRoot) => {
    const rootKey = `root:${root.id}`;
    const children = trees.get(root.id) ?? [];
    const isOpen = !expanded.has(`collapse:${rootKey}`);
    const isActive = nav.kind === "folder" && nav.rootId === root.id && nav.relDir === "";
    const total = counts.byRoot.get(root.id) ?? 0;
    const isDropTarget = activeDropKey === rootKey;
    const virtual = isVirtualRoot(root);
    const stickyClass = children.length > 0 && isOpen ? "sticky-parent sticky-depth-0" : "";

    return (
      <li key={root.id} className="root-group">
        <div
          className={`tree-row root-row ${stickyClass} ${isActive ? "active" : ""} ${!root.available ? "offline" : ""} ${isDropTarget ? "drop-target" : ""}`}
          data-drop-key={rootKey}
          data-drop-mode="folder"
          data-drop-root={String(root.id)}
          data-drop-dir=""
          data-drop-label={root.name}
          onMouseDown={(e) => onStartFolderDrag(e, root.id, "", root.name)}
          onClick={() => onNav({ kind: "folder", rootId: root.id, relDir: "" })}
          onContextMenu={(e) => {
            e.preventDefault();
            onRootContextMenu(root, e.clientX, e.clientY);
          }}
          title={
            virtual
              ? `顶层虚拟分类「${root.name}」（按住拖动可移动到其他目录下，右键可设置分类标签或管理）`
              : root.available
                ? `${root.path}（按住拖动可归入其他分类，右键可设置分类标签、新建子分类或管理）`
                : `${root.path}（目录离线）`
          }
        >
          <button
            type="button"
            className={`tree-arrow ${children.length ? "" : "placeholder"}`}
            onClick={(e) => {
              e.stopPropagation();
              if (children.length) toggle(`collapse:${rootKey}`);
            }}
            tabIndex={-1}
          >
            {children.length > 0 && <Icon name={isOpen ? "chevronDown" : "chevronRight"} size={13} />}
          </button>
          <span className={`tree-icon root-icon ${virtual ? "virtual-root-icon" : ""}`}>
            <Icon name={isOpen ? "folderOpen" : "folder"} size={15} />
          </span>
          <span className="tree-label">
            {root.name}
            {!virtual && !root.available && <em className="offline-tag">离线</em>}
          </span>
          <small className="tree-count">{total}</small>
          {!virtual && (
            <button
              type="button"
              className="row-refresh"
              title="刷新此目录"
              onClick={(e) => {
                e.stopPropagation();
                onScanRoot(root.id);
              }}
            >
              <Icon name="refresh" size={12} />
            </button>
          )}
          <button
            type="button"
            className="row-refresh danger"
            title={
              virtual
                ? "删除此虚拟分类（视频将自动还原回原磁盘目录，不删真实文件）"
                : "从媒体库移除此目录（不删除本地文件）"
            }
            onClick={(e) => {
              e.stopPropagation();
              onRemoveRoot(root);
            }}
          >
            <Icon name="trash" size={12} />
          </button>
        </div>

        {isOpen && children.length > 0 && (
          <ul className="tree-children">
            {children.map((node) => (
              <FolderBranch
                key={`${node.rootId}:${node.relDir}`}
                node={node}
                depth={1}
                nav={nav}
                expanded={expanded}
                activeDropKey={activeDropKey}
                onToggle={toggle}
                onNav={onNav}
                onFolderContextMenu={onFolderContextMenu}
                onStartFolderDrag={onStartFolderDrag}
              />
            ))}
          </ul>
        )}
      </li>
    );
  };

  if (collapsed) {
    return (
      <aside className="sidebar sidebar-collapsed">
        <button
          className="rail-btn brand-rail"
          onClick={onToggleCollapsed}
          title="展开侧边栏 (⌘\)"
        >
          <Icon name="sidebar" size={17} />
        </button>
        <div className="rail-sep" />
        <button
          className={`rail-btn ${nav.kind === "home" ? "active" : ""}`}
          onClick={() => onNav({ kind: "home" })}
          title="首页"
        >
          <Icon name="home" size={17} />
        </button>
        <button
          className={`rail-btn ${nav.kind === "all" ? "active" : ""}`}
          onClick={() => onNav({ kind: "all" })}
          title={`全部视频 (${counts.all})`}
        >
          <Icon name="film" size={17} />
        </button>
        {watchLaterPl && (
          <button
            className={`rail-btn ${nav.kind === "playlist" && nav.playlistId === watchLaterPl.id ? "active" : ""}`}
            onClick={() => onNav({ kind: "playlist", playlistId: watchLaterPl.id })}
            title={`稍后再看 (${watchLaterCount})`}
          >
            <Icon name="bookmark" size={17} />
            {watchLaterCount > 0 && (
              <span className="rail-dot">{watchLaterCount > 99 ? "99+" : watchLaterCount}</span>
            )}
          </button>
        )}
        <button
          className={`rail-btn ${nav.kind === "favorites" ? "active" : ""}`}
          onClick={() => onNav({ kind: "favorites" })}
          title={`我的收藏 (${counts.fav})`}
        >
          <Icon name="heartFill" size={17} />
        </button>
        <button
          className={`rail-btn ${
            nav.kind === "actors" || nav.kind === "actor" || nav.kind === "studio" || nav.kind === "series"
              ? "active"
              : ""
          }`}
          onClick={() => onNav({ kind: "actors" })}
          title={`演员与片商 (${actorCount})`}
        >
          <Icon name="user" size={17} />
        </button>
        <button
          className={`rail-btn ${nav.kind === "diary" ? "active" : ""}`}
          onClick={() => onNav({ kind: "diary" })}
          title="观影日记"
        >
          <Icon name="book" size={17} />
        </button>
        <button
          className={`rail-btn ${nav.kind === "wall" ? "active" : ""}`}
          onClick={() => onNav({ kind: "wall" })}
          title="多画面监控"
        >
          <Icon name="monitor" size={17} />
        </button>
        <div className="rail-spacer" />
        <button className="rail-btn" onClick={onAddRoot} title="添加目录">
          <Icon name="folderPlus" size={17} />
        </button>
        <button className="rail-btn" onClick={onOpenSettings} title="设置">
          <Icon name="settings" size={17} />
        </button>
      </aside>
    );
  }

  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-mark" onClick={() => onNav({ kind: "home" })} title="返回首页">
          <Icon name="play" size={16} />
        </div>
        <div className="brand-text" onClick={() => onNav({ kind: "home" })}>
          <strong>weakPlayer</strong>
          <span>本地影音库</span>
        </div>
        <button className="icon-btn" onClick={onToggleCollapsed} title="最小化侧边栏 (⌘\)">
          <Icon name="sidebar" size={15} />
        </button>
        <button className="icon-btn" onClick={onOpenSettings} title="设置与路径管理">
          <Icon name="settings" size={16} />
        </button>
      </div>

      <div className="sidebar-actions">
        <button className="primary" onClick={onAddRoot} title="添加本地视频目录到媒体库">
          <Icon name="folderPlus" size={15} />
          添加目录
        </button>
        <button onClick={onOpenFile} title="直接播放任意本地视频">
          <Icon name="fileOpen" size={15} />
          打开文件
        </button>
      </div>

      <div className="sidebar-scroll" ref={scrollRef} onScroll={handleSidebarScroll}>
        <div className="upper-drawer">
          <button
            type="button"
            className={`upper-drawer-toggle ${upperOpen ? "open" : ""}`}
            onClick={() => setUpperOpen((v) => !v)}
            title={upperOpen ? "收起导航、观影记录与播放列表" : "展开导航、观影记录与播放列表"}
          >
            <Icon name={upperOpen ? "chevronDown" : "chevronRight"} size={13} />
            <span>导航 · 记录 · 列表</span>
            {!upperOpen && activeUpperBadge && (
              <em className="upper-active-pill">{activeUpperBadge}</em>
            )}
          </button>

          {upperOpen && (
            <div className="upper-drawer-body">
              <div className="nav-section">
                <div className="section-title sticky-section-title">导航</div>
                <ul className="nav-list">
                  <li className={nav.kind === "home" ? "active" : ""} onClick={() => onNav({ kind: "home" })}>
                    <Icon name="home" size={15} />
                    <span>首页</span>
                  </li>
                  <li className={nav.kind === "all" ? "active" : ""} onClick={() => onNav({ kind: "all" })}>
                    <Icon name="film" size={15} />
                    <span>全部视频</span>
                    <small>{counts.all}</small>
                  </li>
                  <li className={nav.kind === "continue" ? "active" : ""} onClick={() => onNav({ kind: "continue" })}>
                    <Icon name="sparkle" size={15} />
                    <span>继续观看</span>
                    <small>{counts.cont}</small>
                  </li>
                  <li className={nav.kind === "recentAdded" ? "active" : ""} onClick={() => onNav({ kind: "recentAdded" })}>
                    <Icon name="calendar" size={15} />
                    <span>最近添加</span>
                  </li>
                  <li className={nav.kind === "recent" ? "active" : ""} onClick={() => onNav({ kind: "recent" })}>
                    <Icon name="clock" size={15} />
                    <span>最近播放</span>
                    <small>{counts.recent}</small>
                  </li>
                  <li className={nav.kind === "favorites" ? "active" : ""} onClick={() => onNav({ kind: "favorites" })}>
                    <Icon name="heartFill" size={15} />
                    <span>我的收藏</span>
                    <small>{counts.fav}</small>
                  </li>
                  <li
                    className={
                      nav.kind === "actors" || nav.kind === "actor" || nav.kind === "studio" || nav.kind === "series"
                        ? "active"
                        : ""
                    }
                    onClick={() => onNav({ kind: "actors" })}
                  >
                    <Icon name="user" size={15} />
                    <span>演员与片商</span>
                    {actorCount > 0 && <small>{actorCount}</small>}
                  </li>
                </ul>
              </div>

              <div className="nav-section">
                <div className="section-title sticky-section-title">观影记录</div>
                <ul className="nav-list">
                  <li className={nav.kind === "diary" ? "active" : ""} onClick={() => onNav({ kind: "diary" })}>
                    <Icon name="book" size={15} />
                    <span>观影日记</span>
                    <small>{diaryCount}</small>
                  </li>
                  <li className={nav.kind === "calendar" ? "active" : ""} onClick={() => onNav({ kind: "calendar" })}>
                    <Icon name="calendar" size={15} />
                    <span>观影日历</span>
                  </li>
                  <li className={nav.kind === "stats" ? "active" : ""} onClick={() => onNav({ kind: "stats" })}>
                    <Icon name="chart" size={15} />
                    <span>统计与报告</span>
                  </li>
                  <li className={nav.kind === "screenshots" ? "active" : ""} onClick={() => onNav({ kind: "screenshots" })}>
                    <Icon name="camera" size={15} />
                    <span>我的截图</span>
                    <small>{screenshotCount}</small>
                  </li>
                  <li className={nav.kind === "wall" ? "active" : ""} onClick={() => onNav({ kind: "wall" })}>
                    <Icon name="monitor" size={15} />
                    <span>多画面监控</span>
                    {wallCount > 0 && <small>{wallCount}</small>}
                  </li>
                </ul>
              </div>

              <div className="nav-section">
                <div className="section-title sticky-section-title">
                  <span>播放列表</span>
                  <button className="mini-btn" onClick={() => setAddingPl((v) => !v)} title="新建播放列表">
                    <Icon name="plus" size={13} />
                    新建
                  </button>
                </div>
                {addingPl && (
                  <form className="inline-form" onSubmit={submitPlaylist}>
                    <input
                      autoFocus
                      placeholder="输入列表名称…"
                      value={plName}
                      onChange={(e) => setPlName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") setAddingPl(false);
                      }}
                    />
                    <button type="submit" className="primary small">
                      创建
                    </button>
                  </form>
                )}
                {playlists.length === 0 ? (
                  <div className="sidebar-hint">右键视频可加入自定义列表</div>
                ) : (
                  <ul className="nav-list">
                    {playlists.map((pl) => {
                      const isActive = nav.kind === "playlist" && nav.playlistId === pl.id;
                      const isWatchLater = pl.name === WATCH_LATER_PLAYLIST;
                      return (
                        <li
                          key={pl.id}
                          className={`pl-row ${isWatchLater ? "wl-pl-row" : ""} ${isActive ? "active" : ""}`}
                          onClick={() => onNav({ kind: "playlist", playlistId: pl.id })}
                          title={isWatchLater ? "内置置顶播放列表 · 支持卡片书签一键加入、排序、播放全部与清理已看完" : pl.name}
                        >
                          <Icon name={isWatchLater ? "bookmark" : "playlist"} size={14} />
                          <span>{pl.name}</span>
                          <small>{pl.itemPaths.length}</small>
                          {!isWatchLater && (
                            <button
                              type="button"
                              className="row-refresh"
                              title="删除播放列表"
                              onClick={(e) => {
                                e.stopPropagation();
                                onDeletePlaylist(pl);
                              }}
                            >
                              <Icon name="trash" size={12} />
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>

        <div className={`nav-section dir-nav-section ${hasCustomGroups ? "has-cat-groups" : ""}`}>
          <div className="section-title sticky-section-title">
            <span>目录分类</span>
            <div className="section-title-ops">
              <button
                className="mini-btn"
                onClick={() => setAddingFolder((v) => !v)}
                title="快速新建顶层虚拟分类文件夹（不修改磁盘）"
              >
                <Icon name="plus" size={13} />
                新建
              </button>
              <button
                className="mini-btn"
                onClick={onScanAll}
                disabled={scanning || roots.length === 0}
                title="重新扫描全部启用目录"
              >
                <Icon name="refresh" size={13} />
                {scanning ? "扫描中" : "刷新"}
              </button>
            </div>
          </div>

          {addingFolder && (
            <form className="inline-form" onSubmit={submitTopFolder}>
              <input
                autoFocus
                placeholder="输入顶层虚拟目录名…"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setAddingFolder(false);
                }}
              />
              <button type="submit" className="primary small">
                创建
              </button>
            </form>
          )}

          {roots.length === 0 ? (
            <div className="sidebar-empty">
              暂无本地目录，点击上方「添加目录」加载视频文件夹，或点「+ 新建」创建顶层虚拟分类。
            </div>
          ) : (
            <>
              <ul className="tree-root-list">
                <li className="root-group">
                  <div
                    className={`tree-row root-row ${nav.kind === "all" && !tagFilter ? "active" : ""} ${activeDropKey === "promote-top" ? "drop-target" : ""}`}
                    data-drop-key="promote-top"
                    data-drop-mode="promote_top"
                    data-drop-root="0"
                    data-drop-dir=""
                    data-drop-label="顶层虚拟分类"
                    onClick={() => {
                      if (tagFilter) onSelectTag("");
                      onNav({ kind: "all" });
                    }}
                    title="查看所有目录下的全部视频（将子目录拖到此处可提升为顶层虚拟分类）"
                  >
                    <span className="tree-arrow placeholder" />
                    <span className="tree-icon root-icon">
                      <Icon name="layers" size={14} />
                    </span>
                    <span className="tree-label">全部目录</span>
                    <small className="tree-count">{counts.all}</small>
                  </div>
                </li>
              </ul>

              {hasCustomGroups ? (
                rootGroups.map((group) => {
                  const catKey = `collapse:cat:${group.label}`;
                  const catOpen = !expanded.has(catKey);
                  const catTotal = group.items.reduce(
                    (acc, r) => acc + (counts.byRoot.get(r.id) ?? 0),
                    0,
                  );
                  return (
                    <div key={group.label} className="dir-cat-group">
                      <button
                        type="button"
                        className="dir-cat-header"
                        onClick={() => toggle(catKey)}
                        title={`目录分类「${group.label}」（${group.items.length} 个目录 · 点击展开/折叠）`}
                      >
                        <Icon name={catOpen ? "chevronDown" : "chevronRight"} size={12} />
                        <span className="dir-cat-name">{group.label}</span>
                        <small>{catTotal}</small>
                      </button>
                      {catOpen && (
                        <ul className="tree-root-list">
                          {group.items.map((root) => renderRootItem(root))}
                        </ul>
                      )}
                    </div>
                  );
                })
              ) : (
                <ul className="tree-root-list">
                  {rootGroups[0]?.items.map((root) => renderRootItem(root))}
                </ul>
              )}
            </>
          )}
        </div>
      </div>

      <div
        className="sidebar-resizer"
        onMouseDown={onStartResize}
        onDoubleClick={onResetWidth}
        title="拖动调整侧边栏宽度（双击恢复默认宽度）"
      />
    </aside>
  );
}
