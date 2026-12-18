"""从透明底的原生端品牌图标生成 electron-builder 需要的 build/icon.ico。

用法（在 desktop/app 下）：
    npm run icon
或：
    ..\\..\\.venv\\Scripts\\python.exe build/make_icon.py
"""

from pathlib import Path

from PIL import Image

APP = Path(__file__).resolve().parent.parent  # desktop/app
REPO = APP.parent.parent  # 仓库根
src = REPO / "assets" / "native-brand" / "drawable-nodpi" / "startup_logo.png"
dst = APP / "build" / "icon.ico"

if not src.is_file():
    raise SystemExit(f"找不到图标源文件：{src}")

img = Image.open(src).convert("RGBA")
if img.width != img.height or img.width < 256:
    raise SystemExit(f"图标必须为至少 256 px 的正方形：{src}")

alpha = img.getchannel("A")
corners = ((0, 0), (img.width - 1, 0), (0, img.height - 1), (img.width - 1, img.height - 1))
if any(alpha.getpixel(corner) != 0 for corner in corners):
    raise SystemExit(f"图标四角必须透明：{src}")

sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
dst.parent.mkdir(parents=True, exist_ok=True)
img.save(dst, format="ICO", sizes=sizes)
print(f"{src.name} ({img.width}x{img.height}) -> {dst} ({dst.stat().st_size / 1024:.1f} KB)")
