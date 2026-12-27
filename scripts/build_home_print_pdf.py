"""Render a local, unapproved internal proof for layout inspection."""

import argparse
import json
import sys
from contextlib import closing
from pathlib import Path

import pypdfium2 as pdfium
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from storybox_pdf.home_print_pdf import PDF_FILENAME, build_home_print_pdf
from storybox_pdf.image_provider import SyntheticFixtureImageProvider
from storybox_pdf.proof_content import proof_story


SAMPLE_PAGES = {1: "cover", 4: "morning", 5: "rain", 8: "twilight", 10: "colophon"}
RENDER_DPI = 150


def render_previews(data, output_dir):
    gutter = 24
    sheet = None
    with pdfium.PdfDocument(data) as document:
        for index in range(len(document)):
            with closing(document[index]) as page, closing(page.render(scale=RENDER_DPI / 72)) as bitmap:
                frame = bitmap.to_pil()
                w, h = frame.size
                if sheet is None:
                    sheet = Image.new("RGB", (2 * w + 3 * gutter, 5 * h + 6 * gutter), "#ece7df")
                left = (index % 2) * (w + gutter) + gutter
                top = (index // 2) * (h + gutter) + gutter
                sheet.paste(frame, (left, top))
                if index + 1 in SAMPLE_PAGES:
                    label = SAMPLE_PAGES[index + 1]
                    frame.save(output_dir / f"page-{index + 1:02}-{label}.png", dpi=(RENDER_DPI, RENDER_DPI))
        sheet.save(output_dir / "contact-sheet.png", dpi=(RENDER_DPI, RENDER_DPI))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, default=Path("proof-output"))
    args = parser.parse_args()
    data, manifest = build_home_print_pdf(**proof_story(), image_provider=SyntheticFixtureImageProvider())
    args.output_dir.mkdir(parents=True, exist_ok=True)
    (args.output_dir / PDF_FILENAME).write_bytes(data)
    (args.output_dir / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    render_previews(data, args.output_dir)
    print(f"Wrote {len(manifest['pages'])} pages, manifest, contact sheet and samples to {args.output_dir}")


if __name__ == "__main__":
    main()
