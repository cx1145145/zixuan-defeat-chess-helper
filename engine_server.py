# -*- coding: utf-8 -*-
"""引擎进程管理 + HTTP 分析服务。

对外提供两个接口：
    POST /__xq_analyse   一次性返回全部结果（JSON）
    POST /__xq_stream    NDJSON 流式：深度到 MIN_DEPTH 就先推一着，之后有更好的继续推
"""

import json
import os
import re
import subprocess
import threading
import time

import config
import fen_repair

GLYPH = {"r": "車", "n": "馬", "b": "象", "a": "士", "k": "將", "c": "砲", "p": "卒",
         "R": "俥", "N": "傌", "B": "相", "A": "仕", "K": "帥", "C": "炮", "P": "兵"}
RED_FILE = ["九", "八", "七", "六", "五", "四", "三", "二", "一"]
BLACK_FILE = ["１", "２", "３", "４", "５", "６", "７", "８", "９"]
CN_NUM = ["一", "二", "三", "四", "五", "六", "七", "八", "九"]

_NO_WINDOW = 0
if os.name == "nt":
    _NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)


def _hidden_popen(args, cwd):
    """启动不弹黑框的子进程。"""
    kwargs = dict(cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                  stderr=subprocess.DEVNULL, bufsize=0)
    if os.name == "nt":
        si = subprocess.STARTUPINFO()
        si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        si.wShowWindow = 0
        kwargs["startupinfo"] = si
        kwargs["creationflags"] = _NO_WINDOW
    return subprocess.Popen(args, **kwargs)


# ---------------------------------------------------------------- 引擎

class Engine:
    """常驻皮卡鱼进程。开关一次，之后复用。"""

    def __init__(self, exe=config.ENGINE_EXE):
        self.p = _hidden_popen([exe], os.path.dirname(exe))
        self.buf = []
        self.blk = threading.Lock()
        self.lock = threading.Lock()
        threading.Thread(target=self._reader, daemon=True).start()

        self._send("uci")
        self._wait("uciok", 8)
        self._send("setoption name Threads value %d" % config.THREADS)
        self._send("setoption name Hash value %d" % config.HASH_MB)
        self._send("setoption name MultiPV value %d" % config.MULTIPV)
        self._send("setoption name UCI_ShowWDL value true")
        self._sync()

        # 预热
        self._send("position startpos")
        self._send("go depth 10")
        self._wait("bestmove", 12)
        self._sync()

    def _reader(self):
        while True:
            ch = self.p.stdout.read(1)
            if not ch:
                break
            with self.blk:
                self.buf.append(ch)

    def _take(self):
        with self.blk:
            data = b"".join(self.buf)
            self.buf.clear()
        return data.decode("utf-8", "ignore")

    def _send(self, s):
        try:
            self.p.stdin.write((s + "\n").encode("ascii"))
            self.p.stdin.flush()
        except (OSError, ValueError):
            pass

    def _wait(self, token, timeout):
        end = time.time() + timeout
        acc = ""
        while time.time() < end:
            time.sleep(0.005)
            acc += self._take()
            if token in acc:
                return acc
        return acc

    def _sync(self):
        self._send("isready")
        self._wait("readyok", 8)

    def analyse(self, fen, movetime=None):
        movetime = movetime or config.MOVETIME
        fen = fen_repair.repair(fen)[0]
        with self.lock:
            self._take()
            self._send("position fen " + fen)
            self._send("go movetime %d" % movetime)
            return self._wait("bestmove", movetime / 1000.0 + 20)

    def analyse_stream(self, fen, movetime=None, min_depth=None):
        """流式分析：深度达标后每深一层 yield 一次。"""
        movetime = movetime or config.MOVETIME
        min_depth = min_depth if min_depth is not None else config.MIN_DEPTH

        fen = fen_repair.repair(fen)[0]
        with self.lock:
            self._take()
            self._send("position fen " + fen)
            self._send("go movetime %d" % movetime)

            deadline = time.time() + movetime / 1000.0 + 20
            carried = ""
            last_depth = -1
            final = False

            while time.time() < deadline:
                chunk = self._take()
                if not chunk:
                    time.sleep(0.01)
                    continue
                carried += chunk

                while "\n" in carried:
                    line, carried = carried.split("\n", 1)

                    if not line.startswith("info "):
                        mb = re.search(r"bestmove\s+(\S+)", line)
                        if mb:
                            mv = mb.group(1)
                            final = True
                            yield {"final": True,
                                   "bestmove": None if mv in ("(none)", "0000") else mv}
                        continue

                    dm = re.search(r"\bdepth (\d+)", line)
                    depth = int(dm.group(1)) if dm else 0
                    if depth < min_depth:
                        continue
                    if not re.search(r"score (cp|mate)", line):
                        continue
                    if depth <= last_depth and " multipv 1 " not in line:
                        continue
                    last_depth = depth
                    yield {"final": False, "line": line}

                if final:
                    break

            if not final:
                yield {"final": True, "bestmove": None}

    def close(self):
        try:
            self._send("quit")
            time.sleep(0.05)
            self.p.kill()
        except Exception:
            pass


