# 跨平台开发注意事项（macOS ⇄ Windows）

weakPlayer 最初只在 macOS 上开发。第一次在 Windows 上构建、运行和打包时遇到的问题记录在这里，并附上对应的修复提交。新增功能时请对照本文检查。

## 基本做法

- **每次推送都在两个平台上构建和测试**：用 GitHub Actions 矩阵（`macos-latest` + `windows-latest`）编译、跑测试、打安装包，Tauri 官方提供 `tauri-action`。
- **在目标平台上实际使用**：CI 只能证明能编译、测试能过，界面和真实数据要在 Windows 机器或虚拟机上装好亲自看。
- **测试数据要"脏"**：中文、空格、反斜杠、超长文件名、从另一个平台导出的迁移包。纯英文测试数据会掩盖编码和路径问题。

## 注意事项与实际案例

### 1. 编码：始终显式使用 UTF-8

macOS/Linux 默认 UTF-8，中文 Windows 默认 GBK（ANSI 代码页 936）。

- 进程间通过管道通信时，**两端**都要明确使用 UTF-8，输入和输出都要。
- PyInstaller 打包后的程序**会忽略** `PYTHONIOENCODING` / `PYTHONUTF8` 环境变量，需要在程序内调用 `sys.stdin/stdout/stderr.reconfigure(encoding="utf-8")`。
- Python 读写文件时始终写 `encoding="utf-8"`。

案例：
- 刮削器用 GBK 输出结果，宿主按 UTF-8 读取并在第一行失败时停止，批量刮削显示"处理 0/100"后结束。见 [5eca89c](https://github.com/ShakeWeLy/weakPlayer/commit/5eca89c)。
- 刮削器用 GBK 读取任务，中文路径的 UTF-8 字节和紧随其后的 `\` 被拼成一个汉字，JSON 报 `Invalid \escape`。见 [d27cae3](https://github.com/ShakeWeLy/weakPlayer/commit/d27cae3)。

### 2. 尽量用库，不要调用系统命令

系统命令在不同平台上可能不存在，版本和行为也不同。

案例：迁移包导入/导出原来在 Windows 上调用 PowerShell `Expand-Archive`/`Compress-Archive`，在 macOS 上调用 `/usr/bin/zip`/`unzip`。PowerShell 那条在部分机器上直接报错 `找不到类型 [System.IO.Compression.ZipArchiveMode]`。改为 Rust `zip` 库（`src-tauri/src/migration_zip.rs`），两个平台走同一份代码。见 [9b29e95](https://github.com/ShakeWeLy/weakPlayer/commit/9b29e95)。

### 3. 路径

- 用 `Path` / `PathBuf` 拼接，不要手动拼字符串或写死分隔符。
- 存进数据库或配置的路径尽量相对于数据目录或媒体库根目录。绝对路径（如 macOS 的 `/Volumes/...`）迁移到 Windows 后全部失效，只能靠「重定位路径」修复。
- 不要依赖文件名大小写行为。

### 4. 外部依赖随应用打包

macOS 上能通过 Homebrew / conda 找到的 libmpv、ffmpeg、Python，在 Windows 上默认都不存在。

- 每个平台打包自己的一份：Windows 由 `scripts/prepare-windows-bundle-deps.mjs` 放到安装目录 `bin\`，macOS 由 `scripts/bundle_macos_zero_deps.py` 处理。
- 运行时查找依赖要包含安装目录（Windows 上 Tauri 的资源目录就是 exe 所在目录）。
- Python 刮削器在 Windows 上要单独用 PyInstaller 打一份 `jav-scraper.exe`。

### 5. 不要吞掉错误

跨平台问题通常出现在你看不到的那台机器上，错误必须可见。

- 子进程的 stderr 不要直接丢弃，写入日志文件（如 `scraper_cache/batch-stderr.log`），异常退出时把原因显示给用户。
- 谨慎使用 `let _ = ...`、`map_while(Result::ok)` 这类写法，先想清楚出错时会发生什么。

案例：刮削器崩溃时 stderr 被丢弃，界面只显示"正常结束，处理 0/100"，完全看不出原因。

### 6. 界面

- 字体不同（苹方 / 微软雅黑），文字宽度和行高不一样；Windows 滚动条默认占宽度；常见 125% / 150% 缩放。
- 长文本必须明确截断或换行，固定高度的元素（例如虚拟滚动的行）尤其要注意：`text-overflow: ellipsis` 必须配合 `white-space: nowrap`。

案例：详细列表视图中长标题换成多行，超出 62px 的固定行高后与下一行重叠。见 [1358a38](https://github.com/ShakeWeLy/weakPlayer/commit/1358a38)。

### 7. 工具链与杂项

- 用 `rust-toolchain.toml` 固定 Rust 版本。案例：新版 Rust 对临时值生命周期检查更严格，`lib.rs` 退出清理处报 E0597，需要在 `if let` 后加分号。
- 用 `.gitattributes` 统一换行符，避免 CRLF / LF 混用。
- Windows 上被打开的文件不能删除或改名，涉及删除、移动、覆盖的操作要处理失败。
- 发布：Windows 安装包没有代码签名会被 SmartScreen 拦截；macOS 需要签名并做 Apple 公证。

## 新功能自查清单

- [ ] 涉及进程间通信或读写文本：两端都显式 UTF-8？测过中文路径吗？
- [ ] 调用了外部命令？能否改用库？另一个平台上有这个命令吗？
- [ ] 存储了路径？是相对路径吗？迁移到另一台机器还能用吗？
- [ ] 依赖了外部程序或动态库？两个平台的安装包里都带上了吗？
- [ ] 出错时用户能看到原因吗？日志里有吗？
- [ ] 界面在 Windows 字体和 150% 缩放下，长文本显示正常吗？
