# -*- coding: utf-8 -*-
"""修补非法 FEN，让引擎能接受。

游戏会作弊造出非法局面（3 个车、缺将帅、超量兵），
皮卡鱼遇到会直接 CRITICAL ERROR 什么都不返回。
这里把局面「修正」到引擎可接受的范围再做分析 ——
着法仍然是有效的，因为棋子的实际位置没动。
"""

TYPE_MAX = {
    "k": 1, "a": 2, "b": 2, "n": 2, "r": 2, "c": 2, "p": 5,
}


def parse_fen(fen):
    """拆成 (棋格数组, 走子方, 其余)。"""
    parts = fen.split()
    board = parts[0]
    side = parts[1] if len(parts) > 1 else "w"
    rest = parts[2:] if len(parts) > 2 else ["-", "-", "0", "1"]

    rows = []
    for row in board.split("/"):
        line = []
        for ch in row:
            if ch.isdigit():
                line.extend(["."] * int(ch))
            else:
                line.append(ch)
        # 补齐/截断到 9 列
        while len(line) < 9:
            line.append(".")
        rows.append(line[:9])
    while len(rows) < 10:
        rows.append(["."] * 9)
    return rows[:10], side, rest


def build_fen(rows, side, rest):
    out = []
    for row in rows:
        s, n = "", 0
        for ch in row:
            if ch == ".":
                n += 1
            else:
                if n:
                    s += str(n)
                    n = 0
                s += ch
        if n:
            s += str(n)
        out.append(s)
    return "/".join(out) + " " + side + " " + " ".join(rest)


def repair(fen):
    """把非法局面修到引擎能接受。返回 (修好的 FEN, 做了哪些调整)。

    策略：
      - 每方保留 1 个将/帅（若有多余，删掉；若没有，补一个到空位）
      - 各兵种超出上限的，删掉多余的
      - 兵的位置不动（那会影响着法），只删多余的
    """
    rows, side, rest = parse_fen(fen)
    changes = []

    # 统计并清理超量
    for is_red in (True, False):
        for ch, limit in TYPE_MAX.items():
            target = ch.upper() if is_red else ch
            cells = []
            for y in range(10):
                for x in range(9):
                    if rows[y][x] == target:
                        cells.append((x, y))
            if len(cells) <= limit:
                continue
            # 优先删掉靠边的（保留中间的，这样对棋型影响小）
            def edge_score(c):
                x, y = c
                return abs(x - 4) + abs(y - 4.5)
            cells.sort(key=edge_score, reverse=True)
            for x, y in cells[:len(cells) - limit]:
                rows[y][x] = "."
            changes.append("%s 从 %d 减到 %d" % (target, len(cells), limit))

    # 补将帅
    for target, side_name, home_x, home_y in (("K", "红帅", 4, 9), ("k", "黑将", 4, 0)):
        found = any(rows[y][x] == target for y in range(10) for x in range(9))
        if found:
            continue
        # 找九宫内空位，优先老家
        placed = False
        for y, x in [(home_y, home_x)] + [(yy, xx) for yy in range(10) for xx in range(3, 6)]:
            if rows[y][x] == ".":
                rows[y][x] = target
                changes.append("补上 " + side_name)
                placed = True
                break
        if not placed:
            changes.append("无法补 " + side_name + "（九宫满了）")

    return build_fen(rows, side, rest), changes


if __name__ == "__main__":
    tests = [
        "rnbakabnrr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1",
        "rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKB1NR w - - 0 1",
        "rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1",
    ]
    for f in tests:
        fixed, ch = repair(f)
        print("原:", f)
        print("修:", fixed)
        print("改:", ch or "无")
        print()
