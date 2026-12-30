# AI Image Metadata Remover

**PixelClean** checks JPEG, PNG and WebP images for AI generation metadata and embedded Content Credentials (C2PA). Save a copy without prompts, workflows, image descriptions, credentials, EXIF or GPS data. Files stay on your device.

**[Try PixelClean in your browser](https://rishiksaib.github.io/ai-image-metadata-remover/)** · [Run locally](#run-locally) · [What gets removed?](#what-gets-removed)

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Frishiksaib%2Fai-image-metadata-remover)

![PixelClean showing the AI-generated orange coupe with embedded Content Credentials](docs/preview.png)

## Try it

Switch between **Original** and **Cleaned** on the orange coupe image. ChatGPT generated this PNG. Its embedded C2PA record identifies ChatGPT and declares AI generation. PixelClean removes that record in the browser and rescans the result. Both views keep the origin label because the image is still AI-generated.

Choose **Compare samples** to run the generated PNG and a camera JPEG through the same cleaner and download the results.

Drop your images anywhere on the page or choose them from your device. Review the detected categories, download individual copies, or save the batch as a ZIP. Your originals stay untouched.

![Results for the two samples, with AI metadata and Content Credentials listed separately](docs/compare.png)

## What can metadata tell me?

- **AI metadata** lists recognizable prompt and workflow keys, mentions of common AI tools and AI source labels. These are clues that someone can add, change or remove. An empty result leaves the origin unknown.
- **Content Credentials** reports embedded C2PA markers. A camera, editor or generator can attach them. PixelClean does not verify signatures, fetch remote records or decide whether an image is authentic. A marker may come from an ingredient in a composite.
- **Cleaned copy** reports the result of scanning the output. Removing a block can remove fields the scanner does not recognize individually, including compressed text.

## Run locally

Use Node.js 22.12+ or 24 LTS and npm.

```sh
git clone https://github.com/rishiksaib/ai-image-metadata-remover.git
cd ai-image-metadata-remover
npm ci
npm run dev
```

Open the URL printed by Vite. To verify a production build, run `npm test`, `npm run build`, then `npm run preview`. For static hosting, publish the contents of `dist/`. No accounts, API keys, database or server functions are required by the app.

## Browser checks

The optional [browser test](test/browser.py) runs against a local production build with Chromium, Python 3.10+, Playwright and Pillow. It creates temporary images, goes offline, then checks the sample comparison, downloads, extracted ZIP contents, transparency and all eight EXIF orientations in JPEG, PNG and WebP. It also checks that the browser makes no HTTP requests during local processing.

In a Python virtual environment with the npm dependencies already installed, run

```sh
python -m pip install pillow playwright
python -m playwright install chromium
npm run build
python test/browser.py
```

Set `CHROMIUM_PATH` to use an existing Chromium executable instead of installing a browser.

## What gets removed?

| Format | Removed | Preserved in the usual case |
| --- | --- | --- |
| PNG | Text chunks, including prompt, parameters and workflow fields, caBX (C2PA), EXIF, XMP, ICC profiles and other ancillary data | Compressed pixels, palette, transparency and basic color information |
| JPEG | EXIF, GPS, XMP, IPTC, comments, APP11 (including C2PA), embedded thumbnails and other application segments | Compressed scans and Adobe color transform marker |
| WebP | C2PA, EXIF, XMP, ICC profiles and unrecognized chunks | VP8 or VP8L image data and alpha |

The [container parser](src/metadata.js) reads blocks directly. The browser verifies the cleaned copy by scanning it again and decoding the image. Labels describe detected categories. They may miss details inside a removed block. For a second check, inspect a downloaded file locally with ExifTool.

- **Privacy.** The app bundles fonts, icons and the sample. Once the page loads you can disconnect and keep working. Filenames, visible details, dimensions and data encoded in pixels can still reveal information.
- **Orientation and color.** The browser renders images with non-default EXIF orientation to keep them upright. This may re-encode pixels or fall back to PNG. Removing an ICC profile may change the appearance of colors.
- **Limits.** Use static images up to 25 MB each and batches up to 100 MB. Large pixel dimensions may exceed your browser's memory. Animated PNG and WebP files are rejected.
- **Provenance.** Cleaning removes embedded Content Credentials. Keep original files for attribution and provenance. This tool does not remove SynthID or visible watermarks. Follow the disclosure rules where you publish.

## Sample and credits

[Delicate arch sunset.jpg](https://commons.wikimedia.org/wiki/File:Delicate_arch_sunset.jpg) by Palacemusic is bundled under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). This license also applies to the photo as shown in the screenshots and the metadata-stripped copy. Please keep this credit and license with any redistributed copies. The MIT license covers the project code.

The orange coupe image in `src/alpine-drive.png` is the original ChatGPT output. Its origin label is specific to this example. The metadata and file size rows come from each file. If you replace the sample, update the label, alt text and sample test.

## Contributing

For a format issue, include browser and version, steps to reproduce, and a synthetic example if possible. Please keep private photos, coordinates and prompts out of public issues. Add a regression test under `test/` for parser changes.

Built by [Rishik Sai Bandari](https://rishiksai.online) · [More browser tools](https://rishiksai.online/tools) · [MIT license](LICENSE) · [Third-party notices](public/third-party-notices.txt)
