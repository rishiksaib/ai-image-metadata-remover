"""Exercise the production build locally with Playwright and Pillow."""

import io
import os
import tempfile
import threading
import zipfile
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from PIL import Image, ImageChops, ImageOps, ImageStat, PngImagePlugin
from playwright.sync_api import sync_playwright

DIST = Path(__file__).resolve().parents[1] / "dist"


def fixtures(folder):
    # Four distinct corners distinguish rotations from reflections.
    image = Image.new("RGB", (120, 80), "#cc382a")
    image.paste("#548310", (60, 0, 120, 40))
    image.paste("#2046af", (0, 40, 60, 80))
    image.paste("#fbefab", (60, 40, 120, 80))
    for extension in ("png", "jpg", "webp"):
        for orientation in range(1, 9):
            exif = Image.Exif()
            exif[0x112] = orientation
            exif[0x10E] = "Private metadata"
            exif[0x8825] = {1: "N", 2: (23, 15, 30)}
            image.save(folder / f"orientation-{orientation}.{extension}", exif=exif, quality=96)

    for name, text, compressed in [
        ("unicode", "Created with DALL·E 3", False),
        ("compressed", "Made with Stable Diffusion", True),
    ]:
        meta = PngImagePlugin.PngInfo()
        meta.add_itxt("Description", text, zip=compressed)
        image.save(folder / f"{name}.png", pnginfo=meta)

    alpha = image.convert("RGBA")
    alpha.paste((200, 100, 50, 100), (30, 10, 90, 70))
    alpha.save(folder / "alpha.png")
    alpha.save(folder / "alpha.webp", lossless=True, xmp=b"<x:xmpmeta>Private metadata</x:xmpmeta>")
    for extension in ("webp", "png"):
        image.save(folder / f"animated.{extension}", save_all=True, append_images=[alpha], duration=120)
    image.save(folder / "normal.jpg", progressive=True, quality=96, comment=b"Private metadata")
    image.convert("CMYK").save(folder / "cmyk.jpg", quality=96, comment=b"Private metadata")
    image.save(folder / "damaged-exif.jpg", exif=b"Exif\0\0damaged")


def check_download(archive, folder):
    names = {path.stem + "-clean" + path.suffix for path in folder.iterdir() if path.stem != "animated"}
    assert set(archive.namelist()) == names
    for name in names:
        data = archive.read(name)
        assert b"Private metadata" not in data and b"damaged" not in data
        with Image.open(io.BytesIO(data)) as cleaned:
            assert not cleaned.getexif() and not cleaned.info.get("xmp"), name
            assert "Description" not in cleaned.info, name
            with Image.open(folder / name.replace("-clean.", ".")) as source:
                expected = ImageOps.exif_transpose(source).convert("RGBA")
            actual = cleaned.convert("RGBA")
            assert expected.size == actual.size, name
            # Canvas may re-encode JPEG and WebP. Check actual pixel placement.
            diff = ImageStat.Stat(ImageChops.difference(expected, actual))
            assert max(diff.mean) < 10, (name, diff.mean)
            assert diff.extrema[3] == (0, 0), name


def run(page, url, folder):
    errors, network = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url, wait_until="networkidle")
    assert page.locator("#sample-credentials").inner_text() == "C2PA detected"
    page.context.set_offline(True)
    page.on("request", lambda req: network.append(req.url) if req.url.startswith("http") else None)
    page.locator("#after").click()
    assert page.locator("#sample-credentials").inner_text() == "Removed"
    assert page.locator("#sample-ai").inner_text() == "Removed"
    page.locator("#sample").click()
    page.locator("article").nth(1).wait_for()
    assert page.locator("article .credentials").first.inner_text() == "C2PA detected"
    assert page.locator("article .ai").last.inner_text() == "None detected"
    with page.expect_download() as sample:
        page.locator("article a").first.click()
    assert b"jumdc2pa" not in sample.value.path().read_bytes()
    page.locator("#clear").click()

    files = sorted(folder.iterdir())
    page.locator("#files").set_input_files(files)
    page.locator("article").nth(len(files) - 1).wait_for()
    assert set(page.locator(".failed h3").all_text_contents()) == {"animated.png", "animated.webp"}
    for name in ("unicode.png", "compressed.png"):
        row = page.locator("article").filter(has_text=name)
        assert "AI tool mentioned" in row.locator(".ai").inner_text()
    with page.expect_download() as download:
        page.locator("#zip").click()
    with zipfile.ZipFile(download.value.path()) as archive:
        check_download(archive, folder)
    assert not errors, errors
    assert not network, network
    print("Passed offline comparison, individual download, 31 stills, 2 animations and ZIP verification.")


if __name__ == "__main__":
    if not (DIST / "index.html").exists():
        raise SystemExit("Run npm run build first.")
    handler = partial(SimpleHTTPRequestHandler, directory=str(DIST))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, tempfile.TemporaryDirectory() as tmp:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        fixtures(Path(tmp))
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
            try:
                run(browser.new_page(), f"http://127.0.0.1:{server.server_port}/", Path(tmp))
            finally:
                browser.close()
                server.shutdown()
