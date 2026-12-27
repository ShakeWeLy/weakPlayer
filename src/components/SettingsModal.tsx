import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { formatBytes, formatDateTime, isVirtualRoot, localDateKey } from "../format";
import Icon from "../icons";
import type {
  AppConfig,
  CacheStats,
  DiagnosticLogEntry,
  DiagnosticLogsPayload,
  EnvironmentInfo,
  MediaRoot,
  ScraperHealthInfo,
  ThemeMode,
} from "../types";

interface Props {
  config: AppConfig;
  env: EnvironmentInfo | null;
  roots: MediaRoot[];
  onSaveConfig: (next: AppConfig) => void;
  onAddRoot: () => void;
  onRemoveRoot: (id: number) => void;
  onToggleRoot: (id: number, enabled: boolean) => void;
  onScanRoot: (id: number) => void;
  onRelocateRoot: (root: MediaRoot) => void;
  onRestored?: () => void;
  onToast?: (msg: string) => void;
  onError?: (msg: string) => void;
  onClose: () => void;
}

type SettingsTab = "library" | "scraper" | "playback" | "subtitle" | "appearance" | "diagnostics";

const ALL_SCRAPER_SITES = [
  { id: "fanza", label: "FANZA / DMM（高清封面·需日区代理）" },
  { id: "javdb", label: "JavDB（中文标题·评分·演员）" },
  { id: "javbus", label: "JavBus（快速·无码·磁力·头像）" },
  { id: "javlibrary", label: "JavLibrary（权威评分）" },
  { id: "mgstage", label: "MGStage（素人番号优先）" },
  { id: "jav321", label: "JAV321（DMM 高清封面镜像）" },
  { id: "avsox", label: "AVSOX（无码补充）" },
  { id: "fc2", label: "FC2 / FC2PPVDB（FC2 专用）" },
] as const;

