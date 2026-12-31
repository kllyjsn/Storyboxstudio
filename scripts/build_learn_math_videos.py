#!/usr/bin/env python3
"""Produce the first 3 Storybox Learn Math videos (0-12m, 1-2, 2-3) at 1080p Veo 3.1 quality.

Optimizes for cost, speed, and quality:
- Cost: Veo 3.1 Fast (1080p/8s silent) for Scene 1 hero hook + Veo 3.1 Lite (1080p/8s silent) for Scenes 2-6
  (estimated ~$2.80/video at OpenRouter's published $0.80 Fast + $0.40 Lite rates; actual provider spend & elapsed time recorded in metadata.json).
- Speed: Concurrent image generation, concurrent Veo video polling, concurrent TTS, with SHA-256 disk caching.
- Quality: Consistent watercolor storybook style, forward-only 1080p animation, clean English narration,
  warm acoustic music bed (-14 LUFS), interactive developmental pauses, WebVTT captions, and offline companions.
"""

from __future__ import annotations

import base64
import concurrent.futures
import hashlib
import json
import math
import os
import struct
import subprocess
import sys
import time
import urllib.error
import urllib.request
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_ROOT = ROOT / "factory" / "learn-math"

OR_BASE = "https://openrouter.ai/api/v1"
IMAGE_MODEL = os.environ.get("STORYBOX_LEARN_IMAGE_MODEL", "google/gemini-nano-banana-3")
TTS_MODEL = os.environ.get("STORYBOX_LEARN_TTS_MODEL", "google/gemini-3.8-flash-lite-tts")
HERO_VIDEO_MODEL = os.environ.get("STORYBOX_LEARN_HERO_VIDEO_MODEL", "google/veo-3.1-fast")
SCENE_VIDEO_MODEL = os.environ.get("STORYBOX_LEARN_SCENE_VIDEO_MODEL", "google/veo-3.1-lite")
SAMPLE_RATE = 48000

WATERCOLOR_STYLE = (
    "Hand-painted classic children's picture-book gouache and watercolor illustration on warm cream cotton paper, "
    "soft natural morning light, rounded friendly shapes, tactile visible brushstrokes, gentle calm color palette, "
    "wide 16:9 composition, strictly no text, no letters, no numbers, no watermarks, no borders."
)

