from pathlib import Path
import re
import shutil


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "static"
OUTPUT = ROOT / "netlify-dist"

def replace_once(text: str, old: str, new: str) -> str:
    if old not in text:
        raise RuntimeError(f"Expected markup not found: {old!r}")
    return text.replace(old, new, 1)


def sub_once(text: str, pattern: str, replacement: str) -> str:
    updated, count = re.subn(pattern, replacement, text, count=1, flags=re.DOTALL)
    if count != 1:
        raise RuntimeError(f"Expected pattern not found: {pattern!r}")
    return updated


def build_preview(output: Path = OUTPUT) -> Path:
    if output.exists():
        shutil.rmtree(output)

    shutil.copytree(
        SOURCE,
        output,
        ignore=shutil.ignore_patterns("art", "privacy.html", "terms.html", "app.js"),
    )

    index_path = output / "index.html"
    index = index_path.read_text(encoding="utf-8")
    index = replace_once(
        index,
        '<link rel="stylesheet" href="/styles.css">',
        '<link rel="stylesheet" href="/styles.css">\n'
        '  <link rel="stylesheet" href="/netlify-preview.css">',
    )
    index = replace_once(
        index,
        "  <main>",
        '  <main>\n'
        '    <div class="netlify-preview-note" role="status">\n'
        '      <strong>Design preview</strong>\n'
        '      <span>Story creation, audio, policies, and commerce are not enabled on this public preview.</span>\n'
        '    </div>',
    )
    index = replace_once(
        index,
        '<script src="/app.js" defer></script>',
        '<script src="/netlify-preview.js" defer></script>',
    )
    index = sub_once(
        index,
        r'<div class="hero-art">.*?</div>\s*</div>\s*(?=<div class="workspace")',
        '<div class="hero-art" role="img" aria-label="Abstract Storybox Studio editorial graphic"></div>\n'
        '      </div>\n\n      ',
    )
    index = sub_once(
        index,
        r'\s*<section class="watercolor-showcase".*?</section>',
        "",
    )
    preview_copy = {
        "Create original, narrated stories for the audio player your child already loves.":
            "Preview the Storybox Studio design for parent-reviewed family audio stories.",
        '<p class="eyebrow">A story made for tonight</p>':
            '<p class="eyebrow">Design preview · In development</p>',
        "You set the ingredients. Storybox writes and narrates an original adventure, ready for a Creative Tonie, Yoto card, or bedtime speaker—with printable watercolor picture books on the way.":
            "Preview the parent-led experience we’re building for original family stories and narration.",
        "<span>Parent review required</span>":
            "<span>Planned: parent review</span>",
        "<span>No child account</span>":
            "<span>No child accounts</span>",
        "<span>Saved on your device</span>":
            "<span>No data collected here</span>",
        "Approved stories are saved on this device. We do not create a child profile on our server.":
            "This public preview does not collect or save stories. When creation launches, approved stories are planned to stay on the adult's device with no child profile on our server.",
        "Create and approve a story to save it here on this device.":
            "Saved stories will appear here once creation is enabled.",
        '<button class="primary-button compact" data-go-create>Create a story</button>':
            '<button class="primary-button compact" data-go-create disabled>Preview only</button>',
        '<p class="product-kicker">Available now</p>':
            '<p class="product-kicker">In development</p>',
        "Create, review, narrate, and download a chaptered story for the player you already own.":
            "The planned experience will let parents create, review, and narrate a chaptered story.",
        "<li>Reusable audio download</li>":
            "<li>Screen-free listening focus</li>",
        '<button class="primary-button compact" data-go-create>Make a story</button>':
            '<button class="primary-button compact" data-go-create disabled>Preview only</button>',
        "Start digital. Add the physical player when it makes sense for your family.":
            "Planned digital offerings only. Commerce and physical fulfillment are not enabled.",
        "We ask for an age range and optional nickname. Do not enter a full name, birthday, school, address, health detail, photo, or contact information.":
            "This preview collects no data. When launched, we plan to ask only for an age range and optional nickname—never a full name, birthday, school, address, health detail, photo, or contact information.",
        "Every story starts as a draft. Read and approve it before creating audio. AI can misunderstand a prompt or produce something that does not fit your family.":
            "In the planned workflow, every story will start as a draft for a parent to read and approve before audio is generated.",
        "The first version is for adults. Stories are saved in the adult's browser, not in a profile made for the child.":
            "The planned experience is designed for adults, without creating child accounts or child profiles on our servers.",
        "Describe traits and themes, not Disney, Marvel, or other protected characters. We prompt the model to create new worlds rather than imitate existing ones.":
            "The planned experience focuses on original worlds, traits, and themes rather than imitating protected characters.",
        "Our prompts avoid graphic danger, cruelty, shame, secrets from adults, medical advice, and risky instructions. They encourage asking a trusted grown-up for help.":
            "Planned story guidelines aim to avoid graphic danger, cruelty, shame, secrets from adults, medical advice, and risky instructions.",
    }
    for current, replacement in preview_copy.items():
        index = replace_once(index, current, replacement)
    index = replace_once(
        index,
        '<form id="story-form" class="story-form">',
        '<form id="story-form" class="story-form">\n'
        '          <fieldset class="netlify-preview-controls" disabled>',
    )
    index = replace_once(
        index,
        "        </form>",
        "          </fieldset>\n"
        "        </form>",
    )
    index = sub_once(
        index,
        r'<div class="empty-preview" id="empty-preview">.*?</div>\s*'
        r'<div class="story-preview hidden" id="story-preview">.*?(?=\s*</aside>)',
        """
<div class="empty-preview static-story-sample" id="empty-preview">
            <p class="eyebrow">Editorial story sample</p>
            <h2>Mara and the Moonlit Map</h2>
            <p>A short example of the planned parent-review experience.</p>
            <details class="sample-chapter" open>
              <summary>1. The Silver Map</summary>
              <p>Mara found a silver map beneath the porch swing. One tiny star marked the words: “Bring a brave friend.”</p>
            </details>
            <details class="sample-chapter">
              <summary>2. The Firefly Path</summary>
              <p>She packed two oat biscuits and called Pip, the terrier next door. Together they followed the fireflies to the pond.</p>
            </details>
            <details class="sample-chapter">
              <summary>3. The Teacup Boat</summary>
              <p>A boat no bigger than a bathtub waited in the reeds, with room for one child, one dog, and exactly two biscuits.</p>
            </details>
            <details class="sample-chapter">
              <summary>4. A Star for Home</summary>
              <p>Across the pond, Mara found a warm little star and carried its glow home in her coat pocket.</p>
            </details>
          </div>""".strip(),
    )
    index = sub_once(
        index,
        r'\s*<article class="product-card">\s*<div class="product-art figure-art".*?'
        r'<article class="product-card muted-product">.*?</article>',
        "",
    )
    index = sub_once(
        index,
        r'\s*<article>\s*<span class="safety-number">06</span>.*?</article>',
        "",
    )
    index = sub_once(
        index,
        r'(<div class="workspace">\s*)(<form id="story-form".*?</form>)\s*'
        r'(<aside class="preview-panel".*?</aside>)(\s*</div>)',
        r"\1\3\n\n\2\4",
    )
    index = sub_once(
        index,
        r'<div class="legal-callout">.*?</div>\s*</div>',
        '<div class="legal-callout">\n'
        '        <div>\n'
        '          <h2>Public design preview only.</h2>\n'
        '          <p>Formal privacy notices and terms remain under legal review and are not published from this preview.</p>\n'
        '        </div>\n'
        '      </div>',
    )
    index = replace_once(
        index,
        '    <div>\n'
        '      <a href="/privacy">Privacy</a>\n'
        '      <a href="/terms">Terms</a>\n'
        '    </div>',
        "    <div><span>Design preview only</span></div>",
    )
    index_path.write_text(index, encoding="utf-8")

    (output / "netlify-preview.css").write_text(
    """
.hero {
  grid-template-columns: minmax(0, 1.25fr) minmax(260px, .75fr);
}

.hero-art {
  min-height: 330px;
  border: 1px solid rgba(23, 36, 59, .12);
  border-radius: 28px;
  background:
    radial-gradient(circle at 70% 25%, rgba(243, 201, 99, .95) 0 16%, transparent 16.5%),
    linear-gradient(145deg, transparent 0 42%, rgba(255, 255, 255, .58) 42.5% 62%, transparent 62.5%),
    linear-gradient(160deg, #d5e2cd 0 34%, #fbf8f1 34.5% 67%, #e9664c 67.5% 100%);
  box-shadow: 0 24px 50px rgba(23, 36, 59, .12);
  overflow: hidden;
}

.hero-art::before {
  content: "Storybox Studio";
  position: absolute;
  inset: 38px 34px auto;
  color: #17243b;
  font-family: Georgia, "Times New Roman", serif;
  font-size: clamp(30px, 4vw, 52px);
  line-height: 1;
}

.hero-art::after {
  content: "Original stories for your family";
  position: absolute;
  right: 28px;
  bottom: 28px;
  left: 28px;
  padding: 17px 20px;
  border: 1px solid rgba(23, 36, 59, .13);
  border-radius: 16px;
  background: rgba(255, 255, 255, .8);
  color: #344d5e;
  font-size: 14px;
  font-weight: 750;
  backdrop-filter: blur(8px);
}

.hero-spread-card,
.hero-spread-stack,
.watercolor-showcase {
  display: none;
}

.netlify-preview-note {
  display: flex;
  align-items: center;
  gap: 12px;
  max-width: 1132px;
  margin: 24px auto 0;
  padding: 13px 18px;
  border: 1px solid #ded8cc;
  border-radius: 14px;
  background: #fff8df;
  color: #526071;
  font-size: 13px;
}

.netlify-preview-note strong {
  color: #17243b;
}

.workspace {
  margin-top: 24px;
}

.netlify-preview-controls {
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.static-story-sample {
  align-items: flex-start;
  text-align: left;
}

.static-story-sample .eyebrow {
  margin-bottom: 4px;
}

.static-story-sample p {
  max-width: 44ch;
}

.sample-chapter {
  width: 100%;
  padding: 12px 0;
  border-top: 1px solid rgba(23, 36, 59, .12);
}

.sample-chapter summary {
  cursor: pointer;
  color: #17243b;
  font-weight: 750;
}

.sample-chapter p {
  margin: 10px 0 0;
}

@media (max-width: 900px) {
  .hero {
    grid-template-columns: 1fr;
  }

  .hero-art {
    min-height: 210px;
  }

  .netlify-preview-note {
    margin-right: 20px;
    margin-left: 20px;
  }

  .workspace { margin-top: 24px; }
}

@media (max-width: 620px) {
  .hero-art {
    min-height: 165px;
    border-radius: 20px;
  }

  .hero-art::before {
    inset: 24px 22px auto;
    font-size: 34px;
  }

  .hero-art::after {
    right: 18px;
    bottom: 18px;
    left: 18px;
    padding: 12px 14px;
    font-size: 12px;
  }

}
""".strip()
    + "\n",
    encoding="utf-8",
)

    (output / "netlify-preview.js").write_text(
        """
document.addEventListener("DOMContentLoaded", () => {
  const views = [...document.querySelectorAll(".view")];
  const links = [...document.querySelectorAll("[data-view-link]")];
  const showView = (name, moveFocus = false) => {
    let activeView = null;
    views.forEach((view) => {
      const isActive = view.dataset.view === name;
      view.classList.toggle("active", isActive);
      view.hidden = !isActive;
      if (isActive) activeView = view;
    });
    links.forEach((link) => {
      const isActive = link.dataset.viewLink === name;
      link.classList.toggle("active", isActive);
      if (isActive) {
        link.setAttribute("aria-current", "page");
      } else {
        link.removeAttribute("aria-current");
      }
    });
    if (moveFocus && activeView) {
      const heading = activeView.querySelector("h1, h2");
      if (heading) {
        heading.setAttribute("tabindex", "-1");
        heading.focus();
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };
  showView("create", false);
  links.forEach((link) => link.addEventListener("click", () => showView(link.dataset.viewLink, true)));

  const form = document.querySelector("#story-form");
  if (form) {
    form.addEventListener("submit", (event) => event.preventDefault(), true);
  }
  document.querySelectorAll(
    "#story-form input, #story-form textarea, #story-form select, #story-form button, [data-go-create]"
  ).forEach((control) => {
    control.disabled = true;
    control.title = "Story creation is not enabled on this design preview.";
  });
  const button = document.querySelector("#generate-button");
  if (button) button.textContent = "Preview only";
  const status = document.querySelector("#form-status");
  if (status) status.textContent = "Design preview only. No story details are submitted from this page.";
});
""".strip()
        + "\n",
        encoding="utf-8",
    )

    verify_preview(output)
    return output


