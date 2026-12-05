# -*- coding: utf-8 -*-
"""下载并解压皮卡鱼引擎。"""
import io
import os
import sys
import urllib.request
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import config

API = "https://api.github.com/repos/official-pikafish/Pikafish/releases/latest"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"


def progress(count, block, total):
    if total > 0:
        pct = min(100, count * block * 100 // total)
        mb = count * block / 1048576
        sys.stdout.write("\r    %3d%%  %.1f MB" % (pct, mb))
        sys.stdout.flush()


def main():
    print("=" * 58)
    print("  皮卡鱼引擎下载")
    print("=" * 58)

    if os.path.isfile(config.ENGINE_EXE) and os.path.isfile(config.ENGINE_NNUE):
        print("\n引擎已存在：")
        print("  ", config.ENGINE_EXE)
        print("  ", config.ENGINE_NNUE)
        print("\n要重新下载就删掉这两个文件再运行。")
        input("\n按回车退出…")
        return

    os.makedirs(config.ENGINE_DIR, exist_ok=True)

    print("\n[1/3] 查询最新版本…")
    try:
        req = urllib.request.Request(API, headers={"User-Agent": UA})
        data = urllib.request.urlopen(req, timeout=30).read().decode("utf-8")
        import json
        info = json.loads(data)
        tag = info.get("tag_name", "?")
        asset = None
        for a in info.get("assets", []):
            if a["name"].lower().endswith(".7z"):
                asset = a
                break
        if not asset:
            raise RuntimeError("这个版本没有 7z 包")
        print("    版本：%s" % tag)
        print("    文件：%s（%.1f MB）" % (asset["name"], asset["size"] / 1048576))
    except Exception as e:
        print("\n✘ 查询失败：", e)
        print("\n国内网络可能连不上 GitHub。手动下载：")
        print("  1. 打开 https://github.com/official-pikafish/Pikafish/releases")
        print("  2. 下最新的 Pikafish.*.7z")
        print("  3. 用 7-Zip 解压，把这两个文件放进 %s" % config.ENGINE_DIR)
        print("       Pikafish-Windows-x86-64-universal.exe")
        print("       pikafish.nnue")
        print("  4. 重命名 exe 为 %s" % os.path.basename(config.ENGINE_EXE))
        input("\n按回车退出…")
        return

    print("\n[2/3] 下载中…")
    tmp = os.path.join(config.ENGINE_DIR, "_download.7z")
    try:
        req = urllib.request.Request(asset["browser_download_url"], headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=300) as resp, open(tmp, "wb") as out:
            total = int(resp.headers.get("content-length", 0))
            count = 0
            while True:
                chunk = resp.read(65536)
                if not chunk:
                    break
                out.write(chunk)
                count += 1
                progress(count, 65536, total)
        print()
    except Exception as e:
        print("\n✘ 下载失败：", e)
        if os.path.isfile(tmp):
            os.remove(tmp)
        input("\n按回车退出…")
        return

    print("\n[3/3] 解压…")
    # 用 py7zr 或系统 7z
    try:
        import py7zr
        with py7zr.SevenZipFile(tmp, "r") as z:
            names = z.getnames()
            z.extractall(config.ENGINE_DIR)
        print("    解出 %d 个文件" % len(names))
    except ImportError:
        # 退回系统 7z / Bandizip
        got = False
        for exe in [
            r"C:\Program Files\7-Zip\7z.exe",
            r"C:\Program Files (x86)\7-Zip\7z.exe",
            "7z",
            r"C:\ewai\Bandizip\bz.exe",
        ]:
            try:
                import subprocess
                r = subprocess.run([exe, "x", "-y", "-o" + config.ENGINE_DIR, tmp],
                                   capture_output=True, timeout=180)
                if r.returncode == 0:
                    got = True
                    print("    用 %s 解压成功" % exe)
                    break
            except Exception:
                continue
        if not got:
            print("\n✘ 解压失败。请手动用 7-Zip 解压：")
            print("   ", tmp)
            print("   把里面的 exe 和 .nnue 放到 %s" % config.ENGINE_DIR)
            input("\n按回车退出…")
            return

    os.remove(tmp)

    # 找 exe 和 nnue，改名成 config 里的名字
    found_exe = None
    found_nnue = None
    for name in os.listdir(config.ENGINE_DIR):
        p = os.path.join(config.ENGINE_DIR, name)
        if not os.path.isfile(p):
            continue
        if name.lower().endswith(".exe") and "windows" in name.lower():
            found_exe = p
        elif name.lower().endswith(".nnue"):
            found_nnue = p

    if found_exe and found_exe != config.ENGINE_EXE:
        if os.path.isfile(config.ENGINE_EXE):
            os.remove(config.ENGINE_EXE)
        os.rename(found_exe, config.ENGINE_EXE)
    if found_nnue and found_nnue != config.ENGINE_NNUE:
        if os.path.isfile(config.ENGINE_NNUE):
            os.remove(config.ENGINE_NNUE)
        os.rename(found_nnue, config.ENGINE_NNUE)

    print()
    if os.path.isfile(config.ENGINE_EXE) and os.path.isfile(config.ENGINE_NNUE):
        print("✔ 完成！现在可以运行：python run.py")
    else:
        print("⚠ 文件不齐，检查 %s 里有没有 exe 和 nnue" % config.ENGINE_DIR)

    input("\n按回车退出…")


if __name__ == "__main__":
    main()
