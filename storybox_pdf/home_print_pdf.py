import io
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageChops
from reportlab.lib.colors import HexColor
from reportlab.pdfbase import pdfdoc, pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas

from storybox_pdf.image_provider import ImageProvider, srgb_profile
from storybox_pdf.proof_content import (
    ADULT_REVIEW, CHILD_NAME, DEDICATION, FINE_PRINT, ORIGINALITY, PICTURE_CREDIT, PROOF_MONTH,
    SUBTITLE, TEXT_CREDIT,
)


PAGE_SIZE = (792, 612)
PDF_FILENAME = "storybox_pippa_bramble_home_proof_v1.pdf"
PDF_TITLE = "Pippa & Bramble — Home Proof v1"
FONT_DIR = Path(__file__).with_name("fonts")
CHARCOAL = HexColor("#2B2420")
SEPIA = HexColor("#6E5A4E")
LIVE_CENTER = 405
TEXT_WIDTH = 432
STORY_LAYOUTS = ("B", "A", "A", "B", "A", "C")
LAYOUTS = {
    "Cover": ((117, 198, 576, 324), None),
    "A": ((54, 36, 702, 394.875), (458, 567)),
    "B": ((189, 72, 432, 324), (432, 540)),
    "C": ((225, 72, 360, 270), (378, 540)),
}


@lru_cache(maxsize=1)
def register_fonts() -> tuple[str, str]:
    for name in ("Newsreader", "EBGaramond", "Georgia"):
        regular, italic = (FONT_DIR / f"{name}-{style}.ttf" for style in ("Regular", "Italic"))
        if regular.is_file() and italic.is_file():
            for role, file in (("Proof-Regular", regular), ("Proof-Italic", italic)):
                pdfmetrics.registerFont(TTFont(role, file))
            return "Proof-Regular", "Proof-Italic"
    raise RuntimeError("Install Newsreader or a supported proof serif, in regular and italic.")


def attach_srgb(pdf):
    profile = pdfdoc.PDFStream(
        pdfdoc.PDFDictionary({"N": 3, "Alternate": pdfdoc.PDFName("DeviceRGB")}),
        srgb_profile(),
    )
    profile_ref = pdf._doc.Reference(profile, "ProofRGB")
    intent = pdfdoc.PDFDictionary({
        "Type": pdfdoc.PDFName("OutputIntent"),
        "S": pdfdoc.PDFName("GTS_PDFA1"),
        "OutputConditionIdentifier": pdfdoc.PDFString("sRGB IEC61966-2.1"),
        "DestOutputProfile": profile_ref,
    })
    catalog = pdf._doc.Catalog
    catalog.__NoDefault__ = [*catalog.__NoDefault__, "OutputIntents"]
    catalog.OutputIntents = pdfdoc.PDFArray([intent])
    return profile_ref


def wrap(text, font, size, width, max_chars=None):
    words = text.split()
    lines = []
    line = ""

    def fits(value):
        return (max_chars is None or len(value) <= max_chars) and (
            pdfmetrics.stringWidth(value, font, size) <= width
        )

    for word in words:
        candidate = f"{line} {word}" if line else word
        if fits(candidate):
            line = candidate
        elif line and fits(word):
            lines.append(line)
            line = word
        else:
            raise ValueError("A word does not fit the proof text measure.")
    if line:
        lines.append(line)
    if len(lines) > 1 and " " not in lines[-1]:
        before, _, last = lines[-2].rpartition(" ")
        pair = f"{last} {lines[-1]}"
        if not before or not fits(pair):
            raise ValueError("Break the story text without a one-word last line.")
        lines[-2:] = [before, pair]
    return lines


def put_text(pdf, text, x, y, font, size, color=CHARCOAL, tracking=0, centered=True):
    pdf.setFillColor(color)
    if centered:
        x -= (pdfmetrics.stringWidth(text, font, size) + tracking * max(0, len(text) - 1)) / 2
    origin = pdf.beginText(x, PAGE_SIZE[1] - y)
    origin.setFont(font, size)
    if tracking:
        origin.setCharSpace(tracking)
    origin.textLine(text)
    if tracking:
        origin.setCharSpace(0)
    pdf.drawText(origin)


def feather(image, width_pt):
    edge = round(image.width * 21 / width_pt)

    def axis_mask(length):
        values = bytes(round(255 * (t * t * (3 - 2 * t))) for t in (i / edge for i in range(edge)))
        return Image.frombytes("L", (length, 1), values + b"\xff" * (length - 2 * edge) + values[::-1])

    horizontal = axis_mask(image.width).resize(image.size, Image.Resampling.NEAREST)
    vertical = axis_mask(image.height).transpose(Image.Transpose.ROTATE_90).resize(
        image.size, Image.Resampling.NEAREST
    )
    return ImageChops.multiply(horizontal, vertical)


