"""
竹渐 · 33 秒完整学习闭环 60fps 超清聚焦合成脚本（极简电影字幕版）
-----------------------------------------------------------------
风格原则：
  - 100% 满幅 1920×1080 Retina 2x 超采样界面 + 60fps 亚像素平滑局部聚焦
  - 零卡片、零矩形、零边框、零花哨浮层徽章
  - captioned 版仅在底部极淡无边柔雾托底上呈现一行干净克制的电影解说字幕
  - clean 版完全零文字遮挡

输出（deliverables/client-demo/video/）：
  1. zhujian-client-win-demo-captioned.mp4  (1920x1080 @ 60fps, 满幅聚焦 + 底部极简纯字幕)
  2. zhujian-client-win-demo-clean.mp4      (1920x1080 @ 60fps, 满幅聚焦 · 零文字纯净版)
  3. zhujian-client-win-demo-poster.png     (1920x1080 Retina 封面)
  4. client-demo.mp4 / client-demo.webm / client-demo-poster.webp (网页轻量版)
"""
import bisect
import json
import math
import subprocess
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

REPO_ROOT = Path(__file__).resolve().parents[3]
OUT_DIR = REPO_ROOT / "deliverables" / "client-demo" / "video"
WORK_DIR = OUT_DIR / ".work-closed-loop"
FRAMES_DIR = WORK_DIR / "frames"

FONT_BOLD = r"C:\Windows\Fonts\msyhbd.ttc"

OUT_W, OUT_H = 1920, 1080
FPS = 60

_RESAMPLE = getattr(Image, "Resampling", Image)
RESAMPLE_LANCZOS = _RESAMPLE.LANCZOS
RESAMPLE_BICUBIC = _RESAMPLE.BICUBIC

# 极简深墨字色（与浅色学术画布自然融合，无任何矩形/边框）
INK_SUBTITLE = (20, 42, 33, 255)


def run(cmd):
    print(">>", " ".join(str(x) for x in cmd), flush=True)
    subprocess.run(cmd, check=True)


def ease_in_out_cubic(x: float) -> float:
    x = max(0.0, min(1.0, x))
    return 4.0 * x * x * x if x < 0.5 else 1.0 - math.pow(-2.0 * x + 2.0, 3) / 2.0


def compute_camera(t: float, focus_cues: list, total_dur: float):
    zoom = 1.0
    cx = 0.5
    cy = 0.5
    ramp_in = 0.52
    ramp_out = 0.44

    for idx, cue in enumerate(focus_cues):
        st = float(cue["start"])
        en = float(cue["end"])
        is_last = idx == len(focus_cues) - 1
        end_bound = total_dur + 1.0 if is_last else en
        if t < st or t > end_bound:
            continue

        if t < st + ramp_in:
            w = ease_in_out_cubic((t - st) / ramp_in)
        elif not is_last and t > en - ramp_out:
            w = ease_in_out_cubic((en - t) / ramp_out)
        else:
            w = 1.0

        target_z = float(cue["zoom"])
        target_cx = float(cue["cx"])
        target_cy = float(cue["cy"])
        zoom = 1.0 + (target_z - 1.0) * w
        cx = 0.5 + (target_cx - 0.5) * w
        cy = 0.5 + (target_cy - 0.5) * w
        break

    return zoom, cx, cy


def crop_and_scale(src_img: Image.Image, zoom: float, cx: float, cy: float) -> Image.Image:
    sw, sh = src_img.size
    if zoom <= 1.0005:
        return src_img.resize((OUT_W, OUT_H), RESAMPLE_LANCZOS)

    cw = sw / zoom
    ch = sh / zoom
    left = cx * sw - cw / 2.0
    top = cy * sh - ch / 2.0
    left = max(0.0, min(sw - cw, left))
    top = max(0.0, min(sh - ch, top))
    box = (left, top, left + cw, top + ch)
    return src_img.resize((OUT_W, OUT_H), RESAMPLE_BICUBIC, box=box)


def build_bottom_scrim() -> Image.Image:
    """底部极淡无边界白雾渐变，仅柔和托起纯文字字幕，绝无矩形或边框。"""
    scrim = Image.new("RGBA", (OUT_W, OUT_H), (0, 0, 0, 0))
    draw = ImageDraw.Draw(scrim)
    grad_h = 112
    y_start = OUT_H - grad_h
    for dy in range(grad_h):
        p = dy / max(1, grad_h - 1)
        alpha = int(round(235 * (p * p)))
        draw.line([(0, y_start + dy), (OUT_W, y_start + dy)], fill=(250, 251, 249, alpha))
    return scrim


def build_subtitle_layer(text: str, scrim: Image.Image) -> Image.Image:
    """生成一行无框纯字幕层（深墨清晰字体 + 极轻柔白外光晕防串色）。"""
    layer = scrim.copy()
    draw = ImageDraw.Draw(layer)
    font = ImageFont.truetype(FONT_BOLD, 24)
    bb = draw.textbbox((0, 0), text, font=font)
    tw = bb[2] - bb[0]
    th = bb[3] - bb[1]
    tx = (OUT_W - tw) // 2
    ty = OUT_H - th - 26
    draw.text(
        (tx, ty),
        text,
        font=font,
        fill=INK_SUBTITLE,
        stroke_width=3,
        stroke_fill=(255, 255, 255, 235),
    )
    return layer