export default function SettingsModal({
  config,
  env,
  roots,
  onSaveConfig,
  onAddRoot,
  onRemoveRoot,
  onToggleRoot,
  onScanRoot,
  onRelocateRoot,
  onRestored,
  onToast,
  onError,
  onClose,
}: Props) {
  const [tab, setTab] = useState<SettingsTab>("library");
  const [cache, setCache] = useState<CacheStats | null>(null);
  const [excludedText, setExcludedText] = useState(config.excludedFolders.join(", "));
  const [clearing, setClearing] = useState(false);
  const [busyExport, setBusyExport] = useState(false);
  const [diagLogs, setDiagLogs] = useState<DiagnosticLogEntry[]>([]);
  const [diagLogFile, setDiagLogFile] = useState<string | null>(null);
  const [diagLevel, setDiagLevel] = useState<"all" | "error" | "warn" | "info">("all");
  const [scraperHealth, setScraperHealth] = useState<ScraperHealthInfo | null>(null);
  const [checkingScraper, setCheckingScraper] = useState(false);

  const checkScraperEngine = async () => {
    setCheckingScraper(true);
    try {
      const info = await invoke<ScraperHealthInfo>("check_scraper_env");
      setScraperHealth(info);
      onToast?.(`刮削引擎就绪：jav_scraper v${info.version}（${info.sites.length} 个站点）`);
    } catch (e) {
      setScraperHealth(null);
      onError?.(String(e));
    } finally {
      setCheckingScraper(false);
    }
  };

  const pickScraperProjectDir = async () => {
    const picked = await open({ directory: true, title: "选择 weakJavaMetadata 项目目录" });
    if (typeof picked === "string") {
      onSaveConfig({ ...config, scraperProjectDir: picked });
    }
  };

  const pickScraperPython = async () => {
    const picked = await open({ directory: false, title: "选择 Python 解释器（如 .venv/bin/python）" });
    if (typeof picked === "string") {
      onSaveConfig({ ...config, scraperPythonPath: picked });
    }
  };

  const toggleScraperSite = (siteId: string) => {
    const cur = config.scraperSites;
    const next = cur.includes(siteId) ? cur.filter((s) => s !== siteId) : [...cur, siteId];
    onSaveConfig({ ...config, scraperSites: next });
  };

  const loadDiagLogs = useCallback(() => {
    invoke<DiagnosticLogsPayload>("get_diagnostic_logs")
      .then((res) => {
        setDiagLogs(res.entries);
        setDiagLogFile(res.logFile);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    invoke<CacheStats>("get_cache_stats")
      .then(setCache)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (tab === "diagnostics") {
      loadDiagLogs();
    }
  }, [tab, loadDiagLogs]);

  const pickFile = async (key: "libmpvPath" | "ffmpegPath") => {
    const picked = await open({ directory: false });
    if (typeof picked === "string") {
      onSaveConfig({ ...config, [key]: picked });
    }
  };

  const pickScreenshotDir = async () => {
    const picked = await open({ directory: true });
    if (typeof picked === "string") {
      onSaveConfig({ ...config, screenshotDir: picked });
    }
  };

  const saveExcluded = () => {
    const list = excludedText
      .split(/[,，\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    onSaveConfig({ ...config, excludedFolders: list });
  };

  const clearCache = async (rebuild: boolean) => {
    setClearing(true);
    try {
      const next = await invoke<CacheStats>("clear_thumb_cache", { rebuild });
      setCache(next);
    } finally {
      setClearing(false);
    }
  };

  const handleBackupJson = async () => {
    setBusyExport(true);
    try {
      const target = await save({
        title: "导出 weakPlayer 整库 JSON 备份（含影院元数据）",
        defaultPath: `weakPlayer-backup-${localDateKey()}.json`,
        filters: [{ name: "JSON 备份", extensions: ["json"] }],
      });
      if (!target) return;
      await invoke("export_backup_json", { targetPath: target });
      onToast?.("已成功导出整库 JSON 备份（含元数据与收藏演员）");
    } catch (e) {
      onError?.(String(e));
    } finally {
      setBusyExport(false);
    }
  };

  const handleExportMigrationZip = async () => {
    setBusyExport(true);
    try {
      const target = await save({
        title: "导出完整跨机迁移包（数据库 + 封面 + 演员头像 + 截图）",
        defaultPath: `weakPlayer-migration-${localDateKey()}.zip`,
        filters: [{ name: "ZIP 迁移包", extensions: ["zip"] }],
      });
      if (!target) return;
      onToast?.("正在打包数据库、封面、演员头像与截图，请稍候…");
      const summary = await invoke<string>("export_migration_zip", { targetPath: target });
      onToast?.(summary);
    } catch (e) {
      onError?.(String(e));
    } finally {
      setBusyExport(false);
    }
  };

  const handleImportMigrationZip = async () => {
    setBusyExport(true);
    try {
      const source = await open({
        multiple: false,
        title: "选择 weakPlayer 完整迁移包 (.zip)",
        filters: [{ name: "ZIP 迁移包", extensions: ["zip"] }],
      });
      if (typeof source !== "string") return;
      onToast?.("正在导入迁移包并自动重定位路径…");
      const summary = await invoke<string>("import_migration_zip", { sourcePath: source });
      onRestored?.();
      onToast?.(summary);
    } catch (e) {
      onError?.(String(e));
    } finally {
      setBusyExport(false);
    }
  };

  const handleOpenDataDir = async () => {
    try {
      await invoke("open_data_dir");
    } catch (e) {
      onError?.(String(e));
    }
  };

  const handleRestoreJson = async () => {
    setBusyExport(true);
    try {
      const source = await open({
        multiple: false,
        title: "选择 weakPlayer JSON 备份文件",
        filters: [{ name: "JSON 备份", extensions: ["json"] }],
      });
      if (typeof source !== "string") return;
      const summary = await invoke<string>("import_backup_json", { sourcePath: source });
      onRestored?.();
      onToast?.(summary);
    } catch (e) {
      onError?.(String(e));
    } finally {
      setBusyExport(false);
    }
  };

  const handleExportDiaryCsv = async () => {
    setBusyExport(true);
    try {
      const target = await save({
        title: "导出观影日记为 CSV",
        defaultPath: `weakPlayer-diary-${localDateKey()}.csv`,
        filters: [{ name: "CSV 表格", extensions: ["csv"] }],
      });
      if (!target) return;
      await invoke("export_diary_csv", { targetPath: target });
      onToast?.("已导出观影日记 CSV（支持 Excel / Numbers 打开）");
    } catch (e) {
      onError?.(String(e));
    } finally {
      setBusyExport(false);
    }
  };

  const handleExportReviewsMd = async () => {
    setBusyExport(true);
    try {
      const target = await save({
        title: "导出影评、片段与台词归档 (Markdown)",
        defaultPath: `weakPlayer-reviews-${localDateKey()}.md`,
        filters: [{ name: "Markdown 文档", extensions: ["md"] }],
      });
      if (!target) return;
      await invoke("export_reviews_markdown", { targetPath: target });
      onToast?.("已导出影评与台词 Markdown 归档");
    } catch (e) {
      onError?.(String(e));
    } finally {
      setBusyExport(false);
    }
  };

  const handleExportDiagLogs = async () => {
    try {
      const target = await save({
        title: "导出诊断日志",
        defaultPath: `weakPlayer-diagnostics-${localDateKey()}.log`,
        filters: [{ name: "日志文件", extensions: ["log", "txt"] }],
      });
      if (!target) return;
      await invoke("export_diagnostic_logs", { targetPath: target });
      onToast?.("已导出诊断日志文件");
    } catch (e) {
      onError?.(String(e));
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card settings-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>设置中心</h2>
          <div className="settings-tabs">
            {(
              [
                ["library", "媒体库"],
                ["scraper", "影院刮削"],
                ["playback", "播放与解码"],
                ["subtitle", "字幕与音轨"],
                ["appearance", "外观与引擎"],
                ["diagnostics", "诊断日志"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                className={`tab-btn ${tab === k ? "active" : ""}`}
                onClick={() => setTab(k)}
              >
                {label}
              </button>
            ))}
          </div>
          <button className="icon-btn" onClick={onClose}>
            <Icon name="close" size={16} />
          </button>
        </div>

        <div className="modal-body">
          {tab === "library" && (
            <>
              <section className="settings-group">
                <div className="group-head">
                  <h3>媒体根目录（纯索引原路径，不复制文件）</h3>
                  <button className="primary small" onClick={onAddRoot}>
                    <Icon name="folderPlus" size={14} />
                    添加目录
                  </button>
                </div>
                {roots.length === 0 ? (
                  <p className="muted-tip">尚未添加任何目录。添加后，各级子文件夹会自动映射为视频分类。</p>
                ) : (
                  <div className="root-manager">
                    {roots.map((r) => {
                      const virtual = isVirtualRoot(r);
                      return (
                        <div key={r.id} className="root-item">
                          <input
                            type="checkbox"
                            className="switch"
                            checked={r.enabled}
                            onChange={(e) => onToggleRoot(r.id, e.target.checked)}
                          />
                          <div className="root-item-info">
                            <strong>
                              {r.name}
                              {virtual && <em className="mini-tag accent">虚拟分类</em>}
                              {!virtual && !r.available && <em className="offline-tag">离线</em>}
                            </strong>
                            <small title={virtual ? "仅在播放器内生效的顶层虚拟分类" : r.path}>
                              {virtual ? "顶层虚拟目录映射（不占用磁盘路径）" : r.path}
                            </small>
                          </div>
                          {!virtual && (
                            <>
                              <button
                                className={`mini-btn ${!r.available ? "primary" : ""}`}
                                onClick={() => onRelocateRoot(r)}
                                title="更换硬盘或跨 Mac/Windows 迁移后，重新指定此目录的新路径（完整保留全部进度、评分与元数据）"
                              >
                                重定位
                              </button>
                              <button className="mini-btn" onClick={() => onScanRoot(r.id)} title="扫描">
                                <Icon name="refresh" size={13} />
                              </button>
                            </>
                          )}
                          <button
                            className="mini-btn danger"
                            onClick={() => onRemoveRoot(r.id)}
                            title={virtual ? "删除此虚拟分类（视频将还原回原磁盘目录）" : "仅移除媒体库索引"}
                          >
                            <Icon name="trash" size={13} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              <section className="settings-group">
                <h3>文件夹排除规则</h3>
                <div className="setting-row">
                  <div className="path-col">
                    <strong>扫描时忽略以下名称的子文件夹</strong>
                    <small>用逗号分隔，例如：@eaDir, .Trash, temp, 缓存</small>
                  </div>
                  <div className="inline-save">
                    <input
                      value={excludedText}
                      onChange={(e) => setExcludedText(e.target.value)}
                      onBlur={saveExcluded}
                      placeholder="@eaDir, .Trash"
                    />
                    <button className="small" onClick={saveExcluded}>
                      应用
                    </button>
                  </div>
                </div>
              </section>

              <section className="settings-group">
                <h3>缩略图缓存管理</h3>
                <div className="setting-row">
                  <div>
                    <strong>
                      本地封面缓存：
                      {cache ? `${cache.fileCount} 张 · ${formatBytes(cache.totalBytes)}` : "统计中…"}
                    </strong>
                    <small>{env?.thumbsDir}</small>
                  </div>
                  <div className="row-ops">
                    <button className="small" disabled={clearing} onClick={() => void clearCache(false)}>
                      仅清空
                    </button>
                    <button className="small primary" disabled={clearing} onClick={() => void clearCache(true)}>
                      清理并重建
                    </button>
                  </div>
                </div>
              </section>

              <section className="settings-group">
                <h3>便携数据与跨电脑迁移</h3>
                <div className="setting-row">
                  <div className="path-col">
                    <strong>应用数据目录（含数据库、封面、演员头像与便携截图）</strong>
                    <small>{env?.appDataDir ?? "加载中…"}（跨 Mac / 换用户名启动时自动重定位路径）</small>
                  </div>
                  <button className="small" onClick={() => void handleOpenDataDir()}>
                    在访达打开
                  </button>
                </div>

                <div className="setting-row">
                  <div>
                    <strong>一键完整迁移包（.zip，支持增量合并导入）</strong>
                    <small>打包数据库、高清封面、演员头像、官方预览图、便携截图与缓存；导入时智能增量合并，不覆盖本地已有资源、更新评价与系统路径</small>
                  </div>
                  <div className="row-ops">
                    <button className="small primary" disabled={busyExport} onClick={() => void handleExportMigrationZip()}>
                      <Icon name="download" size={13} />
                      导出迁移包
                    </button>
                    <button className="small" disabled={busyExport} onClick={() => void handleImportMigrationZip()}>
                      <Icon name="upload" size={13} />
                      导入迁移包
                    </button>
                  </div>
                </div>

                <div className="setting-row">
                  <div>
                    <strong>轻量结构化备份（JSON）</strong>
                    <small>包含元数据、收藏演员、观影日记、评分评价、书签、播放列表、进度与配置（不含图片文件）</small>
                  </div>
                  <div className="row-ops">
                    <button className="small" disabled={busyExport} onClick={() => void handleBackupJson()}>
                      <Icon name="download" size={13} />
                      导出 JSON
                    </button>
                    <button className="small" disabled={busyExport} onClick={() => void handleRestoreJson()}>
                      <Icon name="upload" size={13} />
                      恢复 JSON
                    </button>
                  </div>
                </div>
                <div className="setting-row">
                  <div>
                    <strong>观影日记与影评归档</strong>
                    <small>将日记导出为 Excel 兼容 CSV，或把影评与台词导出为 Markdown 笔记</small>
                  </div>
                  <div className="row-ops">
                    <button className="small" disabled={busyExport} onClick={() => void handleExportDiaryCsv()}>
                      导出日记 CSV
                    </button>
                    <button className="small" disabled={busyExport} onClick={() => void handleExportReviewsMd()}>
                      导出影评 MD
                    </button>
                  </div>
                </div>
              </section>
            </>
          )}

          {tab === "scraper" && (
            <>
              <section className="settings-group">
                <div className="group-head">
                  <h3>jav_scraper 刮削引擎（weakJavaMetadata）</h3>
                  <button
                    className="primary small"
                    disabled={checkingScraper}
                    onClick={() => void checkScraperEngine()}
                  >
                    <Icon name="wand" size={14} />
                    {checkingScraper ? "检测中…" : "测试刮削引擎"}
                  </button>
                </div>

                <div className="setting-row">
                  <div className="path-col">
                    <strong>
                      内置独立刮削引擎（零 Python 依赖 Sidecar）
                      <span className={`status-dot ${env?.scraperSidecarPath ? "ok" : "miss"}`}>
                        {env?.scraperSidecarPath ? "已内置就绪" : "开发模式（使用本机 Python）"}
                      </span>
                    </strong>
                    <small>
                      {env?.scraperSidecarPath ??
                        "未内置独立二进制时，自动使用下方 weakJavaMetadata 项目与 Python 解释器"}
                    </small>
                  </div>
                </div>

                <div className="setting-row">
                  <div className="path-col">
                    <strong>
                      weakJavaMetadata 项目目录（可选覆盖）
                      <span className={`status-dot ${env?.scraperProjectDir ? "ok" : "miss"}`}>
                        {env?.scraperProjectDir ? "已自动发现" : "未找到"}
                      </span>
                    </strong>
                    <small>{config.scraperProjectDir ?? env?.scraperProjectDir ?? "留空自动检测同级 weakJavaMetadata 目录"}</small>
                  </div>
                  <div className="row-ops">
                    <button className="small" onClick={() => void pickScraperProjectDir()}>
                      选择目录
                    </button>
                    {config.scraperProjectDir && (
                      <button
                        className="mini-btn"
                        onClick={() => onSaveConfig({ ...config, scraperProjectDir: null })}
                      >
                        自动
                      </button>
                    )}
                  </div>
                </div>

                <div className="setting-row">
                  <div className="path-col">
                    <strong>
                      Python 解释器
                      <span className={`status-dot ${env?.scraperPythonPath ? "ok" : "miss"}`}>
                        {env?.scraperPythonPath ? "已就绪" : "未找到"}
                      </span>
                    </strong>
                    <small>{config.scraperPythonPath ?? env?.scraperPythonPath ?? "优先自动使用项目内 .venv/bin/python"}</small>
                  </div>
                  <div className="row-ops">
                    <button className="small" onClick={() => void pickScraperPython()}>
                      选择文件
                    </button>
                    {config.scraperPythonPath && (
                      <button
                        className="mini-btn"
                        onClick={() => onSaveConfig({ ...config, scraperPythonPath: null })}
                      >
                        自动
                      </button>
                    )}
                  </div>
                </div>

                {scraperHealth && (
                  <p className="muted-tip">
                    引擎正常：jav_scraper v{scraperHealth.version} · 已注册站点：{scraperHealth.sites.join(", ")}
                  </p>
                )}
              </section>

              <section className="settings-group">
                <h3>网络代理与站点策略</h3>
                <div className="setting-row">
                  <div>
                    <strong>HTTP / SOCKS5 代理地址</strong>
                    <small>留空则继承系统环境变量（如 http_proxy）；访问 FANZA 建议使用日本节点</small>
                  </div>
                  <input
                    value={config.scraperProxy ?? ""}
                    placeholder="例如 http://127.0.0.1:7897"
                    onChange={(e) =>
                      onSaveConfig({
                        ...config,
                        scraperProxy: e.target.value.trim() ? e.target.value : null,
                      })
                    }
                    style={{ width: 240 }}
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <strong>JavDB 会话 Cookie（可选）</strong>
                    <small>遇到 JavDB 登录限制时，填入浏览器中的 _jdb_session 或完整 Cookie 串</small>
                  </div>
                  <input
                    type="password"
                    value={config.scraperJavdbCookie ?? ""}
                    placeholder="可选，如 _jdb_session=..."
                    onChange={(e) =>
                      onSaveConfig({
                        ...config,
                        scraperJavdbCookie: e.target.value.trim() ? e.target.value : null,
                      })
                    }
                    style={{ width: 240 }}
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <strong>刮削后自动应用高清封面到海报墙</strong>
                    <small>将下载到本地的高清封面替换默认的 ffmpeg 截帧缩略图</small>
                  </div>
                  <input
                    type="checkbox"
                    className="switch"
                    checked={config.scraperApplyCover}
                    onChange={(e) => onSaveConfig({ ...config, scraperApplyCover: e.target.checked })}
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <strong>刮削后自动填入「番号 + 标题」为显示名称</strong>
                    <small>不会修改磁盘原文件名，且不覆盖你手动编辑过的自定义名称</small>
                  </div>
                  <input
                    type="checkbox"
                    className="switch"
                    checked={config.scraperApplyTitle}
                    onChange={(e) => onSaveConfig({ ...config, scraperApplyTitle: e.target.checked })}
                  />
                </div>
              </section>

              <section className="settings-group">
                <div className="group-head">
                  <h3>指定启用站点（全不勾选 = 按番号类型智能自动调度）</h3>
                  {config.scraperSites.length > 0 && (
                    <button
                      className="mini-btn"
                      onClick={() => onSaveConfig({ ...config, scraperSites: [] })}
                    >
                      恢复智能自动
                    </button>
                  )}
                </div>
                <div className="scraper-site-grid">
                  {ALL_SCRAPER_SITES.map((s) => (
                    <label key={s.id} className="scraper-site-item">
                      <input
                        type="checkbox"
                        checked={config.scraperSites.includes(s.id)}
                        onChange={() => toggleScraperSite(s.id)}
                      />
                      <span>{s.label}</span>
                    </label>
                  ))}
                </div>
              </section>
            </>
          )}

          {tab === "playback" && (
            <>
              <section className="settings-group">
                <h3>播放与解码</h3>
                <div className="setting-row">
                  <div>
                    <strong>硬件加速解码</strong>
                    <small>自动使用 VideoToolbox / D3D11 / VAAPI 硬解，大幅降低 4K CPU 占用</small>
                  </div>
                  <input
                    type="checkbox"
                    className="switch"
                    checked={config.hwdec}
                    onChange={(e) => onSaveConfig({ ...config, hwdec: e.target.checked })}
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <strong>自动恢复上次播放进度</strong>
                    <small>打开已看过的视频时自动从上次暂停位置续播</small>
                  </div>
                  <input
                    type="checkbox"
                    className="switch"
                    checked={config.autoResume}
                    onChange={(e) => onSaveConfig({ ...config, autoResume: e.target.checked })}
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <strong>默认音量（{Math.round(config.volume)}%）</strong>
                    <small>支持最高 150% 软件增益</small>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={150}
                    step={5}
                    value={config.volume}
                    onChange={(e) => onSaveConfig({ ...config, volume: Number(e.target.value) })}
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <strong>默认倍速</strong>
                    <small>加载新视频时使用的播放速度</small>
                  </div>
                  <select
                    value={config.defaultSpeed}
                    onChange={(e) => onSaveConfig({ ...config, defaultSpeed: Number(e.target.value) })}
                  >
                    {[0.75, 1, 1.25, 1.5, 2].map((sp) => (
                      <option key={sp} value={sp}>
                        {sp}x
                      </option>
                    ))}
                  </select>
                </div>

                <div className="setting-row">
                  <div>
                    <strong>默认画面比例</strong>
                    <small>默认保持视频原始比例</small>
                  </div>
                  <select
                    value={config.defaultAspect}
                    onChange={(e) => onSaveConfig({ ...config, defaultAspect: e.target.value })}
                  >
                    <option value="-1">原始比例（自动）</option>
                    <option value="16:9">16:9</option>
                    <option value="4:3">4:3</option>
                    <option value="2.35:1">2.35:1</option>
                  </select>
                </div>

                <div className="setting-row">
                  <div>
                    <strong>播放结束行为</strong>
                    <small>当前视频播放到结尾时的默认动作</small>
                  </div>
                  <select
                    value={config.endAction}
                    onChange={(e) =>
                      onSaveConfig({
                        ...config,
                        endAction: e.target.value as AppConfig["endAction"],
                        autoNext: e.target.value === "next",
                      })
                    }
                  >
                    <option value="next">自动播放下一集</option>
                    <option value="loop">单曲循环</option>
                    <option value="stop">停留在结尾</option>
                  </select>
                </div>

                <div className="setting-row">
                  <div>
                    <strong>方向键快进 / 快退步长</strong>
                    <small>按 ← / → 跳转的秒数</small>
                  </div>
                  <select
                    value={config.seekStep}
                    onChange={(e) => onSaveConfig({ ...config, seekStep: Number(e.target.value) })}
                  >
                    <option value={5}>5 秒</option>
                    <option value={10}>10 秒</option>
                    <option value={15}>15 秒</option>
                    <option value={30}>30 秒</option>
                  </select>
                </div>

                <div className="setting-row">
                  <div>
                    <strong>截图保存目录</strong>
                    <small>{config.screenshotDir ?? env?.defaultScreenshotDir ?? "默认图片目录"}</small>
                  </div>
                  <button className="small" onClick={pickScreenshotDir}>
                    更改目录
                  </button>
                </div>
              </section>
            </>
          )}

          {tab === "subtitle" && (
            <>
              <section className="settings-group">
                <h3>字幕与音轨默认偏好</h3>
                <div className="setting-row">
                  <div>
                    <strong>自动加载同目录外挂字幕</strong>
                    <small>自动匹配同名及多语言后缀（如 .zh.srt / .ass）</small>
                  </div>
                  <input
                    type="checkbox"
                    className="switch"
                    checked={config.autoLoadSubs}
                    onChange={(e) => onSaveConfig({ ...config, autoLoadSubs: e.target.checked })}
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <strong>首选字幕语言（slang）</strong>
                    <small>按优先级逗号分隔</small>
                  </div>
                  <input
                    value={config.defaultSubLang}
                    onChange={(e) => onSaveConfig({ ...config, defaultSubLang: e.target.value })}
                    style={{ width: 220 }}
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <strong>首选音轨语言（alang）</strong>
                    <small>多音轨视频优先选择的语言代码</small>
                  </div>
                  <input
                    value={config.defaultAudioLang}
                    onChange={(e) => onSaveConfig({ ...config, defaultAudioLang: e.target.value })}
                    style={{ width: 220 }}
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <strong>默认字幕字体</strong>
                    <small>留空使用系统默认无衬线字体（如 PingFang SC / Microsoft YaHei）</small>
                  </div>
                  <input
                    value={config.subFont}
                    placeholder="系统默认"
                    onChange={(e) => onSaveConfig({ ...config, subFont: e.target.value })}
                    style={{ width: 200 }}
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <strong>默认字幕颜色与编码</strong>
                    <small>解决老旧 GBK / Big5 外挂字幕乱码</small>
                  </div>
                  <div className="row-ops">
                    <input
                      type="color"
                      value={config.subColor}
                      onChange={(e) => onSaveConfig({ ...config, subColor: e.target.value })}
                      title="字幕文字颜色"
                    />
                    <select
                      value={config.subCodepage}
                      onChange={(e) => onSaveConfig({ ...config, subCodepage: e.target.value })}
                    >
                      <option value="auto">自动检测编码</option>
                      <option value="utf-8">UTF-8</option>
                      <option value="gb18030">简体中文 (GB18030/GBK)</option>
                      <option value="big5">繁体中文 (Big5)</option>
                      <option value="shift_jis">日文 (Shift-JIS)</option>
                    </select>
                  </div>
                </div>

                <div className="setting-row">
                  <div>
                    <strong>强制覆盖 ASS / SSA 字幕原样式</strong>
                    <small>开启后忽略 ASS 内置字体与字号，强制使用你设定的字体、颜色与大小</small>
                  </div>
                  <input
                    type="checkbox"
                    className="switch"
                    checked={config.subAssOverride}
                    onChange={(e) => onSaveConfig({ ...config, subAssOverride: e.target.checked })}
                  />
                </div>
              </section>
            </>
          )}

          {tab === "appearance" && (
            <>
              <section className="settings-group">
                <h3>外观主题</h3>
                <div className="setting-row">
                  <div>
                    <strong>主题模式（浅粉 / 浅紫配色）</strong>
                    <small>支持跟随系统或手动锁定浅色 / 深色影院风格</small>
                  </div>
                  <select
                    value={config.theme}
                    onChange={(e) => onSaveConfig({ ...config, theme: e.target.value as ThemeMode })}
                  >
                    <option value="system">跟随系统</option>
                    <option value="light">浅色粉紫</option>
                    <option value="dark">深色影院</option>
                  </select>
                </div>

                <div className="setting-row">
                  <div>
                    <strong>视频库默认视图</strong>
                    <small>海报卡片网格或紧凑详情列表</small>
                  </div>
                  <select
                    value={config.viewMode}
                    onChange={(e) =>
                      onSaveConfig({ ...config, viewMode: e.target.value as "grid" | "list" })
                    }
                  >
                    <option value="grid">海报墙网格</option>
                    <option value="list">详情列表</option>
                  </select>
                </div>
                <div className="setting-row">
                  <div>
                    <strong>海报墙悬停动态预览</strong>
                    <small>鼠标停留在海报卡片上约 0.6 秒时，自动轮播官方预览剧照</small>
                  </div>
                  <input
                    type="checkbox"
                    className="switch"
                    checked={config.hoverPreview}
                    onChange={(e) => onSaveConfig({ ...config, hoverPreview: e.target.checked })}
                  />
                </div>
              </section>

              <section className="settings-group">
                <h3>底层引擎与版本</h3>
                <div className="setting-row">
                  <div className="path-col">
                    <strong>
                      libmpv 动态库
                      <span className={`status-dot ${env?.libmpvPath ? "ok" : "miss"}`}>
                        {env?.libmpvPath ? "已就绪" : "未找到"}
                      </span>
                    </strong>
                    <small>{env?.libmpvPath ?? "未检测到，请手动指定 libmpv"}</small>
                  </div>
                  <button className="small" onClick={() => void pickFile("libmpvPath")}>
                    手动指定
                  </button>
                </div>

                <div className="setting-row">
                  <div className="path-col">
                    <strong>
                      FFmpeg / FFprobe
                      <span className={`status-dot ${env?.ffmpegPath ? "ok" : "miss"}`}>
                        {env?.ffmpegPath ? "已就绪" : "未找到"}
                      </span>
                    </strong>
                    <small>{env?.ffmpegPath ?? "未检测到，不影响播放但无法生成封面缩略图"}</small>
                  </div>
                  <button className="small" onClick={() => void pickFile("ffmpegPath")}>
                    手动指定
                  </button>
                </div>

                <div className="setting-row">
                  <div>
                    <strong>weakPlayer v{env?.version ?? "0.1.0"}</strong>
                    <small>Tauri 2 + React + Rust + libmpv · 本地纯离线影音库</small>
                  </div>
                </div>
              </section>

              <section className="settings-group">
                <h3>播放器快捷键速查</h3>
                <div className="shortcut-grid">
                  <span><kbd>Space</kbd> 播放 / 暂停</span>
                  <span><kbd>←</kbd> / <kbd>→</kbd> 快退 / 快进</span>
                  <span><kbd>长按 →</kbd> 临时 2.5x 倍速</span>
                  <span><kbd>↑</kbd> / <kbd>↓</kbd> 音量增减</span>
                  <span><kbd>F</kbd> / 双击 切换全屏</span>
                  <span><kbd>M</kbd> 静音切换</span>
                  <span><kbd>[</kbd> / <kbd>]</kbd> 倍速调整</span>
                  <span><kbd>,</kbd> / <kbd>.</kbd> 逐帧后退 / 前进</span>
                  <span><kbd>Z</kbd> / <kbd>X</kbd> 字幕延迟 ±0.2s</span>
                  <span><kbd>B</kbd> 添加当前时间书签</span>
                  <span><kbd>PgUp</kbd>/<kbd>PgDn</kbd> 上/下章节</span>
                  <span><kbd>S</kbd> 截图保存</span>
                  <span><kbd>Esc</kbd> 关闭面板 / 返回库</span>
                </div>
              </section>
            </>
          )}

          {tab === "diagnostics" && (
            <section className="settings-group diag-panel">
              <div className="group-head">
                <div>
                  <h3>运行与 libmpv 诊断日志</h3>
                  <small>{diagLogFile ?? "捕获 mpv warn/error、硬解与文件探测异常"}</small>
                </div>
                <div className="row-ops">
                  <select
                    value={diagLevel}
                    onChange={(e) => setDiagLevel(e.target.value as typeof diagLevel)}
                    aria-label="日志级别筛选"
                  >
                    <option value="all">全部级别 ({diagLogs.length})</option>
                    <option value="error">仅错误 (Error)</option>
                    <option value="warn">仅警告 (Warn)</option>
                    <option value="info">仅信息 (Info)</option>
                  </select>
                  <button className="small" onClick={loadDiagLogs} title="刷新日志">
                    <Icon name="refresh" size={13} />
                  </button>
                  <button
                    className="small"
                    onClick={() => {
                      const text = diagLogs
                        .map((e) => `[${formatDateTime(e.timestamp)}][${e.level.toUpperCase()}][${e.source}] ${e.message}`)
                        .join("\n");
                      void navigator.clipboard.writeText(text);
                      onToast?.("已复制全部日志到剪贴板");
                    }}
                  >
                    复制
                  </button>
                  <button className="small primary" onClick={() => void handleExportDiagLogs()}>
                    <Icon name="download" size={13} />
                    导出日志
                  </button>
                  <button
                    className="small danger-btn"
                    onClick={async () => {
                      await invoke("clear_diagnostic_logs").catch(() => {});
                      loadDiagLogs();
                      onToast?.("已清空诊断日志");
                    }}
                  >
                    清空
                  </button>
                </div>
              </div>

              <div className="diag-list">
                {diagLogs
                  .filter((e) => diagLevel === "all" || e.level === diagLevel)
                  .slice()
                  .reverse()
                  .map((e) => (
                    <div key={e.id} className={`diag-row lvl-${e.level}`}>
                      <span className="diag-time">{formatDateTime(e.timestamp)}</span>
                      <span className={`diag-lvl ${e.level}`}>{e.level.toUpperCase()}</span>
                      <span className="diag-src">{e.source}</span>
                      <span className="diag-msg">{e.message}</span>
                    </div>
                  ))}
                {diagLogs.filter((e) => diagLevel === "all" || e.level === diagLevel).length === 0 && (
                  <p className="muted-tip">当前级别暂无日志记录。</p>
                )}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