EPISODES = [
    {
        "id": "learn-math-01-rhythm-patterns",
        "title": "Tap, Tap, Glow! — Rhythm, Contrast & First Patterns",
        "seriesTitle": "Storybox Learn: First Math",
        "ageBand": "0-12m",
        "topic": "math",
        "contentType": "story-film",
        "hook": "Gentle repeating patterns, high-contrast watercolor shapes, and warm parent-baby turn-taking.",
        "synopsis": (
            "Designed for babies from birth to 12 months and their caregivers to watch together slowly. "
            "A glowing golden moon, deep indigo star, and warm terracotta drum introduce soft AAB patterns "
            "(tap-tap-glow, round-round-tall) with unhurried pauses for clapping, smiling, and turn-taking."
        ),
        "learningGoal": (
            "Introduce visual contrast, steady auditory pulse, and simple repeating AAB patterns (tap, tap, glow) "
            "through calm parent-and-baby co-viewing."
        ),
        "qualityRubric": (
            "Birth-to-12m developmental pacing; high-contrast warm shapes; zero frantic cuts; "
            "clean English narration with turn-taking pauses; screen-free caregiver companion."
        ),
        "voice": "Kore",
        "voiceInstructions": (
            "Speak in warm, soothing, crystal-clear American English like a loving parent talking softly to a baby. "
            "Slow, musical, gentle cadence with clear pronunciation and zero language switching."
        ),
        "musicRootHz": 261.63,  # C4 warm lullaby
        "standardsAlignments": [
            {
                "frameworkId": "ma-infant-toddler",
                "frameworkName": "Massachusetts Early Learning Guidelines for Infants and Toddlers",
                "code": "Cognitive: Patterns & Rhythm",
                "description": "Attends to high-contrast objects, repeating sounds, and predictable caregiver turn-taking.",
                "sourceUrl": "https://www.mass.gov/info-details/massachusetts-early-learning-guidelines-for-infants-and-toddlers",
            },
            {
                "frameworkId": "head-start-elof",
                "frameworkName": "Head Start Early Learning Outcomes Framework: Ages Birth to Five",
                "code": "IT-C 8",
                "description": "Shows interest in repeating visual and auditory sequences during shared sensory play.",
                "sourceUrl": "https://headstart.gov/interactive-head-start-early-learning-outcomes-framework-ages-birth-five",
            },
        ],
        "characterAnchor": (
            "Consistent nursery palette: warm cream cotton blanket, deep indigo night-sky tones, golden amber lantern glow, "
            "and soft terracotta wood. High-contrast simple rounded shapes, zero characters or text."
        ),
        "sourceNotes": [
            {
                "title": "Head Start Early Learning Outcomes Framework (Birth to Five)",
                "organization": "HHS Office of Head Start",
                "url": "https://headstart.gov/interactive-head-start-early-learning-outcomes-framework-ages-birth-five",
                "note": "Developmental progression reference for infant early pattern and rhythm perception.",
            },
        ],
        "parentGuide": {
            "whyItMatters": "Slow visual contrast and steady repeating AAB rhythms (tap, tap, glow) support early auditory tracking, attention, and joyful parent-baby turn-taking.",
            "talkAbout": [
                "Tap baby's foot or palm twice on 'tap, tap' and pause with a big smile on 'glow.'",
                "Point to the bright golden circle and deep indigo star and name them softly.",
                "Wait quietly during each pause so baby has time to kick, coo, or look back at you.",
            ],
            "tryTogether": "Watch slowly together with baby in your lap, then try the Kitchen Rhythm & Contrast Cards game on the floor mat.",
        },
        "offlineCompanion": {
            "title": "Kitchen Rhythm & Contrast Cards",
            "activity": (
                "Draw one big bold circle on one sheet and one bold star on another. Hold the circle 10 inches from baby's eyes "
                "and glide slowly left to right. Tap a wooden spoon twice on the floor (tap, tap) and wave a soft scarf (whoosh!) "
                "three times in an AAB rhythm, pausing for baby's smile or wiggle."
            ),
            "materials": ["1 wooden spoon", "1 soft scarf", "2 sheets of paper + dark marker"],
            "prompts": [
                "Tap, tap... whoosh! Watch baby's eyes track the scarf.",
                "Pause for 3 seconds and notice baby's kick, coo, or smile.",
            ],
            "drawingPrompt": "Draw two bold high-contrast shapes (a large circle and a large star) to hold up during tummy time.",
            "mathConnection": "Builds early temporal pattern recognition (AAB rhythm) and visual tracking.",
            "safetyNote": "Always supervise baby with household objects; keep small items out of reach.",
        },
        "scenes": [
            {
                "imagePrompt": (
                    "A bold, glowing warm golden full moon floating softly beside a deep indigo night-sky cushion "
                    "on a cozy cream nursery blanket, high-contrast simple round shape, gentle firefly sparkles. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Slow, serene forward camera glide toward the warm glowing golden moon as soft watercolor light pulses gently "
                    "and tiny golden motes drift peacefully. Calm, soothing motion, no text, no speech."
                ),
                "narration": "Hello, little one. Look at the warm golden moon... glowing bright and round.",
                "pauseAfter": 1.6,
            },
            {
                "imagePrompt": (
                    "A simple high-contrast terracotta wooden baby drum sitting on a soft cream woven rug beside a bright golden lantern, "
                    "clean uncluttered composition, warm morning sunlight. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Gentle rhythmic bounce of warm light across the terracotta drum twice, followed by the golden lantern softly brightening. "
                    "Slow peaceful motion, no text, no speech."
                ),
                "narration": "Listen to our pattern. Tap... tap... glow! Let's try that softly together. Tap... tap... glow.",
                "pauseAfter": 2.0,
            },
            {
                "imagePrompt": (
                    "Three large simple high-contrast watercolor shapes arranged in a calm horizontal row on cream paper: "
                    "a deep navy circle, a bright golden star, and another deep navy circle, playful nursery mobile style. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Gentle swaying breeze moves the navy circle, golden star, and navy circle in a slow peaceful pendulum rhythm. "
                    "Uncluttered calm motion, no text, no speech."
                ),
                "narration": "Circle... star... circle! What comes next in our gentle pattern? A shining golden star.",
                "pauseAfter": 2.0,
            },
            {
                "imagePrompt": (
                    "A friendly wooden turtle rattle with bold cream and forest-green shell rings resting next to a soft ochre sun pillow "
                    "on a sunlit wooden nursery floor, uncluttered simple shapes. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "The wooden turtle rocks gently side to side in a steady slow rhythm while soft sunbeams shimmer on the cream floor. "
                    "Peaceful motion, no text, no speech."
                ),
                "narration": "Rock left... rock right... smile! Now it's your turn to wiggle and play.",
                "pauseAfter": 2.2,
            },
            {
                "imagePrompt": (
                    "A calm twilight nursery window showing two bold white clouds drifting slowly past a warm crescent moon "
                    "in a deep slate-blue sky, high contrast and deeply soothing. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "The two soft watercolor clouds drift slowly forward across the deep slate-blue sky as the crescent moon glows warmly. "
                    "Ultra-calm motion, no text, no speech."
                ),
                "narration": "Cloud... moon... cloud... moon. Everything has a peaceful rhythm.",
                "pauseAfter": 1.8,
            },
            {
                "imagePrompt": (
                    "A cozy cream quilt with a golden glowing lantern and a deep indigo star plush resting peacefully side by side, "
                    "warm sleepy bedtime glow, uncluttered composition. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Slow gentle pull-back as the warm golden lantern softly dims to a cozy amber bedtime glow. "
                    "Peaceful lullaby motion, no text, no speech."
                ),
                "narration": "Tap... tap... glow. Wonderful listening, little friend. Now let's play a rhythm game together.",
                "pauseAfter": 1.4,
            },
        ],
    },
    {
        "id": "learn-math-02-two-boots-three-apples",
        "title": "Two Boots, Three Apples — More, Less & One-to-One Matching",
        "seriesTitle": "Storybox Learn: First Math",
        "ageBand": "1-2",
        "topic": "math",
        "contentType": "story-film",
        "hook": "Everyday counting with Pippa & Bramble—two boots, three orchard apples, and matching one-to-one.",
        "synopsis": (
            "Pippa the curious cream rabbit and Bramble the gentle brown bear get ready for a sunny orchard walk. "
            "Toddlers ages 1–2 match one yellow boot to each foot (one, two!), count three crisp red apples into a woven basket, "
            "and compare which basket has more and which has less."
        ),
        "learningGoal": (
            "Practice one-to-one correspondence (one boot per foot), small-set counting to three, "
            "and concrete comparison of more versus less."
        ),
        "qualityRubric": (
            "Age 1–2 concrete everyday objects; clear unhurried counting to 3; warm look-and-point pauses; "
            "consistent watercolor characters; zero flashy overstimulation."
        ),
        "voice": "Charon",
        "voiceInstructions": (
            "Speak in warm, friendly, crystal-clear American English like a calm preschool storyteller. "
            "Unhurried pacing, joyful emphasis on counting numbers one, two, three, and zero language switching."
        ),
        "musicRootHz": 293.66,  # D4 bright folk
        "standardsAlignments": [
            {
                "frameworkId": "ma-infant-toddler",
                "frameworkName": "Massachusetts Early Learning Guidelines for Infants and Toddlers",
                "code": "Cognitive: Quantity & Matching",
                "description": "Matches objects one-to-one and begins using early quantity words like one, two, three, and more.",
                "sourceUrl": "https://www.mass.gov/info-details/massachusetts-early-learning-guidelines-for-infants-and-toddlers",
            },
            {
                "frameworkId": "naeyc-dap",
                "frameworkName": "NAEYC Developmentally Appropriate Practice",
                "code": "Toddler Math Play",
                "description": "Connects counting and quantity comparisons to real everyday routines like putting on boots and sharing fruit.",
                "sourceUrl": "https://www.naeyc.org/resources/position-statements/dap/principles",
            },
        ],
        "characterAnchor": (
            "Character continuity lock: Pippa is always a small cream lop-eared rabbit wearing a sage-green knit button cardigan "
            "(barefoot on the porch in Scene 1 beside her two loose yellow rain boots; wearing both bright yellow rain boots in Scenes 2-6); "
            "Bramble is always a gentle warm cinnamon-brown bear with round ears and a soft ochre scarf."
        ),
        "sourceNotes": [
            {
                "title": "Massachusetts Early Learning Guidelines for Infants and Toddlers",
                "organization": "Massachusetts Department of Early Education and Care",
                "url": "https://www.mass.gov/info-details/massachusetts-early-learning-guidelines-for-infants-and-toddlers",
                "note": "Toddler one-to-one matching and early quantity language reference.",
            },
        ],
        "parentGuide": {
            "whyItMatters": "Toddlers learn quantity best by matching real objects one-to-one (one boot per foot) and touching items as they count one, two, three.",
            "talkAbout": [
                "Hold up one boot at home: 'One boot for this foot... and one boot for the other foot. Two boots!'",
                "During the orchard scene, ask: 'Which basket has MORE apples? Can you point to it?'",
                "Count three real snacks together right after watching, touching each one as you say 'one, two, three.'",
            ],
            "tryTogether": "Point together as Pippa matches her boots and counts apples, then try Table Setting & Apple Match at snack time.",
        },
        "offlineCompanion": {
            "title": "Table Setting & Apple Match",
            "activity": (
                "Line up two shoes by the door and match one shoe to each foot ('One... two!'). Place three apples on the table "
                "and touch each one slowly while counting 'One, two, three.' Then put 3 apples in one bowl and 1 in the other and ask which has MORE and which has LESS."
            ),
            "materials": ["2 pairs of shoes or socks", "3 apples or wooden blocks", "2 small bowls"],
            "prompts": [
                "One boot for this foot, one boot for that foot — how many boots?",
                "Which bowl has MORE apples? Let's touch and count together: one, two, three!",
            ],
            "drawingPrompt": "Trace your toddler's two feet or draw three big red apples together on paper.",
        },
        "scenes": [
            {
                "imagePrompt": (
                    "Pippa, a gentle cream-furred rabbit wearing a cozy sage-green cardigan, sitting on a sunny wooden porch step "
                    "next to two bright yellow rain boots lined up neatly side by side, morning garden light. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Pippa wiggles her feet happily and reaches gently toward the first bright yellow boot as dappled morning sunlight "
                    "sways softly across the wooden porch. Smooth storybook motion, no text, no speech."
                ),
                "narration": "Good morning! Pippa the rabbit is ready for an orchard walk. Look by the door—one yellow boot... and two yellow boots!",
                "pauseAfter": 1.8,
            },
            {
                "imagePrompt": (
                    "Pippa the cream rabbit in her sage cardigan standing proudly in both yellow rain boots on the garden path "
                    "beside Bramble, a friendly warm brown bear in an ochre scarf carrying two empty woven baskets. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Pippa taps her left boot then her right boot playfully while Bramble nods warmly holding the woven baskets, "
                    "leaves fluttering gently in the morning breeze. Smooth storybook motion, no text, no speech."
                ),
                "narration": "One boot for the left foot, one boot for the right foot. Every foot has a match! Two boots ready to walk.",
                "pauseAfter": 1.8,
            },
            {
                "imagePrompt": (
                    "A sunlit meadow apple tree with low leafy branches holding EXACTLY THREE big glossy red apples clearly separated and easy to count (no other apples anywhere in the tree or grass), "
                    "Pippa the cream lop-eared rabbit wearing her sage-green knit cardigan and bright yellow rain boots, and Bramble the brown bear in his ochre scarf looking up with joyful smiles. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off stationary camera with zero panning or zooming. A soft breeze sways the green apple leaves gently while the exact three red apples stay clearly visible and Pippa points up toward them. "
                    "No extra apples appear. Calm storybook motion, no text, no speech."
                ),
                "narration": "Look up in the apple tree! Let's count the red apples together slowly. One... two... three red apples!",
                "pauseAfter": 2.2,
            },
            {
                "imagePrompt": (
                    "Close-up warm picnic blanket in the sunlit orchard with EXACTLY TWO woven baskets side by side (no other baskets anywhere in frame): "
                    "the left basket holds EXACTLY THREE plump red apples, and the right basket holds EXACTLY ONE single red apple. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off stationary camera with zero panning and zero zooming. Only gentle dappled sunlight flickers and soft meadow grass sways softly behind the two woven baskets; "
                    "both baskets and their exact apples stay completely still so children can count clearly. No extra baskets or apples appear, no text, no speech."
                ),
                "narration": "Ooh, look closely at the two baskets. This basket has three apples. That basket has one apple. Which basket has MORE?",
                "pauseAfter": 2.4,
            },
            {
                "imagePrompt": (
                    "On a sunny checkered picnic blanket sit EXACTLY TWO open woven baskets side by side: the left basket clearly shows EXACTLY TWO red apples inside, and the right basket clearly shows EXACTLY TWO red apples inside (four red apples total in the entire picture, zero apples held in paws, zero loose apples on the blanket). "
                    "Behind the baskets, Pippa the cream lop-eared rabbit wearing her sage-green knit cardigan and bright yellow rain boots claps happily beside Bramble the warm brown bear wearing his ochre scarf smiling warmly. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off stationary camera with zero panning or zooming. Pippa claps her paws gently and Bramble nods warmly beside the two baskets while the two red apples in the left basket and two red apples in the right basket stay completely clear and unchanged. "
                    "No extra apples appear. Smooth gentle motion, no text, no speech."
                ),
                "narration": "This one had more, and that one had less! Now Bramble shared one apple—look, two for Pippa, and two for Bramble. The same!",
                "pauseAfter": 1.8,
            },
            {
                "imagePrompt": (
                    "Pippa the cream lop-eared rabbit wearing her sage-green knit cardigan and bright yellow rain boots and Bramble the warm brown bear wearing his ochre scarf walking happily together along the sunlit meadow path carrying their two woven baskets "
                    "toward a cozy cottage in warm afternoon light, peaceful ending. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Pippa in her sage cardigan and yellow boots and Bramble in his ochre scarf stroll gently forward down the flower-lined path as warm golden light softens across the meadow. "
                    "Peaceful storybook motion, no text, no speech."
                ),
                "narration": "Two boots, three apples, and two matching baskets. Great counting! Can you count three things in your room?",
                "pauseAfter": 1.5,
            },
        ],
    },
    {
        "id": "learn-math-03-round-tall-beside",
        "title": "Round, Tall & Beside — Shapes, Sorting & Spatial Words",
        "seriesTitle": "Storybox Learn: First Math",
        "ageBand": "2-3",
        "topic": "math",
        "contentType": "story-film",
        "hook": "Explore round pebbles, wooden cubes, taller vs. shorter towers, and spatial words as Pippa & Bramble build a cozy garden nook.",
        "synopsis": (
            "In a sunlit garden clearing, Pippa the rabbit and Bramble the bear sort smooth round river pebbles "
            "and wooden cube blocks (each with six flat square faces). Children ages 2–3 explore shape sorting, "
            "accurate block counting and height comparison (taller 4-block tower vs. shorter 2-block tower), "
            "and everyday spatial words—inside, beside, and above."
        ),
        "learningGoal": (
            "Recognize and sort round objects versus 3D wooden cubes (with six flat square faces), compare tower height "
            "(taller vs. shorter with accurate counting), and use spatial relationship words (inside, beside, above)."
        ),
        "qualityRubric": (
            "Age 2–3 clear visual sorting and spatial vocabulary; interactive look-and-find pauses; "
            "consistent watercolor characters; zero frantic pacing; offline household game."
        ),
        "voice": "Charon",
        "voiceInstructions": (
            "Speak in warm, engaging, crystal-clear American English like a patient Montessori guide and storyteller. "
            "Clear emphasis on shape and spatial words (round, square, inside, beside, taller), zero language switching."
        ),
        "musicRootHz": 329.63,  # E4 gentle garden waltz
        "standardsAlignments": [
            {
                "frameworkId": "head-start-elof",
                "frameworkName": "Head Start Early Learning Outcomes Framework: Ages Birth to Five",
                "code": "P-MATH 9–10",
                "description": "Identifies shapes, sorts objects by attributes, and understands positional words such as inside, beside, and above.",
                "sourceUrl": "https://headstart.gov/interactive-head-start-early-learning-outcomes-framework-ages-birth-five",
            },
            {
                "frameworkId": "lehrplan-21",
                "frameworkName": "Lehrplan 21 Mathematics",
                "code": "MA.2.A.1 (Form und Raum)",
                "description": "Explores everyday objects by form, size, and spatial position through hands-on play.",
                "sourceUrl": "https://www.lehrplan21.ch/fachbereiche",
            },
        ],
        "characterAnchor": (
            "Character continuity lock (NO human children, NO hedgehogs, NO other animals): "
            "Pippa is ALWAYS a small cream lop-eared rabbit wearing a sage-green knit button cardigan; "
            "Bramble is ALWAYS a gentle warm cinnamon-brown bear with round ears and soft dark eyes (wearing no clothes and no scarf)."
        ),
        "sourceNotes": [
            {
                "title": "Lehrplan 21 — Mathematik (Form und Raum)",
                "organization": "Deutschschweizer Erziehungsdirektoren-Konferenz (D-EDK)",
                "url": "https://www.lehrplan21.ch/fachbereiche",
                "note": "Early shape sorting, height comparison, and spatial vocabulary reference.",
            },
        ],
        "parentGuide": {
            "whyItMatters": "Sorting shapes by feel, comparing taller vs. shorter towers, and acting out spatial words (inside, beside, above) build early geometry and spatial reasoning.",
            "talkAbout": [
                "Ask your child to trace a circle in the air with their finger when they see the round river pebbles.",
                "Point to the two block towers and ask: 'Which tower is TALLER? Which one is SHORTER?'",
                "Practice 'inside' and 'beside' with a favorite stuffed animal and a laundry basket.",
            ],
            "tryTogether": "Pause whenever Pippa asks 'Where should it go?' so your child can point, then play the Household Shape & Spatial Hunt.",
        },
        "offlineCompanion": {
            "title": "Household Shape & Spatial Hunt",
            "activity": (
                "Place a laundry basket in the middle of the rug with 3 round items and 6 cube or box-shaped items nearby. "
                "Invite your child to put all ROUND things INSIDE the basket and CUBE or BOX things BESIDE it, count a 4-block taller tower and 2-block shorter tower, "
                "and finish with spatial Simon Says (above your head, beside the pillow)."
            ),
            "materials": ["1 laundry basket or box", "3 round items (cups, lids, balls)", "6 cube or box items (wooden blocks, small boxes)"],
            "prompts": [
                "Does this belong with the round things or the cube/box things? Can you feel the six flat faces on a wooden cube?",
                "Can you put your plush toy BESIDE the basket? Now INSIDE the basket!",
            ],
            "drawingPrompt": "Draw one 4-block tall tower beside one 2-block short tower, and draw a round sun above both.",
        },
        "scenes": [
            {
                "imagePrompt": (
                    "A sunlit garden meadow clearing where Pippa the cream rabbit in her sage cardigan and Bramble the brown bear "
                    "sit around a woven mat covered with smooth round river pebbles and wooden cube blocks, warm morning light. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Pippa picks up a smooth round pebble and rolls it gently on the mat while Bramble holds up a wooden cube block, "
                    "dappled sunlight swaying through garden leaves. Smooth storybook motion, no text, no speech."
                ),
                "narration": "Welcome to the garden clearing! Pippa and Bramble are building a cozy nook. Look at all the shapes—round pebbles and wooden cube blocks!",
                "pauseAfter": 1.8,
            },
            {
                "imagePrompt": (
                    "Close-up of the woven garden mat neatly sorted into two clear groups: "
                    "a wooden bowl filled with smooth round river pebbles on the left, and a neat row of natural wooden cube blocks on the right. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Gentle slow pan from the bowl of smooth round pebbles to the neat line of wooden cube blocks as morning light glows softly. "
                    "Calm storybook motion, no text, no speech."
                ),
                "narration": "Let's sort them by shape! Smooth round pebbles go together... and wooden cube blocks—each with six flat square faces—go together.",
                "pauseAfter": 2.0,
            },
            {
                "imagePrompt": (
                    "In a sunlit oak grove, Pippa the small cream lop-eared rabbit in her sage-green knit cardigan carefully places a warm glowing brass lantern INSIDE an open woven picnic basket, "
                    "while Bramble the large warm cinnamon-brown bear (not a hedgehog, no clothes) sets a soft patchwork cushion BESIDE the trunk of an old oak tree. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off calm camera. Pippa the cream rabbit in her sage cardigan lowers the warm lantern softly inside the picnic basket while Bramble the large brown bear pats the patchwork cushion beside the oak tree trunk. "
                    "Smooth peaceful motion, no text, no speech."
                ),
                "narration": "Where does the lantern go? INSIDE the basket! And where does the soft cushion go? Right BESIDE the big oak tree.",
                "pauseAfter": 2.0,
            },
            {
                "imagePrompt": (
                    "Clean eye-level view of a woven garden mat on sunlit grass with ONLY TWO simple vertical stacks of plain identical natural wooden cube blocks (NO decorative triangle roofs, NO curved dome roofs, NO flat base boards, NO extra loose blocks, NO characters): "
                    "the left vertical stack has EXACTLY FOUR identical plain wooden cubes stacked cleanly one on top of another (1, 2, 3, 4 with crisp horizontal gaps between blocks), "
                    "and the right vertical stack has EXACTLY TWO identical plain wooden cubes stacked cleanly one on top of another (1, 2 with a crisp horizontal gap between blocks). " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off completely stationary camera with zero panning, zero zooming, zero characters entering the frame, and zero blocks moving or appearing. "
                    "The left tower stays at exactly four plain wooden cubes and the right tower stays at exactly two plain wooden cubes while gentle dappled sunlight shimmers softly and garden leaves sway in the background. No text, no speech."
                ),
                "narration": "Look at our two towers of wooden cubes! One tower has four blocks stacked up high—one, two, three, four! And the other tower has two blocks—one, two! Can you point to the tower that is TALLER?",
                "pauseAfter": 2.4,
            },
            {
                "imagePrompt": (
                    "Under the big oak tree, Pippa the small cream lop-eared rabbit in her sage-green knit cardigan and Bramble the large warm cinnamon-brown bear (no human children, no hedgehogs) sit side by side on the patchwork cushion looking upward with joyful smiles "
                    "at one bright yellow butterfly fluttering calmly ABOVE the leafy oak tree branch, with their woven picnic basket and wooden cube blocks resting neatly on the mat below. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off gentle camera. The single bright yellow butterfly glides calmly above the leafy oak branch while Pippa the cream rabbit in her sage cardigan and Bramble the brown bear look up and wave gently. "
                    "Smooth gentle motion, no text, no speech."
                ),
                "narration": "Yes, the four-block tower is taller! And look way up—a yellow butterfly fluttering ABOVE the oak tree!",
                "pauseAfter": 1.8,
            },
            {
                "imagePrompt": (
                    "Pippa the small cream lop-eared rabbit wearing her sage-green knit cardigan and Bramble the large warm cinnamon-brown bear (no scarf, no clothes) sitting happily together on the patchwork cushion beside the old oak tree, "
                    "with smooth round river pebbles, natural wooden cube blocks, and the warm glowing lantern nestled inside their cozy garden nook at golden hour. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Slow peaceful pull-back showing Pippa the cream rabbit in her sage cardigan and Bramble the brown bear smiling together in their cozy garden nook glowing softly in warm afternoon sunlight. "
                    "Calm storybook motion, no text, no speech."
                ),
                "narration": "Round pebbles and cube blocks, taller and shorter, inside, beside, and above! Now let's hunt for shapes right in your home.",
                "pauseAfter": 1.5,
            },
        ],
    },
    {
        "id": "learn-math-04-five-acorn-cups",
        "episodeCode": "LM04",
        "title": "Five Acorn Cups — Counting to Five & Number Bonds",
        "seriesTitle": "Storybox Learn · Math Foundations",
        "ageBand": "4-5",
        "contentType": "story-film",
        "topic": "math",
        "hook": "Count cleanly to five and discover how two and three—and four and one—both make five with Pippa & Bramble.",
        "synopsis": (
            "On a golden autumn meadow mat, Pippa the rabbit and Bramble the bear count five glossy oak acorns "
            "and split them between two wooden bowls to discover number bonds of five (2 + 3 = 5 and 4 + 1 = 5). "
            "Designed for ages 4–5 to build fluent counting, subitizing, and early addition thinking."
        ),
        "learningGoal": (
            "Count accurately to five and decompose five into different equal-sum pairs (2 and 3; 4 and 1) using concrete objects."
        ),
        "qualityRubric": (
            "Frame-audited start/mid/end of every scene: exact 5 acorns in Scene 2 and Scene 5, exact 2 vs. 3 bowls in Scene 3, "
            "exact 4 vs. 1 bowls in Scene 4 under locked-off stationary cameras, consistent Pippa & Bramble character art, "
            "and silent Veo 3.1 + clean English TTS narration."
        ),
        "standardsAlignments": [
            {
                "frameworkId": "head-start-elof",
                "frameworkName": "Head Start Early Learning Outcomes Framework: Ages Birth to Five",
                "code": "P-MATH 1–4",
                "description": "Counts up to five objects accurately and begins combining and separating small sets.",
                "sourceUrl": "https://headstart.gov/interactive-head-start-early-learning-outcomes-framework-ages-birth-five",
            },
            {
                "frameworkId": "ma-math-2017",
                "frameworkName": "Massachusetts 2017 Mathematics Curriculum Framework",
                "code": "K.OA.A.3",
                "description": "Decompose numbers less than or equal to 10 into pairs in more than one way using objects or drawings.",
                "sourceUrl": "https://www.doe.mass.edu/frameworks/math/2017-06.pdf",
            },
            {
                "frameworkId": "lehrplan-21",
                "frameworkName": "Lehrplan 21 Mathematics",
                "code": "MA.1.A.1 (Zahl und Variable)",
                "description": "Counts, structures, and splits small quantities flexibly through concrete play.",
                "sourceUrl": "https://www.lehrplan21.ch/fachbereiche",
            },
        ],
        "parentGuide": {
            "whyItMatters": "Seeing that the same five acorns can split into 2+3 or 4+1 builds true number sense—the foundation for mental addition and subtraction without rote memorization.",
            "talkAbout": [
                "Pause on the two-bowl scenes and ask: 'How many are in this bowl? How many in that bowl? How many altogether?'",
                "Point out that moving acorns from one bowl to the other changes each group, yet the total stays five.",
                "Encourage your child to touch and count slowly on screen: one, two, three, four, five.",
            ],
            "tryTogether": "After watching, try the 5-Button Bowl Split at the kitchen table and let your child invent their own ways to split five.",
        },
        "offlineCompanion": {
            "title": "5-Button Bowl Split",
            "activity": (
                "Place 2 small bowls and 5 identical small objects (buttons, dry beans, or coins) on a sheet of paper. "
                "Invite your child to split all 5 items between the two bowls in as many ways as they can find (2 and 3, 4 and 1, 5 and 0), "
                "saying the total aloud each time and drawing each split on paper."
            ),
            "materials": ["2 small bowls or cups", "5 identical buttons, coins, or beans", "1 sheet of paper and crayons"],
            "prompts": [
                "If 2 buttons are in this bowl, how many must be hiding in the other bowl to make 5?",
                "Can you move just one button over and tell me the new way to make 5?",
            ],
            "drawingPrompt": "Draw two bowls side by side with 2 acorns in one bowl and 3 acorns in the other, then count all 5 together.",
        },
        "sourceNotes": [
            {
                "title": "Common Core Mathematics — Kindergarten Operations & Algebraic Thinking (K.OA.A.3)",
                "organization": "Common Core State Standards Initiative",
                "url": "https://www.thecorestandards.org/Math/Content/K/OA/",
                "note": "Number decomposition of 5 into concrete pairs.",
            },
        ],
        "characterAnchor": (
            "Character continuity lock (NO human children, NO squirrels, NO hedgehogs, NO other animals): "
            "Pippa is ALWAYS a small cream lop-eared rabbit wearing a sage-green knit button cardigan; "
            "Bramble is ALWAYS a gentle warm cinnamon-brown bear with round ears and soft dark eyes (wearing no clothes and no scarf)."
        ),
        "voice": "Charon",
        "voiceInstructions": (
            "Speak in warm, encouraging, crystal-clear American English like a patient Montessori guide and storyteller. "
            "Slow down slightly during counting (one... two... three... four... five) so a young child can count along out loud. Never switch languages."
        ),
        "musicRootHz": 261.63,  # C4 warm autumn folk
        "scenes": [
            {
                "imagePrompt": (
                    "A warm sunlit autumn oak meadow where Pippa the small cream lop-eared rabbit in her sage-green knit cardigan and Bramble the gentle warm cinnamon-brown bear (no clothes, no scarf) "
                    "sit happily beside a flat cream linen picnic mat spread on golden grass under an oak tree, with one small empty woven basket resting beside Bramble. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Warm storybook opening: golden oak leaves drift gently down in the background breeze while Pippa and Bramble smile at each other beside the cream linen picnic mat. "
                    "Calm gentle motion, no text, no speech."
                ),
                "narration": "Welcome to the autumn oak meadow! Pippa and Bramble gathered glossy brown acorns to count and share.",
                "pauseAfter": 1.6,
            },
            {
                "imagePrompt": (
                    "Clean top-down view of a plain cream linen picnic mat on sunlit meadow grass holding EXACTLY FIVE large glossy brown oak acorns with textured caps spaced cleanly in one neat horizontal row across the center (1, 2, 3, 4, 5 with wide clear gaps between every acorn; ZERO other acorns, ZERO bowls, ZERO leaves on the mat, ZERO characters). " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off completely stationary camera with zero panning, zero zooming, and zero objects moving or appearing. "
                    "The exact five glossy brown acorns stay completely still in one neat horizontal row on the cream linen mat while soft warm dappled sunlight flickers gently. No text, no speech."
                ),
                "narration": "Let's count every acorn slowly together! One... two... three... four... five acorns!",
                "pauseAfter": 2.2,
            },
            {
                "imagePrompt": (
                    "Clean eye-level close-up of a plain cream linen picnic mat with EXACTLY TWO small open round wooden bowls sitting side by side (no other bowls, no loose acorns on the mat, no characters): "
                    "the left wooden bowl clearly shows EXACTLY TWO large glossy brown acorns inside, and the right wooden bowl clearly shows EXACTLY THREE large glossy brown acorns inside (five acorns total in the entire picture, every acorn distinct and easy to count). " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off completely stationary camera with zero panning, zero zooming, and zero acorns moving or appearing. "
                    "The left wooden bowl stays at exactly two brown acorns and the right wooden bowl stays at exactly three brown acorns while soft golden sunlight shimmers gently on the cream mat. No text, no speech."
                ),
                "narration": "Now let's split our five acorns into two wooden bowls! Two acorns on the left... and three acorns on the right. Two and three make five!",
                "pauseAfter": 2.2,
            },
            {
                "imagePrompt": (
                    "Clean eye-level close-up of a plain cream linen picnic mat with EXACTLY TWO small open round wooden bowls sitting side by side (no other bowls, no loose acorns on the mat, no characters): "
                    "the left wooden bowl clearly shows EXACTLY FOUR large glossy brown acorns inside (clearly separated and countable), and the right wooden bowl clearly shows EXACTLY ONE single large glossy brown acorn inside (five acorns total in the entire picture). " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off completely stationary camera with zero panning, zero zooming, and zero acorns moving or appearing. "
                    "The left wooden bowl stays at exactly four brown acorns and the right wooden bowl stays at exactly one brown acorn while gentle golden sunlight glows softly on the cream mat. No text, no speech."
                ),
                "narration": "What if we move two acorns over? Now there are four acorns on the left... and one acorn on the right. Four and one STILL make five!",
                "pauseAfter": 2.2,
            },
            {
                "imagePrompt": (
                    "On the sunlit cream linen picnic mat sits ONE neat horizontal row of EXACTLY FIVE large glossy brown acorns (1, 2, 3, 4, 5 clearly separated; zero extra acorns, zero bowls). "
                    "Behind the mat, Pippa the small cream lop-eared rabbit in her sage-green knit cardigan claps happily beside Bramble the warm cinnamon-brown bear (no clothes, no scarf) smiling warmly under the golden oak tree. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off completely stationary camera with zero panning or zooming. Pippa claps her paws gently and Bramble nods with a warm smile behind the mat while the exact five brown acorns stay completely clear and unchanged. "
                    "No extra acorns appear. Calm storybook motion, no text, no speech."
                ),
                "narration": "Two and three make five! Four and one make five! The exact same five acorns, split two different ways.",
                "pauseAfter": 1.8,
            },
            {
                "imagePrompt": (
                    "Warm golden-hour storybook scene of Pippa the small cream lop-eared rabbit in her sage-green knit cardigan and Bramble the warm cinnamon-brown bear (no clothes, no scarf) "
                    "walking happily together along the sunlit oak meadow path carrying a small closed woven picnic basket, golden autumn leaves glowing softly around them. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Gentle peaceful camera drift as Pippa and Bramble walk calmly down the golden autumn path beneath swaying oak leaves in soft afternoon light. "
                    "Warm storybook motion, no text, no speech."
                ),
                "narration": "Now grab two small bowls and five buttons at home—how many ways can you split five?",
                "pauseAfter": 1.5,
            },
        ],
    },
    {
        "id": "learn-math-05-longer-shorter-pebbles",
        "episodeCode": "LM05",
        "title": "Longer, Shorter & Pebble Steps — Measuring Without a Ruler",
        "seriesTitle": "Storybox Learn · Math Foundations",
        "ageBand": "4-5",
        "contentType": "story-film",
        "topic": "math",
        "hook": "Compare longer and shorter sticks and measure them end-to-end with smooth river pebbles—no ruler needed!",
        "synopsis": (
            "Beside a sunlit garden brook, Pippa the rabbit and Bramble the bear line up two smooth wooden sticks "
            "at the same starting edge to compare longer vs. shorter, then measure each stick end-to-end using equal-sized "
            "river pebbles (3 pebbles long vs. 5 pebbles long) with zero gaps."
        ),
        "learningGoal": (
            "Compare object lengths by aligning endpoints and measure length accurately using identical non-standard units laid end-to-end with no gaps or overlaps."
        ),
        "qualityRubric": (
            "Frame-audited start/mid/end of every scene: exact 2 aligned sticks in Scene 2, exact 3 end-to-end pebbles in Scene 3, "
            "exact 5 end-to-end pebbles in Scene 4, exact 3 vs. 5 comparison in Scene 5 under locked-off stationary cameras, "
            "and consistent Pippa & Bramble character art."
        ),
        "standardsAlignments": [
            {
                "frameworkId": "head-start-elof",
                "frameworkName": "Head Start Early Learning Outcomes Framework: Ages Birth to Five",
                "code": "P-MATH 8",
                "description": "Measures objects by their various attributes using standard and non-standard measurement and compares lengths.",
                "sourceUrl": "https://headstart.gov/interactive-head-start-early-learning-outcomes-framework-ages-birth-five",
            },
            {
                "frameworkId": "ma-math-2017",
                "frameworkName": "Massachusetts 2017 Mathematics Curriculum Framework",
                "code": "K.MD.A.2 & 1.MD.A.2",
                "description": "Directly compare two objects with a measurable attribute in common and express length as a whole number of equal length units laid end-to-end.",
                "sourceUrl": "https://www.doe.mass.edu/frameworks/math/2017-06.pdf",
            },
            {
                "frameworkId": "lehrplan-21",
                "frameworkName": "Lehrplan 21 Mathematics",
                "code": "MA.3.A.1 (Grössen, Funktionen, Daten und Zufall)",
                "description": "Compares and measures everyday lengths using hands-on reference units.",
                "sourceUrl": "https://www.lehrplan21.ch/fachbereiche",
            },
        ],
        "parentGuide": {
            "whyItMatters": "Before children read inches or centimeters on a ruler, lining objects up at the same starting edge and iterating equal units end-to-end teaches what measurement actually means.",
            "talkAbout": [
                "Ask: 'Why did Pippa and Bramble line both sticks up on the left edge before comparing them?'",
                "Emphasize the two golden measuring rules: use same-sized units, and place them touching end-to-end with no gaps.",
                "Ask: 'If the longer stick is 5 pebbles and the shorter stick is 3 pebbles, how many pebbles longer is it?'",
            ],
            "tryTogether": "Measure a wooden spoon and a child's shoe on the rug using identical blocks or paperclips, then write down each number.",
        },
        "offlineCompanion": {
            "title": "Block & Paperclip Measuring Hunt",
            "activity": (
                "Choose 6 identical blocks or large paperclips as your measuring units. Line up a kitchen spoon and a child's shoe on a sheet of paper, "
                "predict which is longer, then lay the identical units end-to-end with zero gaps to count about how many whole units long each item is "
                "(saying 'a little more than' or rounding to the nearest whole unit if an edge lands in between)."
            ),
            "materials": ["6 identical blocks or large paperclips", "1 wooden spoon", "1 child's shoe", "1 sheet of paper and pencil"],
            "prompts": [
                "Which one do you predict is longer—the spoon or your shoe? Let's line up their starting edges to check!",
                "Are our blocks touching end-to-end with no gaps? Let's count them slowly!",
            ],
            "drawingPrompt": "Draw a shorter stick above 3 round pebbles and a longer stick above 5 round pebbles, both lined up on the left.",
        },
        "sourceNotes": [
            {
                "title": "Common Core Mathematics — Measurement & Data (1.MD.A.2)",
                "organization": "Common Core State Standards Initiative",
                "url": "https://www.thecorestandards.org/Math/Content/1/MD/",
                "note": "Non-standard end-to-end length measurement with identical units.",
            },
        ],
        "characterAnchor": (
            "Character continuity lock (NO human children, NO frogs, NO hedgehogs, NO other animals): "
            "Pippa is ALWAYS a small cream lop-eared rabbit wearing a sage-green knit button cardigan; "
            "Bramble is ALWAYS a gentle warm cinnamon-brown bear with round ears and soft dark eyes (wearing no clothes and no scarf)."
        ),
        "voice": "Charon",
        "voiceInstructions": (
            "Speak in warm, curious, crystal-clear American English like a patient Montessori guide and storyteller. "
            "Emphasize comparison words clearly (longer, shorter, edge to edge) and count pebbles at an unhurried pace. Never switch languages."
        ),
        "musicRootHz": 293.66,  # D4 cheerful brook folk
        "scenes": [
            {
                "imagePrompt": (
                    "A sunlit mossy garden brook where Pippa the small cream lop-eared rabbit in her sage-green knit cardigan and Bramble the gentle warm cinnamon-brown bear (no clothes, no scarf) "
                    "sit beside a flat cream woven mat on green grass, with smooth gray river pebbles along the sparkling shallow water edge in soft morning light. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Gentle sunlit brook water ripples calmly and grass blades sway softly while Pippa and Bramble smile beside their woven mat on the mossy bank. "
                    "Calm storybook motion, no text, no speech."
                ),
                "narration": "Down by the sunny garden brook, Pippa and Bramble found two smooth wooden sticks to compare and measure!",
                "pauseAfter": 1.6,
            },
            {
                "imagePrompt": (
                    "Clean top-down view of a plain cream woven mat with ONLY TWO straight smooth brown wooden sticks lying horizontally, BOTH lined up flush along the exact same vertical starting line on the left (ZERO pebbles, ZERO other sticks, ZERO characters): "
                    "the top wooden stick is clearly LONGER, and the bottom wooden stick is clearly SHORTER (about three-fifths the length of the top stick). " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off completely stationary camera with zero panning, zero zooming, and zero objects moving, sliding, or shifting. "
                    "Both wooden sticks stay glued completely motionless in the exact center of the cream mat while soft warm sunlight glows gently. No text, no speech."
                ),
                "narration": "First, line both sticks up at the exact same starting edge! Can you point to the stick that is LONGER... and the one that is SHORTER?",
                "pauseAfter": 2.2,
            },
            {
                "imagePrompt": (
                    "Clean top-down view of a plain cream woven mat showing ONE straight smooth brown wooden stick lying horizontally across the center, "
                    "with EXACTLY THREE identical smooth round gray river pebbles lined up snugly end-to-end directly underneath the stick matching its exact length from left end to right end (1, 2, 3 round pebbles touching edge to edge with no gaps; ZERO extra pebbles, ZERO other sticks, ZERO characters). " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off completely stationary camera with zero panning, zero zooming, and zero pebbles moving or appearing. "
                    "The single shorter wooden stick and the exact three smooth gray river pebbles lined up underneath it stay completely still while soft morning light shimmers gently. No text, no speech."
                ),
                "narration": "Let's measure the shorter stick with same-sized river pebbles, touching edge to edge with no gaps! One... two... three pebbles long!",
                "pauseAfter": 2.2,
            },
            {
                "imagePrompt": (
                    "Clean top-down view of a plain cream woven mat showing ONE longer straight smooth brown wooden stick lying horizontally across the center, "
                    "with EXACTLY FIVE identical smooth round gray river pebbles lined up snugly end-to-end directly underneath the stick matching its exact length from left end to right end (1, 2, 3, 4, 5 round pebbles touching edge to edge with no gaps; ZERO extra pebbles, ZERO other sticks, ZERO characters). " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off completely stationary camera with zero panning, zero zooming, and zero pebbles moving or appearing. "
                    "The single longer wooden stick and the exact five smooth gray river pebbles lined up underneath it stay completely still while soft morning light shimmers gently. No text, no speech."
                ),
                "narration": "Now let's measure the longer stick the exact same way! One... two... three... four... five pebbles long!",
                "pauseAfter": 2.2,
            },
            {
                "imagePrompt": (
                    "Clean top-down view of a plain cream woven mat showing BOTH horizontal wooden sticks lined up flush on the left edge, one above the other (ZERO extra pebbles, ZERO characters): "
                    "the top shorter stick has EXACTLY THREE identical smooth round gray pebbles touching end-to-end directly under it (1, 2, 3), with the stick's right tip ending FLUSH with the right edge of the 3rd pebble (zero overhang); "
                    "and the bottom longer stick has EXACTLY FIVE identical smooth round gray pebbles touching end-to-end directly under it (1, 2, 3, 4, 5), with the stick's right tip ending FLUSH with the right edge of the 5th pebble (zero overhang). " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off completely stationary camera with zero panning, zero zooming, and zero objects moving or appearing. "
                    "Both sticks and their exact rows of three pebbles and five pebbles stay completely clear and unchanged in soft morning light. No text, no speech."
                ),
                "narration": "Three pebbles for the shorter stick, and five pebbles for the longer stick! Five is two pebbles longer than three.",
                "pauseAfter": 2.0,
            },
            {
                "imagePrompt": (
                    "Warm sunlit meadow scene where Pippa the small cream lop-eared rabbit in her sage-green knit cardigan and Bramble the warm cinnamon-brown bear (no clothes, no scarf) "
                    "smile happily together beside the sparkling garden brook after laying their smooth wooden sticks neatly on the mossy bank, golden afternoon light filtering through leaves. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Full-bleed watercolor scene with zero book borders, zero picture frames, and zero camera zoom-outs. "
                    "Brook water sparkles gently and grass sways softly while Pippa and Bramble smile and wave warmly beside the mossy bank. No text, no speech."
                ),
                "narration": "You don't need a ruler to measure! Grab a few matching blocks or paperclips at home and measure a spoon and your shoe.",
                "pauseAfter": 1.5,
            },
        ],
    },
    {
        "id": "learn-math-06-two-fair-halves",
        "episodeCode": "LM06",
        "title": "Two Fair Halves — Equal Shares & First Fractions",
        "seriesTitle": "Storybox Learn · Math Foundations",
        "ageBand": "6-7",
        "contentType": "story-film",
        "topic": "math",
        "hook": "Discover what makes two shares truly equal halves—and why two equal halves always make one whole—at Pippa & Bramble's picnic.",
        "synopsis": (
            "At a sunny meadow picnic table, Pippa the rabbit and Bramble the bear share a round golden berry tart "
            "and a rectangular baked oat bar. Children ages 6–7 compare unequal pieces against two equal halves "
            "on both circles and rectangles, building concrete fraction intuition (two equal halves make one whole)."
        ),
        "learningGoal": (
            "Distinguish equal halves from unequal shares on circles and rectangles and understand that two equal halves compose one whole."
        ),
        "qualityRubric": (
            "Frame-audited start/mid/end of every scene: 1 uncut whole round tart in Scene 2, clearly unequal large-vs-small split in Scene 3, "
            "2 exact equal half-circles in Scene 4, 2 exact equal half-rectangles in Scene 5 under locked-off stationary cameras, "
            "and consistent Pippa & Bramble character art."
        ),
        "standardsAlignments": [
            {
                "frameworkId": "nctm",
                "frameworkName": "NCTM Principles and Standards for School Mathematics",
                "code": "Pre-K–2 Number & Geometry",
                "description": "Understand and represent commonly used fractions such as 1/2 by partitioning circles and rectangles into two equal shares.",
                "sourceUrl": "https://www.nctm.org/Standards-and-Positions/Principles-and-Standards/Principles,-Standards,-and-Expectations/",
            },
            {
                "frameworkId": "ma-math-2017",
                "frameworkName": "Massachusetts 2017 Mathematics Curriculum Framework",
                "code": "1.G.A.3",
                "description": "Partition circles and rectangles into two equal shares and understand that decomposing into equal shares creates fair parts of a whole.",
                "sourceUrl": "https://www.doe.mass.edu/frameworks/math/2017-06.pdf",
            },
            {
                "frameworkId": "lehrplan-21",
                "frameworkName": "Lehrplan 21 Mathematics",
                "code": "MA.2.A.2 (Form und Raum)",
                "description": "Partitions everyday geometric shapes symmetrically into equal parts.",
                "sourceUrl": "https://www.lehrplan21.ch/fachbereiche",
            },
        ],
        "parentGuide": {
            "whyItMatters": "Children often call any two pieces 'halves' even when one piece is much bigger. Contrasting an unfair lopsided cut with two exact equal shares builds rock-solid fraction intuition before symbols like 1/2.",
            "talkAbout": [
                "Pause on the unequal tart cut and ask: 'There are two pieces here—are they halves? Why or why not?'",
                "Point out that both a round circle and a straight rectangle can be split into two equal halves.",
                "Ask: 'If we push both equal halves back together, what do we get?' (One whole!)",
            ],
            "tryTogether": "Fold a square sheet of paper in half edge-to-edge—then try folding it diagonally too to see that halves can look different and still be equal!",
        },
        "offlineCompanion": {
            "title": "Paper-Fold Fair Halves Lab",
            "activity": (
                "Trace 1 round circle using a cup on paper and grab 2 square or rectangular sheets of paper. "
                "Fold each shape so the edges match cleanly to make 2 equal halves, then color one half and compare it against an intentionally lopsided fold."
            ),
            "materials": ["2 rectangular or square sheets of paper", "1 cup to trace a circle", "1 pencil and crayons"],
            "prompts": [
                "When you fold the paper so both edges meet, do both sides match completely? Then each side is one half!",
                "If we put one half and one half back together, what do they make?",
            ],
            "drawingPrompt": "Draw one round berry tart split into two equal halves and one rectangular oat bar split into two equal halves.",
        },
        "sourceNotes": [
            {
                "title": "Common Core Mathematics — Grade 1 Geometry (1.G.A.3)",
                "organization": "Common Core State Standards Initiative",
                "url": "https://www.thecorestandards.org/Math/Content/1/G/",
                "note": "Equal-share partitioning of circles and rectangles into halves.",
            },
        ],
        "characterAnchor": (
            "Character continuity lock (NO human children, NO birds, NO hedgehogs, NO other animals): "
            "Pippa is ALWAYS a small cream lop-eared rabbit wearing a sage-green knit button cardigan; "
            "Bramble is ALWAYS a gentle warm cinnamon-brown bear with round ears and soft dark eyes (wearing no clothes and no scarf)."
        ),
        "voice": "Charon",
        "voiceInstructions": (
            "Speak in warm, clear, thoughtful American English like a gentle early-elementary math storyteller. "
            "Highlight fair-share words (one whole, not equal, two equal halves) with calm curiosity and space to think. Never switch languages."
        ),
        "musicRootHz": 329.63,  # E4 sunny meadow waltz
        "scenes": [
            {
                "imagePrompt": (
                    "A sunny wooden picnic table in a flowering green meadow where Pippa the small cream lop-eared rabbit in her sage-green knit cardigan and Bramble the gentle warm cinnamon-brown bear (no clothes, no scarf) "
                    "sit happily across from each other with one warm golden round berry tart resting on a cream ceramic plate in the middle of the table. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Warm sunlit meadow breeze sways wildflowers softly in the background while Pippa and Bramble smile eagerly at the golden berry tart on their wooden picnic table. "
                    "Calm storybook motion, no text, no speech."
                ),
                "narration": "It's picnic time in the meadow! Pippa and Bramble baked a warm berry tart to share fairly.",
                "pauseAfter": 1.6,
            },
            {
                "imagePrompt": (
                    "Clean top-down view of a warm natural wooden picnic table holding ONE single plain cream ceramic plate in the center with ONE WHOLE uncut round golden-crust tart filled with deep red raspberries and dark blueberries (completely intact circle, zero slice lines, zero knives, zero other plates or food, zero characters). " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off completely stationary camera with zero panning, zero zooming, and zero objects moving or changing. "
                    "The single whole uncut round golden berry tart stays completely intact on the cream plate while soft warm sunlight glows gently across the wooden table. No text, no speech."
                ),
                "narration": "Here is ONE WHOLE round berry tart! Both friends want a fair share—each friend should get the exact same amount.",
                "pauseAfter": 2.0,
            },
            {
                "imagePrompt": (
                    "Clean top-down view of a warm natural wooden picnic table holding ONE single plain cream ceramic plate in the center with a round golden berry tart cut UNEQUALLY into TWO lopsided pieces separated by a clear narrow gap (zero knives, zero other plates, zero characters): "
                    "the left piece is HUGE (about three-quarters of the tart) and the right piece is a TINY narrow sliver (about one-quarter of the tart). " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off completely stationary camera with zero panning, zero zooming, and zero pieces moving or changing. "
                    "The clearly unequal huge left piece and tiny right sliver stay completely still on the cream plate while warm sunlight glows softly. No text, no speech."
                ),
                "narration": "Wait—is this cut fair? One piece is huge and the other is tiny! Because the two pieces are NOT equal, they are NOT halves.",
                "pauseAfter": 2.2,
            },
            {
                "imagePrompt": (
                    "Clean top-down view of a warm natural wooden picnic table holding ONE single plain cream ceramic plate in the center with a round golden-crust tart filled with deep red raspberries and dark blueberries sliced STRAIGHT DOWN THE EXACT VERTICAL CENTER into EXACTLY TWO EQUAL HALF-CIRCLES separated by a crisp narrow vertical gap (identical left half and identical right half, zero knives, zero other plates, zero characters). " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off completely stationary camera with zero panning, zero zooming, and zero pieces moving or changing. "
                    "The two exact equal half-circles of the berry tart stay completely still and symmetric on the cream plate in warm dappled sunlight. No text, no speech."
                ),
                "narration": "Now look—sliced straight down the middle into TWO EQUAL pieces! Each fair piece is called ONE HALF, and two halves make one whole!",
                "pauseAfter": 2.2,
            },
            {
                "imagePrompt": (
                    "Clean top-down view of a warm natural wooden picnic table holding ONE simple rectangular wooden cutting board with ONE rectangular golden baked oat bar sliced STRAIGHT DOWN THE EXACT VERTICAL CENTER into EXACTLY TWO EQUAL SMALLER RECTANGLES separated by a crisp narrow vertical gap (identical left half and identical right half, zero knives, zero extra crumbs or plates, zero characters). " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off completely stationary camera with zero panning, zero zooming, and zero pieces moving or changing. "
                    "The two exact equal rectangular halves of the golden oat bar stay completely still and symmetric on the wooden board in warm sunlight. No text, no speech."
                ),
                "narration": "Rectangles can be split into halves too! Cut right down the middle—two equal parts, one half for Pippa and one half for Bramble.",
                "pauseAfter": 2.2,
            },
            {
                "imagePrompt": (
                    "Warm golden-hour meadow picnic where Pippa the small cream lop-eared rabbit in her sage-green knit cardigan and Bramble the warm cinnamon-brown bear (no clothes, no scarf) "
                    "sit happily across the wooden picnic table, each with one equal half-circle slice of berry tart on their own small cream plate, smiling warmly together. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Gentle peaceful camera drift as Pippa and Bramble smile warmly across their sunny meadow picnic table while wildflowers sway softly in golden light. "
                    "Calm storybook motion, no text, no speech."
                ),
                "narration": "Equal parts make fair halves—and two halves always make one whole! Now grab a sheet of paper and fold your own fair halves at home.",
                "pauseAfter": 1.5,
            },
        ],
    },
]