def build_posters():
    src = WORK_DIR / "poster_raw.png"
    dst_png = OUT_DIR / "zhujian-client-win-demo-poster.png"
    dst_webp = OUT_DIR / "client-demo-poster.webp"
    img = Image.open(src).convert("RGB")
    full = img.resize((OUT_W, OUT_H), RESAMPLE_LANCZOS)
    full.save(dst_png, format="PNG", optimize=True)
    web = img.resize((1440, 810), RESAMPLE_LANCZOS)
    web.save(dst_webp, format="WEBP", quality=90, method=5)
    print(f"[OK] Posters -> {dst_png.name}, {dst_webp.name}", flush=True)


def render_variant(
    out_path: Path,
    frame_times: list,
    frame_files: list,
    timeline: dict,
    with_subtitle: bool,
):
    total_dur = float(timeline["total_duration"])
    subtitles = timeline.get("subtitles", [])
    focus_cues = timeline["focus_cues"]

    total_frames = max(1, int(round(total_dur * FPS)))
    scrim = build_bottom_scrim() if with_subtitle else None
    sub_layers = [build_subtitle_layer(s["text"], scrim) for s in subtitles] if with_subtitle else []

    cmd = [
        "ffmpeg", "-y",
        "-f", "rawvideo",
        "-vcodec", "rawvideo",
        "-pix_fmt", "rgb24",
        "-s", f"{OUT_W}x{OUT_H}",
        "-r", str(FPS),
        "-i", "-",
        "-c:v", "libx264",
        "-profile:v", "high",
        "-level:v", "4.2",
        "-pix_fmt", "yuv420p",
        "-crf", "14",
        "-preset", "slow",
        "-movflags", "+faststart",
        "-an",
        str(out_path),
    ]
    print(f"[RENDER] {out_path.name} ({total_frames} frames @ {FPS}fps, subtitle={with_subtitle})...", flush=True)
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)

    cached_src_idx = -1
    cached_src_img = None
    cached_full_1080 = None

    try:
        for fi in range(total_frames):
            t = fi / FPS
            src_idx = bisect.bisect_right(frame_times, t) - 1
            src_idx = max(0, min(len(frame_files) - 1, src_idx))

            if src_idx != cached_src_idx:
                cached_src_idx = src_idx
                cached_src_img = Image.open(FRAMES_DIR / frame_files[src_idx]).convert("RGB")
                cached_full_1080 = None

            zoom, cx, cy = compute_camera(t, focus_cues, total_dur)
            if zoom <= 1.0005:
                if cached_full_1080 is None:
                    cached_full_1080 = cached_src_img.resize((OUT_W, OUT_H), RESAMPLE_LANCZOS)
                frame = cached_full_1080
            else:
                frame = crop_and_scale(cached_src_img, zoom, cx, cy)

            if with_subtitle and sub_layers:
                sub_idx = len(subtitles) - 1
                for i, s in enumerate(subtitles):
                    if t <= float(s["end"]) + 0.001:
                        sub_idx = i
                        break
                frame = Image.alpha_composite(frame.convert("RGBA"), sub_layers[sub_idx]).convert("RGB")

            proc.stdin.write(frame.tobytes())
    finally:
        if proc.stdin:
            proc.stdin.close()
        ret = proc.wait()
        if ret != 0:
            raise RuntimeError(f"FFmpeg exited with code {ret} for {out_path.name}")


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    frames = json.loads((WORK_DIR / "frames.json").read_text(encoding="utf-8"))
    timeline = json.loads((WORK_DIR / "timeline.json").read_text(encoding="utf-8"))

    frames.sort(key=lambda x: float(x["t"]))
    frame_times = [float(x["t"]) for x in frames]
    frame_files = [x["file"] for x in frames]

    build_posters()

    clean_mp4 = OUT_DIR / "zhujian-client-win-demo-clean.mp4"
    captioned_mp4 = OUT_DIR / "zhujian-client-win-demo-captioned.mp4"
    web_mp4 = OUT_DIR / "client-demo.mp4"
    web_webm = OUT_DIR / "client-demo.webm"

    render_variant(clean_mp4, frame_times, frame_files, timeline, with_subtitle=False)
    render_variant(captioned_mp4, frame_times, frame_files, timeline, with_subtitle=True)

    run([
        "ffmpeg", "-y",
        "-i", str(captioned_mp4),
        "-vf", "scale=1440:810:flags=lanczos,fps=30",
        "-c:v", "libx264", "-profile:v", "high", "-level:v", "4.0",
        "-pix_fmt", "yuv420p", "-crf", "22", "-preset", "slow",
        "-movflags", "+faststart", "-an",
        str(web_mp4),
    ])
    run([
        "ffmpeg", "-y",
        "-i", str(captioned_mp4),
        "-vf", "scale=1440:810:flags=lanczos,fps=30",
        "-c:v", "libvpx-vp9", "-crf", "31", "-b:v", "0",
        "-row-mt", "1", "-deadline", "good", "-cpu-used", "2",
        "-pix_fmt", "yuv420p", "-an",
        str(web_webm),
    ])

    pub_timeline = {
        "recorder_mode": timeline["recorder_mode"],
        "viewport": timeline["viewport"],
        "total_duration": timeline["total_duration"],
        "fps": FPS,
        "chapters": [
            {
                "index": b["index"],
                "label": b["stage"],
                "caption": b["caption"],
                "start": b["start"],
                "end": b["end"],
            }
            for b in timeline["beats"]
        ],
        "subtitles": timeline.get("subtitles", []),
        "focus_cues": timeline["focus_cues"],
    }
    (OUT_DIR / "timeline.json").write_text(json.dumps(pub_timeline, ensure_ascii=False, indent=2), encoding="utf-8")

    for f in [clean_mp4, captioned_mp4, web_mp4, web_webm]:
        mb = f.stat().st_size / (1024 * 1024)
        print(f"[DONE] {f.name}: {mb:.2f} MB", flush=True)


if __name__ == "__main__":
    main()
