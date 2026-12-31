# Pippa & Bramble — internal home-print proof v1

The Flask staff proof is an offline, fixed six-scene mock, not a public book or print-fulfillment feature. Netlify publishes only the files staged in `netlify-dist/`; it omits the held concept images, trailer, poster, and starter portraits, as well as all staff proof code and art. Starter characters remain available by name and written appearance, with monograms in place of held portraits. The Flask concept preview still serves its original assets.

## Build and check the layout locally

```sh
.venv/bin/pip install -r requirements-proof.txt
.venv/bin/python scripts/build_home_print_pdf.py --output-dir proof-output
.venv/bin/python -m unittest discover -s tests -v
npm test
```

The local layout sample is intentionally unapproved and does not include the adult-review sentence. It includes the PDF, a per-page asset/geometry/ppi manifest, a 150 dpi contact sheet and five sample PNGs. The six RGB source PNGs are deterministic, AI-authored procedural illustrations made with Pillow (`scripts/make_synthetic_fixtures.py`), not live image-provider output. Export reads the sources without modifying them. The manifest reports both native ppi and effective ppi after local 2× Pillow LANCZOS interpolation. Interpolation raises the placed pixel count but does not add native detail or qualify as a watercolor-safe press upscale. Newsreader regular and italic come from [the OFL font project](https://github.com/productiontype/Newsreader) at 400 weight and optical size 17; the OFL is bundled with the font files.

## Staff workflow

1. Configure `STAFF_PROOF_TOKEN` on the Flask host; leave it unset to disable the routes. Use an explicitly provisioned `APPROVAL_SECRET` across workers to share approval validation. Rate limiting is per process, shared across the two staff operations.
2. After the parent reviews the exact story and illustrations, POST the output of `proof_story()` (from `storybox_pdf.proof_content`) plus `"parent_confirmed": true` to `/api/staff/home-print-pdf/approve`, with the credential in the `X-Storybox-Staff-Token` header.
3. POST the same payload with the returned `approval_token` to `/api/staff/home-print-pdf/export`, using the same staff header. The service rechecks local safety and only then exports the PDF with the adult-review disclosure. Unvetted text is blocked rather than sent to an external moderation service. New text, dedications or image fixtures are outside this mock and must be vetted before changing its local allowlists.

## Home print

Select US Letter, landscape, **Actual size / 100%**, Matte media, High/Best quality, borderless off, and headers/footers off. Use bright-white or natural-white matte paper, 120–150 gsm (32–40 lb). The proof uses the fixed left-bound page map, not mirrored duplex margins. If printing duplex, select flip on short edge.

Reviewers still need to sign off on craft, copy and disclosure, and to check a physical print of pages 1, 5, 8 and 10. The preview is not a press proof or clearance for distribution.
