import { useMemo, useState } from "react";
import { effectiveRelDir, effectiveRootId, naturalCompare } from "../format";
import Icon from "../icons";
import type { MediaRoot, VideoItem, VirtualFolder } from "../types";

export type VirtualFolderModalRequest =
  | {
      kind: "move_videos";
      paths: string[];
      label: string;
      initialRootId: number;
      initialRelDir: string;
    }
  | {
      kind: "move_folder";
      srcRootId: number;
      srcRelDir: string;
      srcName?: string;
    }
  | {
      kind: "create_folder";
      initialRootId: number;
      parentRelDir: string;
    }
  | {
      kind: "rename_root";
      rootId: number;
      currentName: string;
    }
  | {
      kind: "set_group_label";
      rootId: number;
      rootName: string;
      currentLabel: string;
      existingLabels: string[];
    };

interface Props {
  request: VirtualFolderModalRequest;
  roots: MediaRoot[];
  videos: VideoItem[];
  virtualFolders: VirtualFolder[];
  onClose: () => void;
  onMoveVideos: (paths: string[], targetRootId: number, targetRelDir: string) => void;
  onMoveFolder: (srcRootId: number, srcRelDir: string, dstRootId: number, dstRelDir: string) => void;
  onCreateFolder: (rootId: number, relDir: string) => void;
  onRenameRoot: (rootId: number, name: string) => void;
  onSetGroupLabel: (rootId: number, label: string) => void;
}

function cleanRelDir(raw: string): string {
  return raw
    .replace(/\\/g, "/")
    .split("/")
    .map((s) => s.trim())
    .filter((s) => s && s !== "." && s !== "..")
    .join("/");
}

