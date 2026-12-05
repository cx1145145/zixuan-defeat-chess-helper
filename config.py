# -*- coding: utf-8 -*-
"""可调参数。"""
import os

HERE = os.path.dirname(os.path.abspath(__file__))

# ---------------------------------------------------------------- 引擎
ENGINE_DIR = os.path.join(HERE, "engine")
ENGINE_EXE = os.path.join(ENGINE_DIR, "Pikafish-Windows-x86-64-universal.exe")
ENGINE_NNUE = os.path.join(ENGINE_DIR, "pikafish.nnue")

# 引擎参数
THREADS = 6              # 线程数，核多可以加到 8~12
HASH_MB = 256            # 置换表，内存够就 512
MULTIPV = 3              # 候选着法数

# 分析时长（毫秒）
MOVETIME = 700           # 自动模式
DEEP_MS = 3000           # 深思模式
MIN_DEPTH = 10           # 低于这个深度不显示（避免一闪而过的烂着）

# ---------------------------------------------------------------- 服务
PORT = 8777
HOST = "127.0.0.1"

# ---------------------------------------------------------------- 缓存
# 解包结果放这里，下次直接复用（游戏更新后会自动重新解）
CACHE_DIR = os.path.join(HERE, ".cache")

# 上次选择的游戏目录记在这里
SETTINGS_FILE = os.path.join(HERE, "settings.json")
