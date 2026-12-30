# AI Image Metadata Remover

**PixelClean** removes embedded AI prompts, ComfyUI workflows, Stable Diffusion settings, EXIF camera details and GPS coordinates from JPEG, PNG and WebP images. Run it in your browser or host your own copy. Files stay on your device.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Frishiksaib%2Fai-image-metadata-remover)

![PixelClean with the Delicate Arch photograph and its original exposure settings](docs/preview.png)

## Try it

Switch between **Original** and **Cleaned** to see the same shot with and without its camera settings. Choose **Try this photo** to run the sample JPEG through the cleaner and download your own copy.

Drop your images anywhere on the page or choose them from your device. Review the detected categories, download individual copies, or save the batch as a ZIP. Your originals stay untouched.

![The sample shows camera and time data in the original file and no detected fields in the cleaned copy](docs/compare.png)

## Run locally

Use Node.js 22.12+ or 24 LTS and npm.

```sh
git clone https://github.com/rishiksaib/ai-image-metadata-remover.git
cd ai-image-metadata-remover
npm ci
npm run dev
```

Open the URL printed by Vite. To verify a production build, run `npm test`, `npm run build`, then `npm run preview`. For static hosting, publish the contents of `dist/`. No accounts, API keys, database or server functions are required by the app.

## What gets removed?

| Format | Removed | Preserved in the usual case |
| --- | --- | --- |
| PNG | Text chunks, including prompt, parameters and workflow fields, EXIF, XMP, ICC profiles and other ancillary data | Compressed pixels, palette, transparency and basic color information |
| JPEG | EXIF, GPS, XMP, IPTC, comments, embedded thumbnails and other application segments | Compressed scans and Adobe color transform marker |
| WebP | EXIF, XMP, ICC profiles and unrecognized chunks | VP8 or VP8L image data and alpha |

The [container parser](src/metadata.js) reads blocks directly. The browser verifies the cleaned copy by scanning it again and decoding the image. Labels describe detected categories. They may miss details inside a removed block. For a second check, inspect a downloaded file locally with ExifTool.

- **Privacy.** The app bundles fonts, icons and the sample. Once the page loads you can disconnect and keep working. Filenames, visible details, dimensions and data encoded in pixels can still reveal information.
- **Orientation and color.** The browser renders images with non-default EXIF orientation to keep them upright. This may re-encode pixels or fall back to PNG. Removing an ICC profile may change the appearance of colors.
- **Limits.** Use static images up to 25 MB each and batches up to 100 MB. Large pixel dimensions may exceed your browser's memory. Animated PNG and WebP files are rejected.
- **Provenance.** Cleaning can discard content credentials. Keep original files for attribution and provenance. This tool does not remove SynthID or visible watermarks. Follow the disclosure rules where you publish.

## Sample and credits

[Delicate arch sunset.jpg](https://commons.wikimedia.org/wiki/File:Delicate_arch_sunset.jpg) by Palacemusic is bundled under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). This license also applies to the photo as shown in the screenshots and the metadata-stripped copy. Please keep this credit and license with any redistributed copies. The MIT license covers the project code.

The demo caption lists four EXIF values from that photograph. If you change the sample, update the caption in `index.html`, its credit and the sample test. The cleaner scans the downloaded file independently of the caption.

## Contributing

For a format issue, include browser and version, steps to reproduce, and a synthetic example if possible. Please keep private photos, coordinates and prompts out of public issues. Add a regression test under `test/` for parser changes.

Built by [Rishik Sai Bandari](https://rishiksai.online) · [More browser tools](https://rishiksai.online/tools) · [MIT license](LICENSE) · [Third-party notices](public/third-party-notices.txt)