export default function MoveToFolderModal({
  request,
  roots,
  videos,
  virtualFolders,
  onClose,
  onMoveVideos,
  onMoveFolder,
  onCreateFolder,
  onRenameRoot,
  onSetGroupLabel,
}: Props) {
  const enabledRoots = useMemo(() => roots.filter((r) => r.enabled), [roots]);
  const fallbackRootId = enabledRoots[0]?.id ?? roots[0]?.id ?? 0;

  const initRoot =
    request.kind === "rename_root" || request.kind === "set_group_label"
      ? request.rootId
      : request.kind === "move_folder"
        ? request.srcRelDir === ""
          ? (enabledRoots.find((r) => r.id !== request.srcRootId)?.id ?? request.srcRootId)
          : request.srcRootId
        : request.initialRootId || fallbackRootId;

  const initDir =
    request.kind === "rename_root"
      ? request.currentName
      : request.kind === "set_group_label"
        ? request.currentLabel
        : request.kind === "move_folder"
          ? request.srcRelDir === ""
            ? (request.srcName ?? "")
            : request.srcRelDir
          : request.kind === "create_folder"
            ? request.parentRelDir
              ? `${request.parentRelDir}/`
              : ""
            : request.initialRelDir;

  const [targetRootId, setTargetRootId] = useState<number>(initRoot);
  const [targetDir, setTargetDir] = useState<string>(initDir);

  const selectableRoots = useMemo(() => {
    const base = enabledRoots.length > 0 ? enabledRoots : roots;
    if (request.kind === "move_folder" && request.srcRelDir === "") {
      return base.filter((r) => r.id !== request.srcRootId);
    }
    return base;
  }, [enabledRoots, roots, request]);

  // Gather all existing subfolders under targetRootId for quick selection
  const existingDirs = useMemo(() => {
    if (request.kind === "rename_root") return [];
    const set = new Set<string>();
    for (const vf of virtualFolders) {
      if (vf.rootId === targetRootId && vf.relDir) {
        const parts = vf.relDir.split("/");
        for (let i = 1; i <= parts.length; i++) {
          set.add(parts.slice(0, i).join("/"));
        }
      }
    }
    for (const v of videos) {
      if (effectiveRootId(v) !== targetRootId) continue;
      const d = effectiveRelDir(v);
      if (!d) continue;
      const parts = d.split("/");
      for (let i = 1; i <= parts.length; i++) {
        set.add(parts.slice(0, i).join("/"));
      }
    }
    if (request.kind === "move_folder" && request.srcRelDir && targetRootId === request.srcRootId) {
      const src = request.srcRelDir;
      for (const item of [...set]) {
        if (item === src || item.startsWith(`${src}/`)) {
          set.delete(item);
        }
      }
    }
    return [...set].sort(naturalCompare);
  }, [targetRootId, virtualFolders, videos, request]);

  const title =
    request.kind === "rename_root"
      ? `重命名目录「${request.currentName}」`
      : request.kind === "set_group_label"
        ? `设置目录分类标签 · ${request.rootName}`
        : request.kind === "create_folder"
          ? "新建虚拟子分类"
          : request.kind === "move_folder"
            ? request.srcRelDir
              ? `移动 / 重命名目录「${request.srcRelDir}」`
              : `移动目录「${request.srcName ?? ""}」到其他分类`
            : `移动到虚拟目录 · ${request.label}`;

  const cleaned =
    request.kind === "rename_root" || request.kind === "set_group_label"
      ? targetDir.trim()
      : cleanRelDir(targetDir);
  const canSubmit =
    request.kind === "set_group_label"
      ? true
      : request.kind === "rename_root"
        ? cleaned.length > 0
        : targetRootId > 0 &&
          (request.kind === "create_folder" ? cleaned.length > 0 : true) &&
          !(request.kind === "move_folder" && request.srcRelDir === "" && targetRootId === request.srcRootId);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    if (request.kind === "set_group_label") {
      onSetGroupLabel(request.rootId, cleaned);
    } else if (request.kind === "rename_root") {
      onRenameRoot(request.rootId, cleaned);
    } else if (request.kind === "create_folder") {
      onCreateFolder(targetRootId, cleaned);
    } else if (request.kind === "move_folder") {
      onMoveFolder(request.srcRootId, request.srcRelDir, targetRootId, cleaned);
    } else {
      onMoveVideos(request.paths, targetRootId, cleaned);
    }
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card move-folder-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose}>
            <Icon name="close" size={16} />
          </button>
        </div>

        <form className="modal-body move-folder-body" onSubmit={handleSubmit}>
          <div className="virtual-hint-box">
            <Icon name="info" size={14} />
            <span>
              <strong>安全虚拟映射：</strong>仅调整播放器「目录分类」中的展示名称或位置，<strong>不会</strong>移动或修改磁盘上的任何真实文件，且随备份同步迁移。
            </span>
          </div>

          {request.kind === "set_group_label" ? (
            <>
              <label className="move-field">
                <span>分类标题（留空则取消分组，归入默认目录）</span>
                <input
                  autoFocus
                  value={targetDir}
                  onChange={(e) => setTargetDir(e.target.value)}
                  placeholder="例如：系列合集、外接硬盘、精选收藏…"
                />
              </label>
              <div className="move-quick-section">
                <div className="move-quick-head">
                  <span>快速选择标签</span>
                  {targetDir.trim() && (
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => setTargetDir("")}
                    >
                      清空标签
                    </button>
                  )}
                </div>
                <div className="group-preset-chips">
                  {Array.from(
                    new Set([
                      ...request.existingLabels,
                      "系列合集",
                      "常用磁盘",
                      "精选收藏",
                      "归档资源",
                    ]),
                  ).map((lbl) => (
                    <button
                      key={lbl}
                      type="button"
                      className={`genre-chip ${targetDir.trim() === lbl ? "active" : ""}`}
                      onClick={() => setTargetDir(lbl)}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : request.kind === "rename_root" ? (
            <label className="move-field">
              <span>新的目录显示名称</span>
              <input
                autoFocus
                value={targetDir}
                onChange={(e) => setTargetDir(e.target.value)}
                placeholder="输入新名称…"
              />
            </label>
          ) : (
            <>
              <label className="move-field">
                <span>目标根目录</span>
                <select
                  value={targetRootId}
                  onChange={(e) => setTargetRootId(Number(e.target.value))}
                >
                  {selectableRoots.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="move-field">
                <span>
                  {request.kind === "create_folder"
                    ? "新分类路径（支持用 / 创建多级目录，例如：精选/2026）"
                    : request.kind === "move_folder"
                      ? "目标完整路径（改末段即重命名；留空则合并到目标根目录顶层）"
                      : "目标子目录路径（留空表示放到根目录顶层，或输入新路径自动创建）"}
                </span>
                <input
                  autoFocus
                  value={targetDir}
                  onChange={(e) => setTargetDir(e.target.value)}
                  placeholder={
                    request.kind === "create_folder"
                      ? "例如：精选收藏 或 2026/剧情"
                      : "留空为根目录顶层，或输入如：精选/高分"
                  }
                />
              </label>

              <div className="move-quick-section">
                <div className="move-quick-head">
                  <span>快速选择已有目录</span>
                  {request.kind !== "create_folder" && (
                    <button
                      type="button"
                      className={`mini-btn ${cleaned === "" ? "primary" : ""}`}
                      onClick={() => setTargetDir("")}
                    >
                      根目录顶层
                    </button>
                  )}
                </div>
                {existingDirs.length === 0 ? (
                  <p className="muted-tip">该根目录下暂无子目录，可在上方直接输入新目录名自动创建。</p>
                ) : (
                  <div className="move-quick-list">
                    {existingDirs.map((dir) => {
                      const active = cleaned === dir;
                      return (
                        <button
                          key={dir}
                          type="button"
                          className={`move-dir-item ${active ? "active" : ""}`}
                          onClick={() => {
                            if (request.kind === "move_folder") {
                              const base = request.srcRelDir
                                ? (request.srcRelDir.split("/").pop() ?? "")
                                : (request.srcName ?? "");
                              setTargetDir(base ? `${dir}/${base}` : dir);
                            } else if (request.kind === "create_folder") {
                              setTargetDir(`${dir}/`);
                            } else {
                              setTargetDir(dir);
                            }
                          }}
                        >
                          <Icon name="folder" size={14} />
                          <span>{dir}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          <div className="move-modal-footer">
            <button type="button" onClick={onClose}>
              取消
            </button>
            <button type="submit" className="primary" disabled={!canSubmit}>
              {request.kind === "set_group_label"
                ? cleaned
                  ? "保存分类标签"
                  : "取消分组"
                : request.kind === "rename_root"
                  ? "保存名称"
                  : request.kind === "create_folder"
                    ? "创建虚拟目录"
                    : request.kind === "move_folder"
                      ? "确认移动 / 重命名"
                      : `移动到此处 (${request.paths.length})`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
