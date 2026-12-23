"""
竹渐 Windows 本地客户端演示视频 · FFmpeg + Pillow 后处理合成脚本
-----------------------------------------------------------------
参考对标：zhishi-web/scripts/org-demo-video/build_ppt_videos.py
输入：deliverables/client-demo/video/.work/{raw_video.webm, timeline.json, poster_raw.png}
输出（deliverables/client-demo/video/）：
  1. zhujian-client-win-demo-clean.mp4      (1920x1080, 30fps, H.264 High, yuv420p, PPT 口播原片)
  2. zhujian-client-win-demo-captioned.mp4  (1920x1080, 30fps, 雾感学术杂志风 + 5幕胶囊 + 单行实时字幕 + 雾绿进度条)
  3. zhujian-client-win-demo-poster.png     (1920x1080, 无损 PNG 封面)
  4. client-demo.mp4                        (1440x810, 网页轻量自动播放 MP4)
  5. client-demo.webm                       (1440x810, 网页轻量 VP9 WebM)
  6. client-demo-poster.webp                (1440x810, 网页轻量封面 WebP)
"""
import json
import subprocess
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

REPO_ROOT = Path(__file__).resolve().parents[3]
OUT_DIR = REPO_ROOT / "deliverables" / "client-demo" / "video"
WORK_DIR = OUT_DIR / ".work"
LOGO_PATH = REPO_ROOT / "assets" / "native-brand" / "drawable-nodpi" / "startup_logo.png"

FONT_REG = r"C:\Windows\Fonts\msyh.ttc"
FONT_BOLD = r"C:\Windows\Fonts\msyhbd.ttc"

W, H = 1920, 1080
INNER_W, INNER_H = 1728, 972  # 严格 16:9，杂志风呼吸边距
INNER_X = (W - INNER_W) // 2  # 96
INNER_Y = 58                  # 顶栏 58px + 972px + 底栏 50px = 1080px

# 竹渐「雾感学术」色板
BG_FOG = (245, 247, 244, 255)
INK_PRIMARY = (29, 43, 37, 255)
INK_SECONDARY = (94, 110, 103, 255)
SAGE_PRIMARY = (79, 116, 102, 255)
SAGE_SOFT = (229, 238, 233, 255)
LINE_SOFT = (218, 226, 221, 255)
WHITE = (255, 255, 255, 255)


def run(cmd):
    print(">>", " ".join(str(x) for x in cmd), flush=True)
    subprocess.run(cmd, check=True)


def build_posters():
    src = WORK_DIR / "poster_raw.png"
    dst_png = OUT_DIR / "zhujian-client-win-demo-poster.png"
    dst_webp = OUT_DIR / "client-demo-poster.webp"
    img = Image.open(src).convert("RGB")
    full = img.resize((W, H), Image.Resampling.LANCZOS) if img.size != (W, H) else img
    full.save(dst_png, format="PNG", optimize=True)
    web = img.resize((1440, 810), Image.Resampling.LANCZOS)
    web.save(dst_webp, format="WEBP", quality=88, method=5)
    print(f"[OK] Posters -> {dst_png.name}, {dst_webp.name}", flush=True)