_eng = None
_eng_lock = threading.Lock()


def get_engine():
    global _eng
    with _eng_lock:
        if _eng is None or _eng.p.poll() is not None:
            if _eng is not None:
                try:
                    _eng.close()
                except Exception:
                    pass
            _eng = Engine()
        return _eng


# ---------------------------------------------------------------- 解析

def parse_lines(raw):
    """解析引擎输出，返回 (候选列表, bestmove, 深度, nps, nodes)。"""
    slots = {}
    best = None
    depth = 0
    nps = None
    nodes = None

    for line in raw.splitlines():
        if not line.startswith("info "):
            mb = re.search(r"bestmove\s+(\S+)", line)
            if mb and mb.group(1) not in ("(none)", "0000"):
                best = mb.group(1)
            continue

        dm = re.search(r"\bdepth (\d+)", line)
        if dm:
            depth = max(depth, int(dm.group(1)))
        nm = re.search(r"\bnps (\d+)", line)
        if nm:
            nps = int(nm.group(1))
        nd = re.search(r"\bnodes (\d+)", line)
        if nd:
            nodes = int(nd.group(1))

        sm = re.search(r"score (cp|mate) (-?\d+)", line)
        if not sm:
            continue
        kind, val = sm.group(1), int(sm.group(2))
        mp = re.search(r"\bmultipv (\d+)", line)
        idx = int(mp.group(1)) if mp else 1

        wm = re.search(r"\bwdl (\d+) (\d+) (\d+)", line)
        wdl = [int(wm.group(1)), int(wm.group(2)), int(wm.group(3))] if wm else None

        pm = re.search(r"\bpv\s+([a-z]\d[a-z]\d(?:\s+[a-z]\d[a-z]\d)*)", line)
        pv = pm.group(1) if pm else ""

        slots[idx] = {
            "rank": idx,
            "move": pv.split()[0] if pv else None,
            "score": val if kind == "cp" else (30000 if val > 0 else -30000),
            "mate": val if kind == "mate" else None,
            "wdl": wdl,
            "pv": pv,
            "depth": depth,
        }

    lines = [slots[k] for k in sorted(slots) if slots[k].get("move")]
    return lines, best, depth, nps, nodes


def winrate(line):
    """把 wdl 或 score 转成红方胜率百分比。"""
    if not line:
        return None
    if line.get("mate") is not None:
        return 100.0 if line["mate"] > 0 else 0.0
    if line.get("wdl"):
        w, d, l = line["wdl"]
        total = w + d + l
        if total > 0:
            return round((w + d * 0.5) / total * 100, 1)
    cp = line.get("score")
    if cp is None:
        return None
    import math
    return round(1.0 / (1.0 + math.exp(-cp / 240.0)) * 100, 1)


