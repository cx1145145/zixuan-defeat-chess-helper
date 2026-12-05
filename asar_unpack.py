# -*- coding: utf-8 -*-
"""asar 解包 + 游戏资产解密。

游戏用 Electron 打包，结构：
    app.asar
    ├─ 16 字节头：4字节 size + 4字节 headerSize + 4字节 payloadSize + 4字节 0
    ├─ JSON 目录（文件名 -> {size, offset, integrity}）
    └─ 文件数据区（offset 相对数据区起点）

payload/ 里的资源是二次加密的（Paranoia File & Text Encryption 风格）：
    8 字节 magic "CHESS001"
    16 字节 IV
    剩余 → AES-256-CTR 密文（解密后是原文件）

密钥由 material.js 里的 32 字节种子派生（见 decode_material）。
"""

import hashlib
import json
import os
import struct

# ---------------------------------------------------------------- asar

def read_asar_header(fh):
    """读取 asar 的 JSON 目录表。

    Electron 的 header 是 Chromium pickle 格式，前 16 字节：
        [0] 4           size 字段本身的长度（固定 4）
        [4] N           pickle payload 总长
        [8] jsonLen     JSON 字符串长度
        [12] dataLen    JSON + padding 后的长度（4 字节对齐）
    JSON 从 offset 16 开始。
    数据区起点 = 16 + (4 + payloadLen)，再对齐到 4。
    """
    fh.seek(0)
    head = fh.read(16)
    if len(head) < 16:
        raise ValueError("asar 文件太小，不是有效的 asar")

    # [0]=4, [4]=pickle payload 总长, [8]=含 padding 长度, [12]=JSON 真实长度
    size_field, payload_len, padded_len, json_len = struct.unpack("<IIII", head)

    fh.seek(16)
    raw = fh.read(json_len)
    text = raw.decode("utf-8", "replace").rstrip("\x00")
    index = json.loads(text)

    # 数据区起点。实测公式：16 + padded_len - 4
    # （Electron 的 pickle 在 payload 前后各有一个 4 字节长度字段，
    #   所以数据实际从 16 + padded_len - 4 开始）
    data_start = 16 + padded_len - 4

    return index, data_start


def list_asar_entries(index, prefix=""):
    """把 asar 目录树拍平成 [(路径, size, offset)]。"""
    out = []
    for name, node in index.get("files", {}).items():
        path = (prefix + "/" + name) if prefix else name
        if "files" in node:
            out.extend(list_asar_entries(node, path))
        else:
            out.append((path, int(node.get("size", 0)), int(node.get("offset", 0))))
    return out


def extract_asar(asar_path, out_dir, want_prefix="payload/"):
    """把 asar 里指定前缀的文件解到 out_dir。返回解出的相对路径列表。"""
    os.makedirs(out_dir, exist_ok=True)
    written = []

    with open(asar_path, "rb") as fh:
        index, base = read_asar_header(fh)
        entries = list_asar_entries(index)

        for path, size, offset in entries:
            if want_prefix and not path.startswith(want_prefix):
                continue
            dst = os.path.join(out_dir, path.replace("/", os.sep))
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            fh.seek(base + offset)
            remaining = size
            with open(dst, "wb") as out:
                while remaining > 0:
                    chunk = fh.read(min(1 << 20, remaining))
                    if not chunk:
                        break
                    out.write(chunk)
                    remaining -= len(chunk)
            written.append(path)

    # 同时把顶层 js/html 也解出来（main.js / config.js / material.js 等）
    with open(asar_path, "rb") as fh:
        index, base = read_asar_header(fh)
        entries = list_asar_entries(index)
        for path, size, offset in entries:
            if want_prefix and path.startswith(want_prefix):
                continue
            if not path.endswith((".js", ".json", ".html")):
                continue
            # 跳过 payload 下的
            if path.startswith("payload/"):
                continue
            dst = os.path.join(out_dir, "_root", path.replace("/", os.sep))
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            fh.seek(base + offset)
            data = fh.read(size)
            with open(dst, "wb") as out:
                out.write(data)

    return written


# ---------------------------------------------------------------- 资产解密

HEADER = 24          # CHESS001(8) + IV(16)
MAGIC = b"CHESS001"


def decode_material(material_js_text):
    """从 material.js 里解出 32 字节密钥种子。

    material.js 形如：
        module.exports = Buffer.from([...32个数...]).map((v,i)=>v^[...32个数...]);
    所以真实种子 = 两者逐字节 XOR。
    """
    import re
    text = material_js_text
    arrays = re.findall(r"\[([\d,\s]+)\]", text)
    if len(arrays) < 2:
        raise ValueError("material.js 格式不认识，找不到两个数组")
    a = [int(x) for x in arrays[0].split(",") if x.strip().isdigit()]
    b = [int(x) for x in arrays[1].split(",") if x.strip().isdigit()]
    if len(a) != 32 or len(b) != 32:
        raise ValueError("数组长度不是 32：%d / %d" % (len(a), len(b)))
    return bytes(x ^ y for x, y in zip(a, b))


def derive_key(seed):
    """由种子派生 AES-256 密钥。"""
    return hashlib.sha256(b"Chess desktop asset store v1\0" + seed).digest()


def decrypt_asset(data, key):
    """解密单个资产文件（CHESS001 头 + AES-256-CTR）。

    结构与 crypto.createDecipheriv('aes-256-ctr', key, iv) 等价：
    IV 直接作为 128 位计数器初值。
    """
    from Cryptodome.Cipher import AES
    from Cryptodome.Util import Counter

    if len(data) < HEADER or data[:8] != MAGIC:
        return None

    iv = data[8:HEADER]
    ctr = Counter.new(128, initial_value=int.from_bytes(iv, "big"))
    cipher = AES.new(key, AES.MODE_CTR, counter=ctr)
    return cipher.decrypt(data[HEADER:])


def decrypt_all(src_dir, key):
    """解密 src_dir 下所有 CHESS001 资产，按 manifest 还原成真实文件名。

    payload/index 是个清单：{ "目标路径": {"blob": "哈希文件名", "size": n} }
    """
    index_path = os.path.join(src_dir, "payload", "index")
    if not os.path.isfile(index_path):
        # 有些版本 index 在 payload 之外
        alt = os.path.join(src_dir, "index")
        if os.path.isfile(alt):
            index_path = alt
        else:
            raise FileNotFoundError("找不到资产清单 index")

    raw = open(index_path, "rb").read()
    plain = decrypt_asset(raw, key)
    if plain is None:
        raise ValueError("index 解密失败（magic 不对）")
    manifest = json.loads(plain.decode("utf-8"))

    base = os.path.dirname(index_path)
    out_dir = os.path.join(src_dir, "_web")
    count = 0

    for name, entry in manifest.items():
        blob = entry.get("blob")
        if not blob:
            continue
        blob_path = os.path.join(base, blob)
        if not os.path.isfile(blob_path):
            continue
        data = open(blob_path, "rb").read()
        dec = decrypt_asset(data, key)
        if dec is None:
            continue
        dst = os.path.join(out_dir, name.replace("/", os.sep))
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        with open(dst, "wb") as f:
            f.write(dec)
        count += 1

    return out_dir, count
