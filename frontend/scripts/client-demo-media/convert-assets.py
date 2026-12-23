"""
批量将 deliverables/client-demo/screenshots/png/*/*.png 转为高质量轻量 WebP，
并更新 manifest.json 增加 webp 路径与体积统计。
"""
import json
from pathlib import Path
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parents[3]
SHOTS_DIR = REPO_ROOT / "deliverables" / "client-demo" / "screenshots"
PNG_DIR = SHOTS_DIR / "png"
WEBP_DIR = SHOTS_DIR / "webp"
MANIFEST_PATH = SHOTS_DIR / "manifest.json"

DEVICE_MAX_WIDTH = {
    "desktop": 1600,
    "tablet": 1440,
    "mobile": 780,
}


def main():
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    total_png = 0
    total_webp = 0

    for dev in manifest["devices"]:
        dev_id = dev["id"]
        src_dir = PNG_DIR / dev_id
        dst_dir = WEBP_DIR / dev_id
        dst_dir.mkdir(parents=True, exist_ok=True)
        max_w = DEVICE_MAX_WIDTH.get(dev_id, 1600)

        for png_path in sorted(src_dir.glob("*.png")):
            webp_path = dst_dir / (png_path.stem + ".webp")
            img = Image.open(png_path).convert("RGB")
            if img.width > max_w:
                ratio = max_w / img.width
                img = img.resize((max_w, round(img.height * ratio)), Image.Resampling.LANCZOS)
            img.save(webp_path, format="WEBP", quality=86, method=5)
            total_png += png_path.stat().st_size
            total_webp += webp_path.stat().st_size

    for scene in manifest["scenes"]:
        webp_files = {}
        for dev_id, png_rel in scene["files"].items():
            stem = Path(png_rel).stem
            webp_files[dev_id] = f"webp/{dev_id}/{stem}.webp"
        scene["webp_files"] = webp_files

    manifest["stats"] = {
        "png_total_mb": round(total_png / (1024 * 1024), 2),
        "webp_total_mb": round(total_webp / (1024 * 1024), 2),
        "scene_count": len(manifest["scenes"]),
        "device_count": len(manifest["devices"]),
        "image_count": sum(len(s["files"]) for s in manifest["scenes"]),
    }
    MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[OK] Converted {manifest['stats']['image_count']} images: PNG {manifest['stats']['png_total_mb']} MB -> WebP {manifest['stats']['webp_total_mb']} MB")


if __name__ == "__main__":
    main()
