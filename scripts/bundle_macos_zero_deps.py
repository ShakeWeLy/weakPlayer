#!/usr/bin/env python3
"""
真正零依赖 macOS 打包脚本 (#25)：
将 libmpv.2.dylib、ffmpeg、ffprobe 及其全部递归非系统 dylib 闭包打包进
weakPlayer.app/Contents/Frameworks 与 Contents/Resources/bin，
重写全部 Mach-O install_name 与 rpath，执行 Apple Silicon ad-hoc 重签名，
并在纯净隔离环境（无 conda/Homebrew PATH）下验证加载与运行。
"""

import collections
import ctypes
import os
import shutil
import stat
import subprocess
import sys
from pathlib import Path

SYSTEM_PREFIXES = ("/System/", "/usr/lib/")


def run(cmd, **kwargs):
    return subprocess.run(cmd, check=True, text=True, capture_output=True, **kwargs)


def otool_deps(path: Path) -> list[str]:
    out = run(["otool", "-L", str(path)]).stdout
    deps = []
    # Skip line 0 (file header). For dylibs, line 1 may be its own LC_ID_DYLIB.
    lines = out.splitlines()[1:]
    self_id = None
    if path.suffix == ".dylib" and lines:
        self_id = lines[0].strip().split(" (")[0]
    for idx, line in enumerate(lines):
        dep = line.strip().split(" (")[0]
        if idx == 0 and self_id and dep == self_id:
            continue
        if dep.startswith(SYSTEM_PREFIXES):
            continue
        deps.append(dep)
    return deps


def otool_rpaths(path: Path) -> list[str]:
    out = run(["otool", "-l", str(path)]).stdout
    rpaths = []
    lines = out.splitlines()
    for i, line in enumerate(lines):
        if "cmd LC_RPATH" in line:
            for j in range(i + 1, min(i + 6, len(lines))):
                s = lines[j].strip()
                if s.startswith("path "):
                    rpaths.append(s[len("path "):].split(" (offset")[0].strip())
                    break
    return rpaths


def resolve_dep(dep: str, requester: Path, search_dirs: list[Path]) -> Path | None:
    if dep.startswith("@loader_path/"):
        rel = dep[len("@loader_path/"):]
        cand = requester.parent / rel
        if cand.is_file():
            return cand
    if dep.startswith("@rpath/") or dep.startswith("@loader_path/") or dep.startswith("@executable_path/"):
        name = os.path.basename(dep)
        for d in search_dirs:
            cand = d / name
            if cand.is_file():
                return cand
        return None
    p = Path(dep)
    if p.is_file():
        return p
    name = os.path.basename(dep)
    for d in search_dirs:
        cand = d / name
        if cand.is_file():
            return cand
    return None


def make_writable(path: Path):
    st = os.stat(path)
    os.chmod(path, st.st_mode | stat.S_IWUSR)