def render_chapter_overlay(chapters, active_idx: int, out_path: Path):
    """生成带透明圆角窗口的 1920x1080 雾感学术杂志风叠加帧（5 幕胶囊 + 实时字幕）。"""
    canvas = Image.new("RGBA", (W, H), BG_FOG)

    # 窗口柔和悬浮阴影（强化 Windows 独立客户端质感）
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    sdraw = ImageDraw.Draw(shadow)
    sdraw.rounded_rectangle(
        [INNER_X - 2, INNER_Y + 5, INNER_X + INNER_W + 2, INNER_Y + INNER_H + 10],
        radius=16,
        fill=(22, 38, 32, 34),
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(14))
    canvas = Image.alpha_composite(canvas, shadow)

    # 挖出中部 1728x972 透明视频窗口
    mask = Image.new("L", (W, H), 255)
    mdraw = ImageDraw.Draw(mask)
    mdraw.rounded_rectangle(
        [INNER_X, INNER_Y, INNER_X + INNER_W, INNER_Y + INNER_H],
        radius=12,
        fill=0,
    )
    r, g, b, a = canvas.split()
    canvas = Image.merge("RGBA", (r, g, b, Image.composite(a, Image.new("L", (W, H), 0), mask)))

    draw = ImageDraw.Draw(canvas)
    draw.rounded_rectangle(
        [INNER_X, INNER_Y, INNER_X + INNER_W, INNER_Y + INNER_H],
        radius=12,
        outline=LINE_SOFT,
        width=2,
    )

    font_brand = ImageFont.truetype(FONT_BOLD, 19)
    font_sub = ImageFont.truetype(FONT_REG, 14)
    font_tab = ImageFont.truetype(FONT_REG, 14)
    font_tab_active = ImageFont.truetype(FONT_BOLD, 14)
    font_cap = ImageFont.truetype(FONT_REG, 18)
    font_cap_badge = ImageFont.truetype(FONT_BOLD, 14)

    # 左侧真实品牌 Logo（明确标示 Windows 客户端）
    bx = INNER_X + 2
    logo_size = 26
    logo_img = Image.open(LOGO_PATH).convert("RGBA").resize((logo_size, logo_size), Image.Resampling.LANCZOS)
    ly = 29 - logo_size // 2
    canvas.alpha_composite(logo_img, (bx, ly))
    title_x = bx + logo_size + 10
    draw.text((title_x, 16), "竹渐 · Windows 客户端", font=font_brand, fill=INK_PRIMARY)
    bb_title = draw.textbbox((title_x, 16), "竹渐 · Windows 客户端", font=font_brand)
    div_x = bb_title[2] + 14
    draw.line([(div_x, 20), (div_x, 38)], fill=LINE_SOFT, width=2)
    draw.text((div_x + 14, 20), "本地工作台实景演示", font=font_sub, fill=INK_SECONDARY)

    # 右侧 5 枚章节胶囊 Tab
    pills = []
    for idx, ch in enumerate(chapters):
        is_act = idx == active_idx
        text = f"{ch['index']}  {ch['label']}"
        fnt = font_tab_active if is_act else font_tab
        bbox = draw.textbbox((0, 0), text, font=fnt)
        tw = bbox[2] - bbox[0]
        pw = tw + (34 if is_act else 22)
        pills.append((idx, is_act, text, fnt, pw))

    gap = 8
    total_pw = sum(p[4] for p in pills) + gap * (len(pills) - 1)
    px = INNER_X + INNER_W - total_pw
    py1, py2 = 14, 44

    for idx, is_act, text, fnt, pw in pills:
        if is_act:
            draw.rounded_rectangle([px, py1, px + pw, py2], radius=15, fill=SAGE_SOFT, outline=SAGE_PRIMARY, width=1)
            draw.ellipse([px + 11, 25, px + 19, 33], fill=SAGE_PRIMARY)
            draw.text((px + 24, 19), text, font=fnt, fill=INK_PRIMARY)
        else:
            draw.rounded_rectangle([px, py1, px + pw, py2], radius=15, fill=(255, 255, 255, 190), outline=LINE_SOFT, width=1)
            draw.text((px + 11, 19), text, font=fnt, fill=INK_SECONDARY)
        px += pw + gap

    # 底部极简单行实时字幕栏
    ch = chapters[active_idx]
    badge_text = f"SCENE {ch['index']}"
    cap_text = ch["caption"]

    bb_badge = draw.textbbox((0, 0), badge_text, font=font_cap_badge)
    bw = (bb_badge[2] - bb_badge[0]) + 18
    bb_cap = draw.textbbox((0, 0), cap_text, font=font_cap)
    cw = bb_cap[2] - bb_cap[0]

    total_cap_w = bw + 14 + cw
    cx = (W - total_cap_w) // 2
    cy_mid = INNER_Y + INNER_H + 25

    draw.rounded_rectangle([cx, cy_mid - 12, cx + bw, cy_mid + 12], radius=10, fill=SAGE_PRIMARY)
    draw.text((cx + 9, cy_mid - 9), badge_text, font=font_cap_badge, fill=WHITE)
    draw.text((cx + bw + 14, cy_mid - 12), cap_text, font=font_cap, fill=INK_PRIMARY)

    canvas.save(out_path, format="PNG")


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    raw_webm = WORK_DIR / "raw_1080p.webm"
    timeline = json.loads((WORK_DIR / "timeline.json").read_text(encoding="utf-8"))
    trim_start = float(timeline["trim_start"])
    total_dur = float(timeline["total_duration"])
    chapters = timeline["chapters"]

    clean_mp4 = OUT_DIR / "zhujian-client-win-demo-clean.mp4"
    captioned_mp4 = OUT_DIR / "zhujian-client-win-demo-captioned.mp4"
    web_mp4 = OUT_DIR / "client-demo.mp4"
    web_webm = OUT_DIR / "client-demo.webm"

    build_posters()

    # 1. Clean 1080p MP4 (PPT/WPS/Keynote 全兼容)
    run([
        "ffmpeg", "-y",
        "-ss", f"{trim_start:.3f}",
        "-i", str(raw_webm),
        "-t", f"{total_dur:.3f}",
        "-vf", "scale=1920:1080:flags=lanczos,fps=30",
        "-c:v", "libx264", "-profile:v", "high", "-level:v", "4.1",
        "-pix_fmt", "yuv420p", "-crf", "17", "-preset", "slow",
        "-movflags", "+faststart", "-an",
        str(clean_mp4),
    ])

    # 2. 渲染 5 幕叠加帧
    ov_dir = WORK_DIR / "overlays"
    ov_dir.mkdir(parents=True, exist_ok=True)
    ov_paths = []
    for idx in range(len(chapters)):
        p = ov_dir / f"overlay_{idx+1:02d}.png"
        render_chapter_overlay(chapters, idx, p)
        ov_paths.append(p)

    # 3. Captioned 1080p MP4
    inputs = ["-i", str(clean_mp4)]
    for p in ov_paths:
        inputs += ["-loop", "1", "-i", str(p)]

    fc = [
        f"color=c=#F5F7F4:s={W}x{H}:r=30:d={total_dur:.3f}[bg]",
        f"[0:v]scale={INNER_W}:{INNER_H}:flags=lanczos[vid]",
        f"[bg][vid]overlay={INNER_X}:{INNER_Y}:shortest=1[base]",
    ]
    prev = "base"
    for idx, ch in enumerate(chapters):
        st = float(ch["start"])
        en = float(ch["end"]) + (0.25 if idx == len(chapters) - 1 else 0.0)
        nxt = f"s{idx+1}"
        fc.append(f"[{prev}][{idx+1}:v]overlay=0:0:enable='between(t,{st:.3f},{en:.3f})':shortest=1[{nxt}]")
        prev = nxt

    fc.append(f"color=c=#4F7466:s={INNER_W}x3:r=30:d={total_dur:.3f}[bar]")
    fc.append(
        f"[{prev}][bar]overlay=x='{INNER_X}-{INNER_W}+({INNER_W}*min(1,t/{total_dur:.3f}))':y={INNER_Y+INNER_H-3}:shortest=1[tmp_bar]"
    )
    fc.append(f"color=c=#F5F7F4:s={INNER_X}x6:r=30:d={total_dur:.3f}[maskl]")
    fc.append(f"[tmp_bar][maskl]overlay=0:{INNER_Y+INNER_H-4}:shortest=1[outv]")

    run([
        "ffmpeg", "-y",
        *inputs,
        "-filter_complex", ";".join(fc),
        "-map", "[outv]", "-t", f"{total_dur:.3f}",
        "-c:v", "libx264", "-profile:v", "high", "-level:v", "4.1",
        "-pix_fmt", "yuv420p", "-r", "30", "-crf", "17", "-preset", "slow",
        "-movflags", "+faststart", "-an",
        str(captioned_mp4),
    ])

    # 4. 轻量网页版 MP4 / WebM (1440x810)
    run([
        "ffmpeg", "-y",
        "-i", str(clean_mp4),
        "-vf", "scale=1440:810:flags=lanczos",
        "-c:v", "libx264", "-profile:v", "high", "-level:v", "4.0",
        "-pix_fmt", "yuv420p", "-crf", "24", "-preset", "slow",
        "-movflags", "+faststart", "-an",
        str(web_mp4),
    ])
    run([
        "ffmpeg", "-y",
        "-i", str(clean_mp4),
        "-vf", "scale=1440:810:flags=lanczos",
        "-c:v", "libvpx-vp9", "-crf", "33", "-b:v", "0",
        "-row-mt", "1", "-deadline", "good", "-cpu-used", "2",
        "-pix_fmt", "yuv420p", "-an",
        str(web_webm),
    ])

    # Copy timeline.json to OUT_DIR root
    (OUT_DIR / "timeline.json").write_text(json.dumps(timeline, ensure_ascii=False, indent=2), encoding="utf-8")

    # Size summary
    for f in [clean_mp4, captioned_mp4, web_mp4, web_webm]:
        mb = f.stat().st_size / (1024 * 1024)
        print(f"[DONE] {f.name}: {mb:.2f} MB", flush=True)


if __name__ == "__main__":
    main()
