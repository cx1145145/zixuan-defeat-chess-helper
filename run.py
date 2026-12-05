# -*- coding: utf-8 -*-
"""紫瑄的敗北象棋 · 引擎辅助 —— 启动器。

流程：
    1. 找到游戏目录（或问用户）
    2. 从 app.asar 解包网页（缓存，游戏更新后自动重解）
    3. 注入分析面板
    4. 起本地服务 + 引擎
    5. 打开浏览器
"""

import io
import json
import os
import shutil
import sys
import threading
import time
import http.server
import socketserver
import webbrowser
from urllib.parse import urlparse

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import config
import asar_unpack
import engine_server

PANEL_DIR = os.path.join(HERE, "panel")
GAME_EXE = "FemdomChess.exe"


# ---------------------------------------------------------------- 找游戏

def load_settings():
    if os.path.isfile(config.SETTINGS_FILE):
        try:
            return json.load(open(config.SETTINGS_FILE, encoding="utf-8"))
        except Exception:
            pass
    return {}


def save_settings(data):
    try:
        with open(config.SETTINGS_FILE, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
    except Exception:
        pass


def looks_like_game(path):
    """判断一个目录是不是游戏根目录。"""
    if not path or not os.path.isdir(path):
        return False
    if os.path.isfile(os.path.join(path, GAME_EXE)):
        asar = os.path.join(path, "data", "resources", "app.asar")
        return os.path.isfile(asar)
    return False


def find_game_dir(interactive=True):
    """先查设置，再猜常见位置，实在找不到就问用户。"""
    st = load_settings()

    saved = st.get("game_dir")
    if looks_like_game(saved):
        print("  使用上次的游戏目录：", saved)
        return saved

    # 常见位置
    guesses = []
    for base in [
        os.path.join(os.path.expanduser("~"), "Desktop"),
        os.path.join(os.path.expanduser("~"), "Downloads"),
        os.path.expanduser("~"),
        "D:\\", "E:\\", "C:\\Games", "D:\\Games",
    ]:
        if not os.path.isdir(base):
            continue
        try:
            for name in os.listdir(base):
                p = os.path.join(base, name)
                if not os.path.isdir(p):
                    continue
                if looks_like_game(p):
                    guesses.append(p)
                # 再深一层（解压\3313\xxx 这种）
                try:
                    for sub in os.listdir(p):
                        q = os.path.join(p, sub)
                        if looks_like_game(q):
                            guesses.append(q)
                except OSError:
                    continue
        except OSError:
            continue

    if guesses:
        print("  找到这些候选：")
        for i, g in enumerate(guesses, 1):
            print("    %d) %s" % (i, g))
        if not interactive:
            return guesses[0]

    if not interactive:
        return guesses[0] if guesses else None

    print()
    print("  没自动找到游戏，请手动指定。")
    print("  把包含 %s 的那个文件夹路径粘贴进来：" % GAME_EXE)
    print("  （例：D:\\games\\FemdomChess-v0.9-Playtest-win64）")
    print()

    while True:
        raw = input("  游戏目录> ").strip().strip('"').strip("'")
        if not raw:
            continue
        if looks_like_game(raw):
            st["game_dir"] = raw
            save_settings(st)
            return raw
        # 用户可能贴了 asar 或 exe 的路径
        if raw.endswith(GAME_EXE):
            cand = os.path.dirname(raw)
            if looks_like_game(cand):
                st["game_dir"] = cand
                save_settings(st)
                return cand
        print("  ✘ 这个目录里没有 %s 或 data\\resources\\app.asar，再试一次。" % GAME_EXE)


# ---------------------------------------------------------------- 解包

def prepare_web(game_dir, force=False):
    """把游戏网页解到缓存目录，返回可直接当站点根用的路径。"""
    asar = os.path.join(game_dir, "data", "resources", "app.asar")
    if not os.path.isfile(asar):
        raise FileNotFoundError("找不到 app.asar：" + asar)

    # 用 asar 大小 + 修改时间做缓存指纹
    st = os.stat(asar)
    stamp = "%d_%d" % (st.st_size, int(st.st_mtime))
    stamp_file = os.path.join(config.CACHE_DIR, "stamp.txt")
    web_dir = os.path.join(config.CACHE_DIR, "web")

    if not force and os.path.isdir(web_dir) and os.path.isfile(stamp_file):
        try:
            if open(stamp_file, encoding="utf-8").read().strip() == stamp:
                n = len(os.listdir(web_dir)) if os.path.isdir(web_dir) else 0
                if n > 10:
                    print("  缓存有效，跳过解包")
                    return web_dir
        except Exception:
            pass

    print("  正在解包（第一次约 10 秒）…")
    os.makedirs(config.CACHE_DIR, exist_ok=True)
    tmp = os.path.join(config.CACHE_DIR, "_work")
    if os.path.isdir(tmp):
        shutil.rmtree(tmp, ignore_errors=True)
    os.makedirs(tmp, exist_ok=True)

    # 1) 解 asar
    n = len(asar_unpack.extract_asar(asar, tmp))
    print("    asar 条目：%d" % n)

    # 2) 解密钥
    mat_path = os.path.join(tmp, "_root", "material.js")
    if not os.path.isfile(mat_path):
        raise FileNotFoundError("解包后找不到 material.js")
    seed = asar_unpack.decode_material(open(mat_path, encoding="utf-8").read())
    key = asar_unpack.derive_key(seed)

    # 3) 解密资产
    out, count = asar_unpack.decrypt_all(tmp, key)
    print("    解密资产：%d 个" % count)

    # 4) 挪到正式缓存目录
    if os.path.isdir(web_dir):
        shutil.rmtree(web_dir, ignore_errors=True)
    shutil.move(out, web_dir)

    # 5) 注入面板
    inject_panel(web_dir)

    with open(stamp_file, "w", encoding="utf-8") as f:
        f.write(stamp)

    shutil.rmtree(tmp, ignore_errors=True)
    print("  解包完成：", web_dir)
    return web_dir


def inject_panel(web_dir):
    """把面板脚本挂进 index.html。"""
    index = os.path.join(web_dir, "index.html")
    if not os.path.isfile(index):
        raise FileNotFoundError("解包后没有 index.html")

    # 拷面板文件
    for name in ("xq_panel.js", "manual.html", "manual.js"):
        src = os.path.join(PANEL_DIR, name)
        if os.path.isfile(src):
            shutil.copy2(src, os.path.join(web_dir, name))

    html = open(index, encoding="utf-8").read()
    tag = '<script src="xq_panel.js"></script>'
    if tag not in html:
        if "</body>" in html:
            html = html.replace("</body>", tag + "\n</body>", 1)
        else:
            html += "\n" + tag
        with open(index, "w", encoding="utf-8", newline="") as f:
            f.write(html)
        print("    已注入面板")


# ---------------------------------------------------------------- HTTP

class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, root=None, **kw):
        self._root = root
        super().__init__(*a, directory=root, **kw)

    def log_message(self, fmt, *args):
        pass

    def end_headers(self):
        self.send_header("cache-control", "no-store")
        super().end_headers()

    def do_POST(self):
        path = urlparse(self.path).path

        if path == "/__xq_stream":
            return self._stream()

        if path != "/__xq_analyse":
            self.send_error(404)
            return

        try:
            n = int(self.headers.get("content-length", "0"))
            body = json.loads(self.rfile.read(n) or b"{}")
            fen = body.get("fen", "")
            movetime = int(body.get("movetime", config.MOVETIME))
            payload = engine_server.Analyser.full(fen, movetime)
            data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(200)
        except Exception as e:
            data = json.dumps({"error": str(e)}, ensure_ascii=False).encode("utf-8")
            self.send_response(500)

        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _stream(self):
        try:
            n = int(self.headers.get("content-length", "0"))
            body = json.loads(self.rfile.read(n) or b"{}")
            fen = body.get("fen", "")
            movetime = int(body.get("movetime", config.MOVETIME))
            min_depth = int(body.get("minDepth", config.MIN_DEPTH))

            self.send_response(200)
            self.send_header("content-type", "application/x-ndjson; charset=utf-8")
            self.send_header("cache-control", "no-store")
            self.end_headers()

            def emit(obj):
                self.wfile.write((json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8"))
                self.wfile.flush()

            engine_server.Analyser.stream(fen, movetime, min_depth, emit)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:
            pass


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


# ---------------------------------------------------------------- main

def setup_console():
    """让中文在 cmd / PowerShell 里都能正常显示。

    Windows 控制台默认代码页是 936（GBK），但 Python 3 输出走 UTF-8，
    不处理的话中文提示会变成乱码。这里切到 UTF-8 并重设 stdio。

    注意：直接替换 sys.stdout 会在输出被重定向（> file）时炸掉，
    所以只在真的是交互式终端时才 reconfigure。
    """
    if os.name != "nt":
        return

    try:
        import ctypes
        ctypes.windll.kernel32.SetConsoleOutputCP(65001)
        ctypes.windll.kernel32.SetConsoleCP(65001)
    except Exception:
        pass

    for stream in (sys.stdout, sys.stderr, sys.stdin):
        try:
            if stream is None:
                continue
            stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass


def main():
    setup_console()
    # 端口已经被占：直接开浏览器，省得用户以为要重开
    import socket
    probe = socket.socket()
    probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    busy = False
    try:
        probe.bind((config.HOST, config.PORT))
    except OSError:
        busy = True
    finally:
        probe.close()

    if busy:
        url = "http://%s:%d/index.html" % (config.HOST, config.PORT)
        print("端口 %d 已被占用 —— 大概率助手已经在运行了。" % config.PORT)
        print("直接打开：", url)
        webbrowser.open(url)
        input("\n按回车退出…")
        return

    print("=" * 58)
    print("  紫瑄的敗北象棋 · 引擎辅助")
    print("=" * 58)

    # 1. 引擎
    if not os.path.isfile(config.ENGINE_EXE):
        print("\n✘ 找不到引擎：", config.ENGINE_EXE)
        print("  先运行：python setup_engine.py")
        input("\n按回车退出…")
        return

    # 2. 游戏目录
    print("\n[1/3] 定位游戏")
    game_dir = find_game_dir()
    if not game_dir:
        input("\n按回车退出…")
        return

    # 3. 解包
    print("\n[2/3] 准备游戏网页")
    try:
        web_dir = prepare_web(game_dir)
    except Exception as e:
        print("\n✘ 解包失败：", e)
        print("\n可能原因：")
        print("  - 游戏版本不同，asar 结构变了")
        print("  - app.asar 被其他程序占用（先关掉游戏试试）")
        input("\n按回车退出…")
        return

    # 4. 引擎预热
    print("\n[3/3] 启动引擎")
    try:
        engine_server.get_engine()
        print("  引擎就绪（%d 线程 / %dMB）" % (config.THREADS, config.HASH_MB))
    except Exception as e:
        print("\n✘ 引擎启动失败：", e)
        input("\n按回车退出…")
        return

    # 5. 起服务
    url = "http://%s:%d/index.html" % (config.HOST, config.PORT)
    handler = lambda *a, **kw: Handler(*a, root=web_dir, **kw)

    with Server((config.HOST, config.PORT), handler) as httpd:
        print()
        print("=" * 58)
        print("  已启动")
        print("  游戏页 : %s" % url)
        print("  手动版 : http://%s:%d/manual.html" % (config.HOST, config.PORT))
        print()
        print("  ⚠ 进去后先下注（左下角 + / ALL 然后 ✓），棋盘才会解锁")
        print("  关闭这个窗口即停止服务")
        print("=" * 58)

        threading.Timer(1.2, lambda: webbrowser.open(url)).start()

        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            try:
                engine_server.get_engine().close()
            except Exception:
                pass
            print("\n已停止。")


if __name__ == "__main__":
    try:
        setup_console()
        main()
    except Exception as e:
        import traceback
        traceback.print_exc()
        input("\n出错了，按回车退出…")