def content_digest(*parts: str) -> str:
    h = hashlib.sha256()
    for p in parts:
        h.update(str(p).encode("utf-8"))
        h.update(b"\x00")
    return h.hexdigest()


def or_headers(content_type: str = "application/json") -> dict[str, str]:
    key = os.environ["OPENROUTER_API_KEY"].strip()
    return {
        "Authorization": f"Bearer {key}",
        "Content-Type": content_type,
        "HTTP-Referer": "https://storybox-studio.netlify.app",
        "X-Title": "Storybox Learn Math Producer",
    }


def http_json(url: str, payload: dict | None = None, method: str = "POST", timeout: int = 120) -> dict:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(url, data=data, headers=or_headers(), method=method)
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", "replace")[:300]
            if e.code in (429, 500, 502, 503, 504) and attempt < 3:
                time.sleep(2 ** (attempt + 1))
                continue
            raise RuntimeError(f"HTTP {e.code} from {url}: {body}") from e
        except Exception:
            if attempt < 3:
                time.sleep(2 ** (attempt + 1))
                continue
            raise
    raise RuntimeError(f"Failed request to {url}")


def generate_scene_image(prompt: str, out_png: Path, width: int = 1920, height: int = 1080) -> Path:
    sig = content_digest(IMAGE_MODEL, f"{width}x{height}", prompt)
    hash_path = out_png.with_suffix(".sha256")
    if out_png.exists() and out_png.stat().st_size > 10000 and hash_path.exists() and hash_path.read_text().strip() == sig:
        return out_png
    out_png.parent.mkdir(parents=True, exist_ok=True)
    data = http_json(
        f"{OR_BASE}/images",
        {
            "model": IMAGE_MODEL,
            "prompt": prompt,
            "aspect_ratio": "16:9",
            "response_format": "b64_json",
        },
        timeout=150,
    )
    raw_bytes = base64.b64decode(data["data"][0]["b64_json"])
    raw_path = out_png.with_suffix(".raw.bin")
    raw_path.write_bytes(raw_bytes)
    subprocess.run(
        [
            "ffmpeg", "-y", "-i", str(raw_path),
            "-vf", f"scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height}",
            str(out_png),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    raw_path.unlink(missing_ok=True)
    hash_path.write_text(sig, encoding="utf-8")
    return out_png


def generate_veo_clip(first_frame_png: Path, motion_prompt: str, model: str, out_mp4: Path) -> tuple[Path, float | None]:
    frame_hash = hashlib.sha256(first_frame_png.read_bytes()).hexdigest()
    sig = content_digest(model, "1080p", "8", "silent", motion_prompt, frame_hash)
    hash_path = out_mp4.with_suffix(".sha256")
    cost_path = out_mp4.with_suffix(".cost.json")
    if out_mp4.exists() and out_mp4.stat().st_size > 100000 and hash_path.exists() and hash_path.read_text().strip() == sig:
        cached_cost: float | None = None
        if cost_path.exists():
            try:
                raw_cost = json.loads(cost_path.read_text(encoding="utf-8")).get("costUsd")
                if isinstance(raw_cost, (int, float)):
                    cached_cost = float(raw_cost)
            except Exception:
                cached_cost = None
        return out_mp4, cached_cost
    out_mp4.parent.mkdir(parents=True, exist_ok=True)

    # Encode first frame as compact JPEG data URL for OpenRouter Veo
    jpg_tmp = out_mp4.with_suffix(".frame.jpg")
    subprocess.run(
        ["ffmpeg", "-y", "-i", str(first_frame_png), "-q:v", "3", str(jpg_tmp)],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    b64_frame = base64.b64encode(jpg_tmp.read_bytes()).decode("ascii")
    jpg_tmp.unlink(missing_ok=True)

    job_cache = out_mp4.with_suffix(".job.json")
    polling_url = ""
    if job_cache.exists():
        try:
            cached = json.loads(job_cache.read_text(encoding="utf-8"))
            if cached.get("sig") == sig and cached.get("polling_url"):
                polling_url = str(cached["polling_url"])
        except Exception:
            polling_url = ""

    if not polling_url:
        job = http_json(
            f"{OR_BASE}/videos",
            {
                "model": model,
                "prompt": motion_prompt,
                "aspect_ratio": "16:9",
                "resolution": "1080p",
                "duration": 8,
                "generate_audio": False,
                "frame_images": [
                    {"type": "image_url", "frame_type": "first_frame", "image_url": {"url": f"data:image/jpeg;base64,{b64_frame}"}}
                ],
            },
            timeout=120,
        )
        polling_url = job.get("polling_url") or (f"{OR_BASE}/videos/{job['id']}" if job.get("id") else "")
        if not polling_url:
            raise RuntimeError(f"Veo job did not return polling_url: {job}")
        if polling_url.startswith("/"):
            polling_url = f"https://openrouter.ai{polling_url}"
        job_cache.write_text(json.dumps({"sig": sig, "polling_url": polling_url}), encoding="utf-8")

    deadline = time.time() + 600
    video_url = ""
    clip_cost_usd: float | None = None
    while time.time() < deadline:
        time.sleep(6)
        st = http_json(polling_url, payload=None, method="GET", timeout=60)
        status = str(st.get("status") or "").lower()
        if status == "completed":
            urls = st.get("unsigned_urls") or []
            if urls and isinstance(urls[0], str):
                video_url = urls[0]
                raw_cost = (st.get("usage") or {}).get("cost")
                if isinstance(raw_cost, (int, float)):
                    clip_cost_usd = float(raw_cost)
                break
            raise RuntimeError(f"Completed Veo job had no unsigned_urls: {st}")
        if status in ("failed", "cancelled", "error"):
            job_cache.unlink(missing_ok=True)
            raise RuntimeError(f"Veo job {status}: {st.get('error')}")
    if not video_url:
        raise RuntimeError(f"Veo job timed out: {polling_url}")

    if video_url.startswith("/"):
        video_url = f"https://openrouter.ai{video_url}"
    dl_headers = {"User-Agent": "Storybox-Learn-Factory/1.0"}
    if "openrouter.ai" in video_url:
        dl_headers["Authorization"] = f"Bearer {os.environ['OPENROUTER_API_KEY'].strip()}"
    dl_req = urllib.request.Request(video_url, headers=dl_headers, method="GET")
    raw_mp4 = out_mp4.with_suffix(".raw.mp4")
    with urllib.request.urlopen(dl_req, timeout=180) as resp:
        raw_mp4.write_bytes(resp.read())
    # Normalize to exact 1920x1080 @ 30fps, silent video track
    subprocess.run(
        [
            "ffmpeg", "-y", "-i", str(raw_mp4),
            "-an", "-vf", "scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,fps=30,format=yuv420p",
            "-c:v", "libx264", "-preset", "medium", "-crf", "18",
            str(out_mp4),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    raw_mp4.unlink(missing_ok=True)
    job_cache.unlink(missing_ok=True)
    hash_path.write_text(sig, encoding="utf-8")
    cost_path.write_text(json.dumps({"sig": sig, "model": model, "costUsd": clip_cost_usd}), encoding="utf-8")
    return out_mp4, clip_cost_usd


def synthesize_tts(text: str, voice: str, instructions: str, out_wav: Path) -> float:
    sig = content_digest(TTS_MODEL, voice, instructions, text)
    hash_path = out_wav.with_suffix(".sha256")
    if not (out_wav.exists() and out_wav.stat().st_size > 4000 and hash_path.exists() and hash_path.read_text().strip() == sig):
        out_wav.parent.mkdir(parents=True, exist_ok=True)
        req = urllib.request.Request(
            f"{OR_BASE}/audio/speech",
            data=json.dumps({
                "model": TTS_MODEL,
                "input": text,
                "voice": voice,
                "response_format": "wav",
                "instructions": instructions,
            }).encode("utf-8"),
            headers=or_headers(),
            method="POST",
        )
        for attempt in range(4):
            try:
                with urllib.request.urlopen(req, timeout=90) as resp:
                    raw_wav = out_wav.with_suffix(".raw.wav")
                    raw_wav.write_bytes(resp.read())
                break
            except Exception:
                if attempt < 3:
                    time.sleep(2 ** (attempt + 1))
                    continue
                raise
        subprocess.run(
            ["ffmpeg", "-y", "-i", str(raw_wav), "-ar", str(SAMPLE_RATE), "-ac", "2", "-c:a", "pcm_s16le", str(out_wav)],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        raw_wav.unlink(missing_ok=True)
        hash_path.write_text(sig, encoding="utf-8")
    with wave.open(str(out_wav), "rb") as wf:
        return wf.getnframes() / float(wf.getframerate())


def generate_music_bed(duration_sec: float, root_hz: float, out_wav: Path) -> Path:
    """Gentle pentatonic chime + warm sine pad bed for calm children's learning."""
    n_samples = int(duration_sec * SAMPLE_RATE)
    pentatonic = [1.0, 9/8, 5/4, 3/2, 5/3, 2.0]
    buf = bytearray(n_samples * 4)
    note_len = 2.4
    for i in range(n_samples):
        t = i / SAMPLE_RATE
        # Warm soft pad
        pad = 0.032 * math.sin(2 * math.pi * root_hz * 0.5 * t) + 0.022 * math.sin(2 * math.pi * root_hz * 0.75 * t)
        # Gentle plucked kalimba/bell note every 2.4s
        idx = int(t / note_len)
        local_t = t - idx * note_len
        freq = root_hz * pentatonic[(idx * 2 + (idx // 3)) % len(pentatonic)]
        env = math.exp(-local_t * 2.2) * min(1.0, local_t / 0.02)
        bell = 0.055 * env * (math.sin(2 * math.pi * freq * local_t) + 0.25 * math.sin(2 * math.pi * freq * 2 * local_t))
        # Fade in/out
        fade = min(1.0, t / 1.5, max(0.0, (duration_sec - t) / 2.0))
        val = max(-0.95, min(0.95, (pad + bell) * fade))
        s = int(val * 32767)
        struct.pack_into("<hh", buf, i * 4, s, s)
    with wave.open(str(out_wav), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        wf.writeframes(buf)
    return out_wav


def format_vtt_ts(sec: float) -> str:
    ms = int(round(max(0.0, sec) * 1000))
    h = ms // 3600000
    m = (ms % 3600000) // 60000
    s = (ms % 60000) // 1000
    rem = ms % 1000
    return f"{h:02d}:{m:02d}:{s:02d}.{rem:03d}"


def format_srt_ts(seconds: float) -> str:
    return format_vtt_ts(seconds).replace(".", ",")


def build_audit_sheet(ep_dir: Path, final_mp4: Path, scene_windows: list[tuple[float, float]]) -> Path:
    """Export a contact sheet sampling start, mid, and end frames from the delivered final MP4 for each scene."""
    tmp_dir = ep_dir / "_audit_frames"
    if tmp_dir.exists():
        for old in tmp_dir.iterdir():
            old.unlink(missing_ok=True)
    tmp_dir.mkdir(parents=True, exist_ok=True)
    frames: list[Path] = []
    for i, (win_start, win_end) in enumerate(scene_windows, start=1):
        span = max(0.5, win_end - win_start)
        t_start = win_start + min(0.6, span * 0.15)
        t_mid = win_start + span * 0.5
        t_end = max(t_mid, win_end - min(0.6, span * 0.15))
        for label, ts in (("a_start", t_start), ("b_mid", t_mid), ("c_end", t_end)):
            out_jpg = tmp_dir / f"{i:02d}_{label}.jpg"
            subprocess.run(
                [
                    "ffmpeg", "-y", "-ss", f"{ts:.2f}", "-i", str(final_mp4),
                    "-frames:v", "1", "-vf", "scale=640:360", "-q:v", "4", str(out_jpg),
                ],
                check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
            frames.append(out_jpg)
    sheet_path = ep_dir / "audit_sheet.jpg"
    cmd = ["ffmpeg", "-y"]
    for f in frames:
        cmd.extend(["-i", str(f)])
    concat_in = "".join(f"[{idx}:v]" for idx in range(len(frames)))
    cmd.extend([
        "-filter_complex", f"{concat_in}concat=n={len(frames)}:v=1:a=0,tile=3x{len(scene_windows)}",
        "-frames:v", "1", "-q:v", "3", str(sheet_path),
    ])
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for f in frames:
        f.unlink(missing_ok=True)
    tmp_dir.rmdir()
    return sheet_path


def build_episode(
    ep: dict,
    *,
    images_only: bool = False,
    refresh_scenes: set[int] | None = None,
    keep_existing_images: bool = False,
    out_root: Path | None = None,
) -> dict:
    build_started = time.time()
    ep_id = ep["id"]
    ep_dir = (out_root or OUT_ROOT) / ep_id
    ep_dir.mkdir(parents=True, exist_ok=True)
    scenes = ep["scenes"]
    anchor = ep.get("characterAnchor", "").strip()
    print(f"[{ep_id}] Starting build ({len(scenes)} scenes, images_only={images_only})...", flush=True)

    # 1. Paint scenes in parallel (with character anchor) + synthesize TTS lines in parallel
    img_paths = [ep_dir / f"scene_{i+1:02d}.png" for i in range(len(scenes))]
    wav_paths = [ep_dir / f"narration_{i+1:02d}.wav" for i in range(len(scenes))]
    clip_paths = [ep_dir / f"clip_{i+1:02d}.mp4" for i in range(len(scenes))]

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        img_futs = []
        painted_indices: list[int] = []
        for i, sc in enumerate(scenes):
            scene_num = i + 1
            prompt_text = f"Scene {scene_num} of {len(scenes)}. {anchor} {sc['imagePrompt']}".strip() if anchor else sc["imagePrompt"]
            expected_sig = content_digest(IMAGE_MODEL, "1920x1080", prompt_text)
            exists = img_paths[i].exists() and img_paths[i].stat().st_size > 10000
            selected_for_refresh = refresh_scenes is None or scene_num in refresh_scenes
            if images_only:
                should_paint = selected_for_refresh and not (keep_existing_images and exists)
            else:
                # Full builds always require every scene image before queueing paid Veo jobs.
                should_paint = (not exists) or (selected_for_refresh and not keep_existing_images)
            if should_paint:
                painted_indices.append(scene_num)
                img_futs.append(pool.submit(generate_scene_image, prompt_text, img_paths[i]))
            elif exists:
                hash_path = img_paths[i].with_suffix(".sha256")
                if not hash_path.exists() or hash_path.read_text(encoding="utf-8").strip() != expected_sig:
                    print(
                        f"[{ep_id}] WARNING: reusing existing {img_paths[i].name} whose prompt hash differs from current script.",
                        flush=True,
                    )
        tts_futs = (
            []
            if images_only
            else [
                pool.submit(synthesize_tts, sc["narration"], ep["voice"], ep["voiceInstructions"], wav_paths[i])
                for i, sc in enumerate(scenes)
            ]
        )
        for fut in img_futs:
            fut.result()
        tts_durations = [fut.result() for fut in tts_futs]
    if images_only:
        present = [str(p) for p in img_paths if p.exists() and p.stat().st_size > 10000]
        print(f"[{ep_id}] Painted scene(s) {painted_indices or 'none'}; {len(present)}/{len(scenes)} images present for visual inspection.", flush=True)
        return {"id": ep_id, "paintedScenes": painted_indices, "images": present}
    missing_imgs = [p.name for p in img_paths if not (p.exists() and p.stat().st_size > 10000)]
    if missing_imgs:
        raise RuntimeError(f"[{ep_id}] Refusing to queue Veo clips with missing scene images: {missing_imgs}")
    print(f"[{ep_id}] All 6 images & 6 English narration tracks ready.", flush=True)

    # 2. Generate all 6 Veo 3.1 1080p silent clips in parallel (Fast for scene 1, Lite for scenes 2-6)
    clip_costs: list[float | None] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        vid_futs = [
            pool.submit(
                generate_veo_clip,
                img_paths[i],
                sc["motionPrompt"],
                HERO_VIDEO_MODEL if i == 0 else SCENE_VIDEO_MODEL,
                clip_paths[i],
            )
            for i, sc in enumerate(scenes)
        ]
        for fut in vid_futs:
            _, clip_cost = fut.result()
            clip_costs.append(clip_cost)
    veo_cost_usd: float | None = (
        round(sum(c for c in clip_costs if c is not None), 4)
        if clip_costs and all(c is not None for c in clip_costs)
        else None
    )
    print(f"[{ep_id}] All 6 Veo 3.1 1080p clips ready.", flush=True)

    # 3. Build timed scene segments (each scene matches max(8.0, narration + pause + 0.6))
    #    If narration + pause > 8.0s, smoothly slow the 8s Veo clip slightly (<=1.35x) so it never loops or freezes!
    seg_paths = []
    scene_windows: list[tuple[float, float]] = []
    vtt_cues = ["WEBVTT", ""]
    srt_cues = []
    transcript_parts = []
    audio_inputs = []
    audio_filter_parts = []
    cursor = 0.0
    fade_d = 0.45

    for i, sc in enumerate(scenes):
        narr_dur = tts_durations[i]
        target_dur = max(8.0, round(narr_dur + sc.get("pauseAfter", 1.5) + 0.5, 2))
        seg_mp4 = ep_dir / f"seg_{i+1:02d}.mp4"
        pts_factor = target_dur / 8.0
        subprocess.run(
            [
                "ffmpeg", "-y", "-i", str(clip_paths[i]),
                "-an",
                "-vf", f"setpts={pts_factor:.4f}*PTS,fps=30,format=yuv420p",
                "-t", f"{target_dur:.2f}",
                "-c:v", "libx264", "-preset", "medium", "-crf", "18",
                str(seg_mp4),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        seg_paths.append((seg_mp4, target_dur))
        start_time = cursor + (0.35 if i == 0 else 0.25)
        cue_end = start_time + narr_dur
        vtt_cues.append(f"{format_vtt_ts(start_time)} --> {format_vtt_ts(cue_end)}")
        vtt_cues.append(sc["narration"])
        vtt_cues.append("")
        srt_cues.append(f"{i+1}\n{format_srt_ts(start_time)} --> {format_srt_ts(cue_end)}\n{sc['narration']}\n")
        transcript_parts.append(sc["narration"])
        audio_inputs.append(wav_paths[i])
        delay_ms = int(round(start_time * 1000))
        audio_filter_parts.append(f"[{i+1}:a]adelay={delay_ms}|{delay_ms}[a{i}]")
        scene_end = cursor + target_dur - (fade_d if i < len(scenes) - 1 else 0.0)
        scene_windows.append((cursor, scene_end))
        cursor = scene_end

    total_dur = cursor
    # 4. Assemble crossfaded 1080p video track
    xfade_video = ep_dir / "video_only.mp4"
    v_cmd = ["ffmpeg", "-y"]
    for sp, _ in seg_paths:
        v_cmd.extend(["-i", str(sp)])
    xfade_filters = []
    offset = 0.0
    prev = "[0:v]"
    for i in range(1, len(seg_paths)):
        offset += seg_paths[i - 1][1] - fade_d
        out_label = f"[v{i}]" if i < len(seg_paths) - 1 else "[vout]"
        xfade_filters.append(f"{prev}[{i}:v]xfade=transition=fade:duration={fade_d:.2f}:offset={offset:.2f}{out_label}")
        prev = out_label
    v_cmd.extend([
        "-filter_complex", ";".join(xfade_filters),
        "-map", "[vout]",
        "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-pix_fmt", "yuv420p",
        str(xfade_video),
    ])
    subprocess.run(v_cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    # 5. Generate warm acoustic music bed & mix with narration at -14 LUFS
    music_wav = ep_dir / "music_bed.wav"
    generate_music_bed(total_dur + 1.0, ep["musicRootHz"], music_wav)
    final_mp4 = ep_dir / f"{ep_id}_1080p.mp4"

    mix_cmd = ["ffmpeg", "-y", "-i", str(xfade_video)]
    for aw in audio_inputs:
        mix_cmd.extend(["-i", str(aw)])
    mix_cmd.extend(["-i", str(music_wav)])
    music_idx = len(audio_inputs) + 1
    narration_labels = "".join(f"[a{i}]" for i in range(len(audio_inputs)))
    af = (
        ";".join(audio_filter_parts)
        + f";{narration_labels}amix=inputs={len(audio_inputs)}:duration=longest:normalize=0[narr]"
        + f";[{music_idx}:a]volume=0.35[mus]"
        + ";[narr][mus]amix=inputs=2:duration=longest:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=9[aout]"
    )
    mix_cmd.extend([
        "-filter_complex", af,
        "-map", "0:v", "-map", "[aout]",
        "-c:v", "copy", "-c:a", "aac", "-ar", str(SAMPLE_RATE), "-b:a", "192k",
        "-movflags", "+faststart", "-shortest",
        str(final_mp4),
    ])
    subprocess.run(mix_cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    # 6. Write SRT (for Editorial Inbox upload) + WebVTT captions + 1280x720 JPEG thumbnail
    vtt_path = ep_dir / "captions.vtt"
    vtt_path.write_text("\n".join(vtt_cues), encoding="utf-8")
    srt_path = ep_dir / "captions.srt"
    srt_path.write_text("\n".join(srt_cues), encoding="utf-8")

    thumb_path = ep_dir / "thumbnail.jpg"
    subprocess.run(
        [
            "ffmpeg", "-y", "-i", str(img_paths[0]),
            "-vf", "scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720",
            "-q:v", "3", str(thumb_path),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    audit_sheet_path = build_audit_sheet(ep_dir, final_mp4, scene_windows)

    mins = int(total_dur // 60)
    secs = int(round(total_dur % 60))
    runtime_label = f"{mins}:{secs:02d}"
    video_sha = hashlib.sha256(final_mp4.read_bytes()).hexdigest()
    captions_sha = hashlib.sha256(srt_path.read_bytes()).hexdigest()
    thumb_sha = hashlib.sha256(thumb_path.read_bytes()).hexdigest()
    elapsed_sec = round(time.time() - build_started, 1)

    meta = {
        **ep,
        "runtimeLabel": runtime_label,
        "durationSeconds": round(total_dur, 1),
        "elapsedSeconds": elapsed_sec,
        "measuredVeoCostUsd": veo_cost_usd,
        "measuredVeoCostStatus": "measured" if veo_cost_usd is not None else "unknown",
        "transcript": " ".join(transcript_parts),
        "finalVideo": str(final_mp4),
        "captionsFile": str(srt_path),
        "captionsVttFile": str(vtt_path),
        "thumbnailFile": str(thumb_path),
        "auditSheetFile": str(audit_sheet_path),
        "videoSha256": video_sha,
        "captionsSha256": captions_sha,
        "thumbnailSha256": thumb_sha,
        "models": {
            "image": IMAGE_MODEL,
            "heroVideo": HERO_VIDEO_MODEL,
            "sceneVideo": SCENE_VIDEO_MODEL,
            "tts": TTS_MODEL,
        },
    }
    (ep_dir / "metadata.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print(f"[{ep_id}] COMPLETE: {final_mp4.name} ({final_mp4.stat().st_size // 1024} KB, {runtime_label}) | audit: {audit_sheet_path.name}", flush=True)
    return meta


def main() -> int:
    import argparse

    parser = argparse.ArgumentParser(description="Build Storybox Learn Math 1080p Veo 3.1 episodes.")
    parser.add_argument("episodes", nargs="*", help="Episode IDs to build (default: all).")
    parser.add_argument("--images-only", action="store_true", help="Only paint scene PNGs so they can be visually audited before Veo.")
    parser.add_argument("--scenes", default="", help="Comma-separated 1-based scene numbers to refresh (e.g. 3,4,5,6).")
    parser.add_argument("--keep-existing-images", action="store_true", help="Reuse verified scene PNGs already on disk.")
    args = parser.parse_args()

    selected = set(args.episodes)
    refresh_scenes = {int(x.strip()) for x in args.scenes.split(",") if x.strip()} or None
    targets = [e for e in EPISODES if not selected or e["id"] in selected]
    results = []
    for ep in targets:
        results.append(
            build_episode(
                ep,
                images_only=args.images_only,
                refresh_scenes=refresh_scenes,
                keep_existing_images=args.keep_existing_images,
            )
        )
    if not args.images_only:
        print("\nSUMMARY:")
        for r in results:
            print(f" - {r['id']}: {r['runtimeLabel']} | {Path(r['finalVideo']).stat().st_size // 1024} KB | {r['finalVideo']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