# ---------------------------------------------------------------- 中文记谱

def fen_to_grid(fen):
    grid = []
    for row in fen.split()[0].split("/"):
        line = []
        for ch in row:
            line.extend(["."] * int(ch) if ch.isdigit() else [ch])
        grid.append(line)
    while len(grid) < 10:
        grid.append(["."] * 9)
    return grid


def chinese_move(grid, mv):
    """ICCS 着法转中文记谱（如 炮二平五）。"""
    if not mv or len(mv) < 4:
        return ""
    fx, fy = ord(mv[0]) - 97, int(mv[1])
    tx, ty = ord(mv[2]) - 97, int(mv[3])

    def at(x, y):
        row = 9 - y
        if 0 <= row < 10 and 0 <= x < 9:
            return grid[row][x]
        return "."

    piece = at(fx, fy)
    if piece == ".":
        return mv

    name = GLYPH.get(piece, piece)
    red = piece.isupper()
    files = RED_FILE if red else BLACK_FILE

    same = [y for y in range(10) if at(fx, y) == piece]
    prefix = ""
    if len(same) >= 2:
        idx = same.index(fy)
        if red:
            prefix = "前" if idx == len(same) - 1 else ("后" if idx == 0 else "中")
        else:
            prefix = "前" if idx == 0 else ("后" if idx == len(same) - 1 else "中")

    head = (prefix + name) if prefix else (name + files[fx])

    if fx == tx:
        forward = (ty > fy) if red else (ty < fy)
        return "%s%s%s" % (head, "进" if forward else "退", CN_NUM[abs(ty - fy) - 1])
    if fy == ty:
        return "%s平%s" % (head, files[tx])
    forward = (ty > fy) if red else (ty < fy)
    return "%s%s%s" % (head, "进" if forward else "退", files[tx])


# ---------------------------------------------------------------- HTTP 处理

class Analyser:
    """给 HTTP handler 用的封装。"""

    @staticmethod
    def full(fen, movetime=None):
        t0 = time.time()
        raw = get_engine().analyse(fen, movetime)
        lines, best, depth, nps, nodes = parse_lines(raw)
        grid = fen_to_grid(fen)

        for ln in lines:
            ln["chinese"] = chinese_move(grid, ln["move"]) if ln.get("move") else ""
            ln["winrate"] = winrate(ln)

        top = lines[0] if lines else None
        return {
            "best": best or (top["move"] if top else None),
            "chinese": top["chinese"] if top else "",
            "score": top["score"] if top else None,
            "mate": top["mate"] if top else None,
            "winrate": top["winrate"] if top else None,
            "pv": top["pv"] if top else "",
            "depth": depth,
            "nps": nps,
            "nodes": nodes,
            "lines": lines[:config.MULTIPV],
            "ms": int((time.time() - t0) * 1000),
        }

    @staticmethod
    def stream(fen, movetime=None, min_depth=None, emit=None):
        movetime = movetime or config.MOVETIME
        grid = fen_to_grid(fen)
        last_key = None

        for ev in get_engine().analyse_stream(fen, movetime, min_depth):
            if ev.get("final"):
                if emit:
                    emit({"done": True, "bestmove": ev.get("bestmove")})
                return

            line = ev["line"]
            parsed, _, depth, _, _ = parse_lines(line)
            if not parsed:
                continue
            ln = parsed[0]
            mv = ln.get("move")
            if not mv:
                continue
            key = mv + ":" + str(depth)
            if key == last_key:
                continue
            last_key = key
            if emit:
                emit({
                    "done": False,
                    "move": mv,
                    "chinese": chinese_move(grid, mv),
                    "score": ln.get("score"),
                    "mate": ln.get("mate"),
                    "winrate": winrate(ln),
                    "pv": ln.get("pv", ""),
                    "depth": depth,
                })