def verify_preview(output: Path = OUTPUT) -> None:
    for forbidden_path in ("art", "privacy.html", "terms.html", "app.js"):
        if (output / forbidden_path).exists():
            raise RuntimeError(f"Forbidden artifact present in Netlify output: {forbidden_path}")

    html = (output / "index.html").read_text(encoding="utf-8")
    js = (output / "netlify-preview.js").read_text(encoding="utf-8")

    for forbidden in (
        "/art/",
        "app.js",
        "/api/",
        "/privacy",
        "/terms",
        "us.tonies.com",
        "Official product",
        "Story starter bundle",
        "Put it on a Creative Tonie",
        "You control the copy",
        "Downloaded audio is yours",
        'id="story-preview"',
        "watercolor-showcase",
    ):
        if forbidden in html:
            raise RuntimeError(f"Forbidden content present in Netlify index.html: {forbidden}")

    for forbidden_js in ("fetch(", "/api/", "localStorage"):
        if forbidden_js in js:
            raise RuntimeError(f"Forbidden network/storage reference in netlify-preview.js: {forbidden_js}")

    if html.count('class="sample-chapter"') != 4:
        raise RuntimeError("Expected 4 sample chapters in Netlify preview")
    if '<fieldset class="netlify-preview-controls" disabled>' not in html:
        raise RuntimeError("Expected disabled fieldset in Netlify preview")


if __name__ == "__main__":
    build_preview()
