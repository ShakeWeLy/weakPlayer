# weakPlayer

跨平台本地视频播放器与个人影院媒体库：基于 **Tauri 2 + React + TypeScript + Rust + SQLite + libmpv**，采用单窗口沉浸式内嵌播放，支持浅粉/浅紫自适应浅色与深色主题，纯索引原路径管理本地与外置磁盘目录，并内置影院元数据刮削、观影日记、虚拟目录整理与整包跨机迁移能力。

## 核心功能

### 1. 多路径媒体库与虚拟目录映射（零磁盘改动）
- **多根目录索引**：纯索引原路径管理多个本地或外置磁盘目录，外置盘拔出时保留记录并标记「离线」；更换硬盘或跨 macOS / Windows 迁移后可一键「重定位路径」，无损保留全部观看进度、评价、截图与元数据。
- **虚拟目录整理（不改动真实文件）**：
  - 支持在左侧「目录分类」快捷创建**顶层虚拟分类**与多级虚拟子目录。
  - 支持**按住拖拽**单个/批量视频或整个文件夹进行虚拟归类、移动、重命名，随时一键还原回原磁盘目录。
  - 支持为目录设置**目录分类标签**，侧边栏采用多级 **Sticky 吸顶导航**、自动记住展开/折叠状态及精确滚动位置（退出播放不跳顶），并支持侧边栏自由拖拽调宽与最小化图标栏（`⌘\`）。
- **双视图与高级筛选**：虚拟滚动海报墙 / 列表视图自由切换，支持悬浮动态剧照轮播、正片 / 预览短片（`<10min`）筛选、未看 / 看过 / 看一半 / 已看完筛选、个人评分筛选、标签筛选与自然排序。

### 2. 全格式内嵌播放（`libmpv`）与多画面监控墙
- **全格式兼容**：支持 `.mp4`、`.mkv`、`.ts`、`.m2ts`、`.avi`、`.mov`、`.flv`、`.webm`、`.wmv`、`.mpg`、`.vob` 等主流容器与 H.264 / H.265 / AV1 / VP9 硬件解码。
- **单窗口原生内嵌**：macOS 通过原生 `CAOpenGLLayer` + `mpv_render_context` 渲染在透明 `WKWebView` 底层；Windows / Linux 通过原生窗口句柄（`wid`）嵌入 `libmpv`。
- **完整播控**：断点续播、倍速不变调（0.25x–4x）、逐帧步进、A-B 区间循环、进度条缩略图预览与书签刻度、画面比例/旋转/翻转/色彩微调、独立弹窗播放与多画面监控墙。
- **字幕与音轨**：自动挂载同目录同名及多语言外挂字幕（`.srt` / `.ass` / `.ssa` / `.vtt` / `.sub` / `.sup`），支持拖入字幕、双语副字幕、时间轴偏移（`Z`/`X`）与独立字号/样式设置。

### 3. 个人影院元数据、播放列表与观影日记
- **影院元数据刮削**：支持单部手动/自动番号刮削及 4 合 1 批量模式（下载缺失 / 补全残缺 / 增量刷新 / 完全覆盖，自动跳过 `<10min` 预览短片），支持演员与片商索引页、演员收藏置顶、官方剧照灯箱与内嵌预告片预览。
- **统一「稍后再看」与播放列表**：内置置顶「稍后再看」播放列表，保留卡片书签一键加入/移出，同时完整支持播放全部、上下排序、单项移除与一键「清理已看完」。
- **观影日记、日历与统计**：自动累计真实有效观看时长，记录观影日记、日历热力图、个人评分评价、时间戳片段跳转、可迁移截图库与 CSV / Markdown 导出。
- **整包跨机迁移**：支持一键导出/导入 `.zip` 迁移包（包含 SQLite 数据库、封面、演员头像、缩略图与个人截图），所有内部路径自动相对化重定位。

## 常用快捷键

| 快捷键 | 功能 |
| :--- | :--- |
| `Space` / 单击画面 | 播放 / 暂停 |
| `F` / 双击画面 | 切换全屏 |
| `←` / `→` | 快退 / 快进（步长可在设置中调整） |
| `↑` / `↓` / 鼠标滚轮 | 音量增减（按住 `Shift` + 滚轮快进退） |
| `M` | 静音切换 |
| `[` / `]` / `Backspace` | 减速 / 加速 / 恢复 1.0x |
| `,` / `.` | 上一帧 / 下一帧 |
| `Z` / `X` | 字幕延迟 -0.2s / +0.2s |
| `S` | 截图保存（自动存入可迁移截图目录） |
| `⌘\` / `Ctrl+\` | 展开 / 最小化侧边栏 |
| `Esc` | 关闭面板 / 退出全屏 / 返回媒体库 |

## 开发与打包

> 跨平台开发前请先阅读 [docs/cross-platform.md](docs/cross-platform.md)，其中记录了 macOS ⇄ Windows 的常见问题与自查清单。

### 环境准备

```bash
conda create -n weakplayer -c conda-forge python=3.12 nodejs rust mpv ffmpeg
conda activate weakplayer