def place_plate(pdf, profile_ref, provider, scene_id, layout):
    box, _ = LAYOUTS[layout]
    x, y, w, h = box
    scene = provider.get_scene_image(scene_id)
    image = scene.image
    if abs(image.width / image.height / (w / h) - 1) > 0.005:
        raise ValueError(f"{scene_id} does not match the {layout} aspect ratio; flag to Creative.")
    resolution = (image.width * 72 / w, image.height * 72 / h)
    if min(resolution) < 240:
        raise ValueError(f"{scene_id} is below the 240 ppi floor.")

    name = f"Plate-{layout}-{scene_id}"
    image_info = {
        "Type": pdfdoc.PDFName("XObject"),
        "Subtype": pdfdoc.PDFName("Image"),
        "Width": image.width,
        "Height": image.height,
        "BitsPerComponent": 8,
    }
    if layout in ("B", "C"):
        mask = pdfdoc.PDFStream(
            pdfdoc.PDFDictionary({**image_info, "ColorSpace": pdfdoc.PDFName("DeviceGray")}),
            feather(image, w).tobytes(),
            filters=[pdfdoc.PDFZCompress],
        )
        image_info["SMask"] = pdf._doc.Reference(mask, f"{name}-Mask")
    jpeg = io.BytesIO()
    image.save(jpeg, "JPEG", quality=96, subsampling=0, icc_profile=srgb_profile())
    image_info["ColorSpace"] = pdfdoc.PDFArray([pdfdoc.PDFName("ICCBased"), profile_ref])
    image_info["Filter"] = pdfdoc.PDFName("DCTDecode")
    pdf._doc.addForm(name, pdfdoc.PDFStream(pdfdoc.PDFDictionary(image_info), jpeg.getvalue()))
    pdf.saveState()
    pdf.translate(x, PAGE_SIZE[1] - y - h)
    pdf.scale(w, h)
    pdf.doForm(name)
    pdf.restoreState()
    return {
        "scene_id": scene_id,
        "source_pixels": scene.source_size,
        "source_mime": scene.source_mime,
        "placed_pixels": image.size,
        "box_pt_top_left": box,
        "effective_ppi": [round(axis, 2) for axis in resolution],
        "meets_300_ppi_target": min(resolution) >= 300,
        "upscaler": scene.upscale_settings,
    }


def story_lines(pdf, text, layout, font):
    _, (top, bottom) = LAYOUTS[layout]
    lines = wrap(text, font, 17, TEXT_WIDTH, max_chars=52)
    if not 1 <= len(lines) <= {"A": 4, "B": 4, "C": 5}[layout]:
        raise ValueError("Story text does not fit its proof layout.")
    midpoint = (top + bottom) / 2
    first = round((midpoint - (len(lines) - 1) * 13 + 5) / 6) * 6
    for index, line in enumerate(lines):
        centered = len(lines) <= 2
        put_text(pdf, line, LIVE_CENTER if centered else LIVE_CENTER - TEXT_WIDTH / 2,
                 first + index * 26, font, 17, centered=centered)


def draw_colophon(pdf, parent_approved, font):
    pictures = f"{PICTURE_CREDIT} {ADULT_REVIEW}" if parent_approved is True else PICTURE_CREDIT
    sections = (
        ("PIPPA & BRAMBLE", SUBTITLE),
        ("MADE FOR", f"{CHILD_NAME}, {PROOF_MONTH}"),
        ("ABOUT THE PICTURES", pictures),
        ("ABOUT PIPPA & BRAMBLE", ORIGINALITY),
        ("ABOUT THE WORDS", TEXT_CREDIT),
        ("THE FINE PRINT", FINE_PRINT),
    )
    y = 180
    for label, copy in sections:
        put_text(pdf, label, LIVE_CENTER, y, font, 9, SEPIA, tracking=0.54)
        for line in wrap(copy, font, 10.5, 360):
            y += 15
            put_text(pdf, line, LIVE_CENTER, y, font, 10.5)
        y += 18
    put_text(pdf, "A STORYBOX BOOK", LIVE_CENTER, y, font, 9, SEPIA, tracking=0.54)


def build_home_print_pdf(title: str, chapters: list[dict], scene_ids: list[str], *,
                         image_provider: ImageProvider, parent_approved: bool = False) -> tuple[bytes, dict]:
    regular, italic = register_fonts()
    output = io.BytesIO()
    pdf = Canvas(output, pagesize=PAGE_SIZE, pageCompression=1, pdfVersion=(1, 4), initialFontName=regular)
    pdf.setTitle(PDF_TITLE)
    pdf.setAuthor("Storybox Studio")
    profile_ref = attach_srgb(pdf)
    pages = []

    def close_page(layout, image=None):
        page = {"page": len(pages) + 1, "layout": layout}
        if image is not None:
            page.update(image)
        pages.append(page)
        pdf.showPage()

    put_text(pdf, title, LIVE_CENTER, 120, regular, 44, tracking=0.44)
    put_text(pdf, SUBTITLE, LIVE_CENTER, 152, italic, 16, SEPIA)
    cover = place_plate(pdf, profile_ref, image_provider, scene_ids[2], "Cover")
    put_text(pdf, "A STORYBOX BOOK", LIVE_CENTER, 558, regular, 9, SEPIA, tracking=0.54)
    close_page("Cover", cover)
    put_text(pdf, title, LIVE_CENTER, 250, regular, 32)
    put_text(pdf, SUBTITLE, LIVE_CENTER, 280, italic, 16, SEPIA)
    put_text(pdf, TEXT_CREDIT, LIVE_CENTER, 330, regular, 11)
    close_page("Title")
    put_text(pdf, DEDICATION, LIVE_CENTER, 290, italic, 16, SEPIA)
    close_page("Dedication")

    for chapter, scene_id, layout in zip(chapters, scene_ids, STORY_LAYOUTS, strict=True):
        image = place_plate(pdf, profile_ref, image_provider, scene_id, layout)
        story_lines(pdf, chapter["text"], layout, regular)
        close_page(layout, image)

    draw_colophon(pdf, parent_approved, regular)
    close_page("Back Colophon")
    pdf.save()
    return output.getvalue(), {
        "title": PDF_TITLE,
        "page_size_pt": PAGE_SIZE,
        "color_profile": "sRGB IEC61966-2.1",
        "parent_approved": parent_approved is True,
        "pages": pages,
    }
