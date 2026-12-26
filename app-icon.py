"""生成 weakPlayer 柔和浅紫纯色圆角图标 app-icon.png。之后运行 `npm run tauri icon app-icon.png`。"""
import struct
import zlib

SIZE = 1024


def inside_rounded_triangle(x: float, y: float) -> bool:
    ax, ay = 398.0, 322.0
    bx, by = 398.0, 702.0
    cx, cy = 716.0, 512.0

    def edge(px, py, qx, qy):
        return (x - px) * (qy - py) - (y - py) * (qx - px)

    d1 = edge(ax, ay, bx, by)
    d2 = edge(bx, by, cx, cy)
    d3 = edge(cx, cy, ax, ay)
    if (d1 <= 0 and d2 <= 0 and d3 <= 0) or (d1 >= 0 and d2 >= 0 and d3 >= 0):
        return True
    for px, py, qx, qy in [(ax, ay, bx, by), (bx, by, cx, cy), (cx, cy, ax, ay)]:
        vx, vy = qx - px, qy - py
        l2 = vx * vx + vy * vy
        t = max(0.0, min(1.0, ((x - px) * vx + (y - py) * vy) / l2))
        dx, dy = x - (px + t * vx), y - (py + t * vy)
        if dx * dx + dy * dy <= 28.0 * 28.0:
            return True
    return False


def pixel(x: int, y: int) -> bytes:
    r = 216
    margin = 76
    cx = min(max(x, margin + r), SIZE - margin - r)
    cy = min(max(y, margin + r), SIZE - margin - r)
    if (x - cx) ** 2 + (y - cy) ** 2 > r * r:
        return b"\0\0\0\0"
    if inside_rounded_triangle(float(x), float(y)):
        # 柔和浅粉白播放键
        return b"\xff\xf8\xfb\xff"
    # 柔和单色浅紫基底 (#8d74e2 -> 141, 116, 226)
    return bytes((141, 116, 226, 255))


def chunk(kind: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


raw = b"".join(b"\0" + b"".join(pixel(x, y) for x in range(SIZE)) for y in range(SIZE))
with open("app-icon.png", "wb") as f:
    f.write(b"\x89PNG\r\n\x1a\n")
    f.write(chunk(b"IHDR", struct.pack(">IIBBBBB", SIZE, SIZE, 8, 6, 0, 0, 0)))
    f.write(chunk(b"IDAT", zlib.compress(raw, 9)))
    f.write(chunk(b"IEND", b""))