def bundle_app(app_path: Path, env_prefix: Path, sidecar_path: Path | None = None):
    env_lib = env_prefix / "lib"
    env_bin = env_prefix / "bin"
    frameworks_dir = app_path / "Contents" / "Frameworks"
    res_bin_dir = app_path / "Contents" / "Resources" / "bin"

    if frameworks_dir.exists():
        shutil.rmtree(frameworks_dir)
    if res_bin_dir.exists():
        shutil.rmtree(res_bin_dir)
    frameworks_dir.mkdir(parents=True, exist_ok=True)
    res_bin_dir.mkdir(parents=True, exist_ok=True)

    # Optional standalone PyInstaller jav-scraper sidecar binary (zero Python dependency on target Macs!)
    bundled_sidecar: Path | None = None
    if sidecar_path is None:
        default_sc = app_path.resolve().parents[5] / "weakJavaMetadata" / "dist" / "jav-scraper"
        if default_sc.is_file():
            sidecar_path = default_sc
    if sidecar_path and sidecar_path.is_file():
        dst_sc = res_bin_dir / "jav-scraper"
        shutil.copy2(sidecar_path.resolve(), dst_sc)
        make_writable(dst_sc)
        os.chmod(dst_sc, os.stat(dst_sc).st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
        bundled_sidecar = dst_sc
        print(f"[zero-deps] 已内置独立刮削引擎 sidecar: {dst_sc.name} ({dst_sc.stat().st_size / (1024*1024):.1f} MB)")

    search_dirs = [env_lib, env_prefix / "Library" / "bin", Path("/opt/homebrew/lib"), Path("/usr/local/lib")]

    seed_libmpv = env_lib / "libmpv.2.dylib"
    seed_ffmpeg = env_bin / "ffmpeg"
    seed_ffprobe = env_bin / "ffprobe"
    for s in (seed_libmpv, seed_ffmpeg, seed_ffprobe):
        if not s.is_file():
            raise SystemExit(f"缺少必要源文件：{s}")

    # Copy executables
    bundled_bins: list[Path] = []
    for exe_src in (seed_ffmpeg, seed_ffprobe):
        dst = res_bin_dir / exe_src.name
        shutil.copy2(exe_src.resolve(), dst)
        make_writable(dst)
        bundled_bins.append(dst)

    # BFS over all non-system dylib dependencies
    # Map real_src_path -> canonical filename inside Frameworks/
    real_to_canon: dict[Path, str] = {}
    aliases: dict[str, str] = {}  # alias_name -> canon_name
    queue: collections.deque[tuple[Path, str | None]] = collections.deque()

    # Seed libmpv (force canonical name libmpv.2.dylib)
    libmpv_real = seed_libmpv.resolve()
    real_to_canon[libmpv_real] = "libmpv.2.dylib"
    queue.append((libmpv_real, "libmpv.2.dylib"))

    # Seed deps of ffmpeg & ffprobe
    for exe_src in (seed_ffmpeg, seed_ffprobe):
        exe_real = exe_src.resolve()
        for dep in otool_deps(exe_real):
            resolved = resolve_dep(dep, exe_real, search_dirs)
            if not resolved:
                raise SystemExit(f"无法解析 {exe_src.name} 依赖：{dep}")
            dep_name = os.path.basename(dep)
            r = resolved.resolve()
            if r not in real_to_canon:
                real_to_canon[r] = dep_name
                queue.append((r, dep_name))
            elif real_to_canon[r] != dep_name:
                aliases[dep_name] = real_to_canon[r]

    processed: set[Path] = set()
    while queue:
        src_real, _ = queue.popleft()
        if src_real in processed:
            continue
        processed.add(src_real)
        for dep in otool_deps(src_real):
            resolved = resolve_dep(dep, src_real, search_dirs)
            if not resolved:
                raise SystemExit(f"无法解析 {src_real.name} 依赖：{dep}")
            dep_name = os.path.basename(dep)
            r = resolved.resolve()
            if r not in real_to_canon:
                real_to_canon[r] = dep_name
                queue.append((r, dep_name))
            elif real_to_canon[r] != dep_name:
                aliases[dep_name] = real_to_canon[r]

    print(f"[zero-deps] 复制 {len(real_to_canon)} 个动态库 + {len(aliases)} 个别名软链到 Frameworks/ ...")
    copied_dylibs: list[Path] = []
    for src_real, canon_name in real_to_canon.items():
        dst = frameworks_dir / canon_name
        shutil.copy2(src_real, dst)
        make_writable(dst)
        copied_dylibs.append(dst)

    for alias_name, canon_name in aliases.items():
        link = frameworks_dir / alias_name
        if not link.exists() and not link.is_symlink():
            os.symlink(canon_name, link)

    # Rewrite install_names & dependencies for every dylib in Frameworks/
    for dylib in copied_dylibs:
        args = ["install_name_tool", "-id", f"@loader_path/{dylib.name}"]
        for rp in otool_rpaths(dylib):
            if not rp.startswith("@"):
                args += ["-delete_rpath", rp]
        for dep in otool_deps(dylib):
            dep_base = os.path.basename(dep)
            target = f"@loader_path/{dep_base}"
            if dep != target:
                args += ["-change", dep, target]
        args.append(str(dylib))
        run(args)

    # Rewrite dependencies & rpaths for bundled ffmpeg & ffprobe
    for exe in bundled_bins:
        args = ["install_name_tool"]
        existing_rpaths = otool_rpaths(exe)
        for rp in existing_rpaths:
            if not rp.startswith("@"):
                args += ["-delete_rpath", rp]
        desired_rpath = "@executable_path/../../Frameworks"
        if desired_rpath not in existing_rpaths:
            args += ["-add_rpath", desired_rpath]
        for dep in otool_deps(exe):
            dep_base = os.path.basename(dep)
            target = f"@executable_path/../../Frameworks/{dep_base}"
            if dep != target:
                args += ["-change", dep, target]
        args.append(str(exe))
        run(args)

    # Verify ZERO external absolute references remain!
    print("[zero-deps] 校验全部 Mach-O 依赖无外部路径残留...")
    all_machos = copied_dylibs + bundled_bins + [app_path / "Contents" / "MacOS" / "weakplayer"]
    leaks = []
    for m in all_machos:
        for dep in otool_deps(m):
            if not dep.startswith("@"):
                leaks.append((m.name, dep))
            else:
                base = os.path.basename(dep)
                if not (frameworks_dir / base).exists():
                    leaks.append((m.name, f"MISSING_IN_FRAMEWORKS:{dep}"))
        for rp in otool_rpaths(m):
            if not rp.startswith("@"):
                leaks.append((m.name, f"RPATH:{rp}"))
    if leaks:
        for item in leaks[:20]:
            print("  LEAK:", item)
        raise SystemExit(f"发现 {len(leaks)} 处外部依赖泄漏！")
    print(f"[zero-deps] 依赖校验通过：共检查 {len(all_machos)} 个二进制/动态库，0 外部依赖！")

    # Re-sign everything with ad-hoc signature (mandatory on Apple Silicon after install_name_tool)
    print("[zero-deps] 执行 Apple Silicon ad-hoc 签名...")
    for dylib in copied_dylibs:
        run(["codesign", "--force", "--sign", "-", str(dylib)])
    for exe in bundled_bins:
        run(["codesign", "--force", "--sign", "-", str(exe)])
    if bundled_sidecar:
        run(["codesign", "--force", "--sign", "-", str(bundled_sidecar)])
    run(["codesign", "--force", "--sign", "-", str(app_path)])
    run(["codesign", "--verify", "--deep", "--strict", str(app_path)])
    print("[zero-deps] codesign --verify --deep --strict 通过！")

    # Isolated zero-dependency runtime smoke test (clean PATH + empty HOME, no conda/Homebrew!)
    print("[zero-deps] 在纯净隔离环境中验证内置 libmpv / ffmpeg / ffprobe / jav-scraper...")
    clean_env = {"PATH": "/usr/bin:/bin", "HOME": "/tmp/weakplayer-clean-home", "LANG": "en_US.UTF-8"}
    for exe in bundled_bins:
        res = run([str(exe), "-version"], env=clean_env)
        first_line = res.stdout.splitlines()[0] if res.stdout else ""
        print(f"  OK {exe.name}: {first_line}")
    if bundled_sidecar:
        res = run([str(bundled_sidecar), "--check"], env=clean_env)
        print(f"  OK {bundled_sidecar.name}: {res.stdout.strip()}")

    # Test loading bundled libmpv.2.dylib via native dlopen(RTLD_LAZY) in isolated clean_env (matching Rust libloading)
    probe_c = (
        "#include <dlfcn.h>\n"
        "#include <stdio.h>\n"
        "int main(int argc, char **argv) {\n"
        "  void *h = dlopen(argv[1], RTLD_LAZY);\n"
        "  if (!h) { fprintf(stderr, \"dlopen err: %s\\n\", dlerror()); return 1; }\n"
        "  void *(*create)(void) = dlsym(h, \"mpv_create\");\n"
        "  int (*set_opt)(void*, const char*, const char*) = dlsym(h, \"mpv_set_option_string\");\n"
        "  int (*init)(void*) = dlsym(h, \"mpv_initialize\");\n"
        "  void (*destroy)(void*) = dlsym(h, \"mpv_terminate_destroy\");\n"
        "  void *m = create();\n"
        "  if (!m) return 2;\n"
        "  set_opt(m, \"vo\", \"null\");\n"
        "  set_opt(m, \"ao\", \"null\");\n"
        "  if (init(m) < 0) return 3;\n"
        "  destroy(m);\n"
        "  printf(\"OK libmpv.2.dylib initialized & destroyed cleanly in isolated env!\\n\");\n"
        "  return 0;\n"
        "}\n"
    )
    probe_bin = Path("/tmp/weakplayer-libmpv-probe")
    subprocess.run(["clang", "-x", "c", "-", "-o", str(probe_bin)], input=probe_c, text=True, check=True)
    try:
        res = run([str(probe_bin), str(frameworks_dir / "libmpv.2.dylib")], env=clean_env)
        print(" ", res.stdout.strip())
    finally:
        probe_bin.unlink(missing_ok=True)


def detect_default_prefix() -> Path:
    candidates: list[Path] = []
    env_prefix = os.environ.get("CONDA_PREFIX", "").strip()
    if env_prefix:
        candidates.append(Path(env_prefix))
    ff = shutil.which("ffmpeg")
    if ff:
        candidates.append(Path(ff).resolve().parent.parent)
    home = Path.home()
    for rel in (
        "miniforge3/envs/weakplayer",
        "miniforge3/envs/weakmusic",
        "miniconda3/envs/weakplayer",
        "miniconda3/envs/weakmusic",
        "anaconda3/envs/weakplayer",
        "anaconda3/envs/weakmusic",
    ):
        candidates.append(home / rel)
    candidates.extend([Path("/opt/homebrew"), Path("/usr/local")])

    for c in candidates:
        if (
            (c / "lib" / "libmpv.2.dylib").is_file()
            and (c / "bin" / "ffmpeg").is_file()
            and (c / "bin" / "ffprobe").is_file()
        ):
            return c.resolve()
    return (Path(env_prefix) if env_prefix else (home / "miniforge3/envs/weakmusic")).resolve()


def detect_default_sidecar(repo_root: Path) -> Path | None:
    candidates: list[Path] = []
    env_bin = os.environ.get("JAV_SCRAPER_BIN", "").strip()
    if env_bin:
        candidates.append(Path(env_bin))
    candidates.append(repo_root / "scraper" / "dist" / "jav-scraper")
    candidates.append(repo_root.parent / "weakJavaMetadata" / "dist" / "jav-scraper")
    for c in candidates:
        if c.is_file():
            return c.resolve()
    return None


def create_dmg(app_path: Path, dmg_path: Path) -> None:
    dmg_path.parent.mkdir(parents=True, exist_ok=True)
    stage = Path(f"/tmp/weakplayer_dmg_stage_{os.getpid()}")
    shutil.rmtree(stage, ignore_errors=True)
    stage.mkdir(parents=True, exist_ok=True)
    try:
        run(["ditto", str(app_path), str(stage / app_path.name)])
        os.symlink("/Applications", stage / "Applications")
        run(
            [
                "hdiutil",
                "create",
                "-volname",
                "weakPlayer",
                "-srcfolder",
                str(stage),
                "-ov",
                "-format",
                "UDZO",
                str(dmg_path),
            ]
        )
    finally:
        shutil.rmtree(stage, ignore_errors=True)
    size_mb = dmg_path.stat().st_size / (1024 * 1024)
    print(f"[zero-deps] DMG 已生成：{dmg_path} ({size_mb:.1f} MB)")


def default_dmg_path(repo_root: Path) -> Path:
    import json
    import platform

    version = "0.1.0"
    pkg = repo_root / "package.json"
    if pkg.is_file():
        try:
            version = json.loads(pkg.read_text(encoding="utf-8")).get("version", version)
        except Exception:
            pass
    mach = platform.machine().lower()
    arch = "aarch64" if mach in ("arm64", "aarch64") else mach
    return repo_root / "release" / f"weakPlayer_{version}_{arch}.dmg"


if __name__ == "__main__":
    raw_args = sys.argv[1:]
    make_dmg = False
    custom_dmg: Path | None = None
    positional: list[str] = []
    i = 0
    while i < len(raw_args):
        arg = raw_args[i]
        if arg == "--dmg":
            make_dmg = True
            if i + 1 < len(raw_args) and not raw_args[i + 1].startswith("-"):
                custom_dmg = Path(raw_args[i + 1]).resolve()
                i += 2
                continue
        else:
            positional.append(arg)
        i += 1

    if not positional:
        raise SystemExit(
            "Usage: bundle_macos_zero_deps.py <path/to/weakPlayer.app> [conda_env_prefix] [jav_scraper_sidecar] [--dmg [out.dmg]]"
        )

    repo_root = Path(__file__).resolve().parent.parent
    app = Path(positional[0]).resolve()
    prefix = Path(positional[1]).resolve() if len(positional) >= 2 else detect_default_prefix()
    sidecar = Path(positional[2]).resolve() if len(positional) >= 3 else detect_default_sidecar(repo_root)
    print(f"[zero-deps] 依赖环境前缀：{prefix}")
    if sidecar is None:
        print("[zero-deps] 未检测到 scraper/dist/jav-scraper，跳过内嵌独立刮削 sidecar（仍支持源码目录自动发现）")
    bundle_app(app, prefix, sidecar)
    if make_dmg:
        dmg_out = custom_dmg or default_dmg_path(repo_root)
        create_dmg(app, dmg_out)
