from storybox_pdf.image_provider import SCENE_IDS


TITLE = "Pippa & Bramble"
SUBTITLE = "A Day from Breakfast to Bedtime"
CHILD_NAME = "Maya"
PROOF_MONTH = "December 2026"
DEDICATION = f"For {CHILD_NAME}, and every rainy-day explorer."
TEXT_CREDIT = "Story text edited with AI from the Creative layout draft."
PICTURE_CREDIT = "AI-generated artwork: Storybox’s offline procedural watercolor fixtures, drawn with AI-written Pillow code; no external image service."
ORIGINALITY = "Pippa and Bramble are original Storybox character concepts, not prompted from any existing book, show, or artist's style."
ADULT_REVIEW = "Each one was reviewed by an adult before it was placed on the page."
FINE_PRINT = "Internal proof v1 · Not for distribution or sale · Printed at home on US Letter."
BOOK_IMPRINT = "A STORYBOX BOOK"
PROOF_CHAPTERS = (
    ("Morning Kitchen", "Morning came softly into the kitchen, warm as toast. “Today,” said Pippa, “we explore.” Bramble agreed."),
    ("Rainy Forest", "Rain tapped on every leaf. Pippa set a little paper boat on the puddle, and off it sailed."),
    ("Sunlit Meadow", "Then the clouds rolled away, and the whole meadow turned to gold."),
    ("Oak Treehouse", "High in the old oak, they stopped and listened…"),
    ("Twilight Lantern", "A lantern glowed, warm and golden, lighting the path home through the blue evening."),
    ("Bedtime Wind-Down", "Boots off. Hat off. One more story. “Goodnight, Bramble,” whispered Pippa. And the whole day curled up to sleep."),
)


def colophon_sections(*, parent_approved: bool) -> tuple[tuple[str, str], ...]:
    pictures = f"{PICTURE_CREDIT} {ADULT_REVIEW}" if parent_approved is True else PICTURE_CREDIT
    return (
        ("PIPPA & BRAMBLE", SUBTITLE),
        ("MADE FOR", f"{CHILD_NAME}, {PROOF_MONTH}"),
        ("ABOUT THE PICTURES", pictures),
        ("ABOUT PIPPA & BRAMBLE", ORIGINALITY),
        ("ABOUT THE WORDS", TEXT_CREDIT),
        ("THE FINE PRINT", FINE_PRINT),
        (BOOK_IMPRINT, ""),
    )


def proof_story() -> dict:
    return {
        "title": TITLE,
        "chapters": [{"title": title, "text": text} for title, text in PROOF_CHAPTERS],
        "scene_ids": list(SCENE_IDS),
    }


def check_story_safety(title, chapters, dedication) -> bool:
    # This offline mock does not moderate arbitrary copy; anything outside the
    # vetted draft is blocked until Trust reviews and updates the local draft.
    return title == TITLE and chapters == proof_story()["chapters"] and dedication == DEDICATION