npm install
npm run tauri dev      # 开发调试
npm run tauri build    # 构建应用
```

### 内置影院元数据刮削引擎（`scraper/`）

仓库已直接内置多站点刮削引擎 [`scraper/`](scraper/)（`jav_scraper`，支持 FANZA/DMM、JavDB、JavBus、JavLibrary、MGStage、JAV321、AVSOX、FC2）：

```bash
cd scraper
python3 -m venv .venv
# macOS / Linux:
.venv/bin/pip install -r requirements.txt
# Windows (PowerShell):
# .venv\Scripts\pip install -r requirements.txt
```

配置好 `.venv` 后，weakPlayer 启动会自动识别 `scraper/` 目录。如需打包成**零 Python 依赖**的独立可执行 sidecar（供 macOS / Windows 安装包内嵌）：

```bash
cd scraper
.venv/bin/pip install pyinstaller          # Windows 用 .venv\Scripts\pip
.venv/bin/pyinstaller jav-scraper.spec     # 生成 scraper/dist/jav-scraper(.exe)
```

- **Windows**：若存在 `scraper/dist/jav-scraper.exe`（或设置 `JAV_SCRAPER_EXE`），`scripts/prepare-windows-bundle-deps.mjs` 会自动将其一起打进安装包 `bin\` 目录。
- **macOS**：将 `scraper/dist/jav-scraper` 作为第三个参数传给 `scripts/bundle_macos_zero_deps.py` 即可自动内嵌并签名。

### Windows 安装包（内置 libmpv / ffmpeg / 可选 jav-scraper）

```bash
FFMPEG_DIR="C:/path/to/ffmpeg/bin" npm run tauri build
```

打包前会自动执行 `scripts/prepare-windows-bundle-deps.mjs`，把 `libmpv-2.dll`（来自 [zhongfly/mpv-winbuild](https://github.com/zhongfly/mpv-winbuild) 的 `mpv-dev-x86_64-*.7z`）以及 `ffmpeg.exe`、`ffprobe.exe` 及其 DLL 放进 `src-tauri/bundle-deps/win64/bin/`，安装后位于安装目录的 `bin\`，目标机器无需另装 mpv 或配置 PATH。

- `FFMPEG_DIR`：同时包含 `ffmpeg.exe` 与 `ffprobe.exe` 的目录（不设置时从 PATH 中查找）。
- `MPV_DEV_ARCHIVE`：本地已下载的 `mpv-dev-x86_64-*.7z` 路径（GitHub 下载不稳定时使用）。
- 已准备好的 `bundle-deps/` 会被复用；要更换版本时删除该目录后重新打包。

### macOS 零依赖独立打包

```bash
npm run tauri build -- --bundles app
python3 scripts/bundle_macos_zero_deps.py \
  src-tauri/target/release/bundle/macos/weakPlayer.app \
  "$CONDA_PREFIX" \
  /path/to/jav-scraper
```

打包脚本会自动内嵌 `libmpv`、`ffmpeg`、`ffprobe` 及所有递归动态库和可选 `jav-scraper` sidecar，重写 `@loader_path`、校验零外部依赖并执行 ad-hoc 签名与纯净环境自检。
