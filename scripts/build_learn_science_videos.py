#!/usr/bin/env python3
"""Produce the first 3 Storybox Learn Nature & Early Science videos (LN01-LN03) at 1080p Veo 3.1 quality.

Reuses the shared parallel, SHA-256-cached Veo 3.1 Fast+Lite + English TTS + final-MP4 audit sheet
pipeline from scripts/build_learn_math_videos.py and writes artifacts under factory/learn-science/.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_learn_math_videos import (
    ROOT,
    WATERCOLOR_STYLE,
    build_episode,
)

OUT_ROOT = ROOT / "factory" / "learn-science"

EPISODES = [
    {
        "id": "learn-science-01-sink-or-float",
        "episodeCode": "LN01",
        "title": "Sink or Float? — Testing Predictions at the Pond",
        "seriesTitle": "Storybox Learn · Nature & Early Science",
        "ageBand": "2-3",
        "contentType": "science-film",
        "topic": "science",
        "hook": "Predict and test what floats on top and what sinks to the bottom with Pippa & Bramble at the sunny pond.",
        "synopsis": (
            "Beside a crystal-clear sunlit garden pond, Pippa the rabbit and Bramble the bear test four everyday objects—"
            "a wooden boat, a smooth river stone, a green oak leaf, and a metal spoon—to discover which float on top of the water "
            "and which sink to the bottom. Designed for ages 2–3 to practice making guesses and observing real results."
        ),
        "learningGoal": (
            "Make simple predictions about everyday objects in water and observe directly which items float at the surface and which sink to the bottom."
        ),
        "qualityRubric": (
            "Frame-audited start/mid/end of every scene: wooden boat and green leaf floating cleanly at the water surface in Scenes 2, 4, and 5; "
            "smooth gray stone and metal spoon resting on the sandy bottom in Scenes 3 and 5; consistent Pippa & Bramble character art; "
            "silent Veo 3.1 native audio + clean English TTS narration."
        ),
        "standardsAlignments": [
            {
                "frameworkId": "ma-infant-toddler",
                "frameworkName": "Massachusetts Early Learning Guidelines for Infants and Toddlers",
                "code": "Cognitive — Cause & Effect / Early Science",
                "description": "Explores materials in water, predicts what might happen, and observes direct physical results.",
                "sourceUrl": "https://www.mass.gov/info-details/massachusetts-early-learning-guidelines-for-infants-and-toddlers",
            },
            {
                "frameworkId": "head-start-elof",
                "frameworkName": "Head Start Early Learning Outcomes Framework: Ages Birth to Five",
                "code": "P-SCI 1–4",
                "description": "Observes and describes observable phenomena, asks questions, predicts outcomes, and tests ideas through hands-on play.",
                "sourceUrl": "https://headstart.gov/interactive-head-start-early-learning-outcomes-framework-ages-birth-five",
            },
            {
                "frameworkId": "naeyc-dap",
                "frameworkName": "NAEYC Developmentally Appropriate Practice",
                "code": "Playful Sensory & Inquiry Exploration",
                "description": "Encourages young children to explore physical properties through safe, concrete everyday materials.",
                "sourceUrl": "https://www.naeyc.org/resources/position-statements/dap/principles",
            },
        ],
        "parentGuide": {
            "whyItMatters": "Guessing before dropping each object into water introduces the heart of scientific thinking: make a prediction, test it, and notice what really happened—even when a guess surprises you!",
            "talkAbout": [
                "Pause before each drop and ask: 'Do you think this will float on top or sink to the bottom?'",
                "Notice the materials together: light wood and leaves often float, while dense stone and metal sink.",
                "Celebrate surprising guesses—scientists love when an experiment teaches them something new!",
            ],
            "tryTogether": "Fill a big mixing bowl with water on a towel and test 4 safe household items (a wooden spoon, a metal spoon, a leaf, and a small pebble).",
        },
        "offlineCompanion": {
            "title": "Kitchen Bowl Sink-or-Float Lab",
            "activity": (
                "Set a large bowl of water on a kitchen towel with 4 safe household items: a small wooden block or wooden spoon, "
                "a fresh leaf, a smooth clean stone, and a metal spoon. Before placing each item gently into the water, ask your child to guess "
                "'float' or 'sink,' then sort the tested items onto two paper piles labeled Float and Sink."
            ),
            "materials": ["1 large mixing bowl of water + towel", "1 wooden spoon or block", "1 fresh leaf", "1 smooth stone", "1 metal spoon"],
            "prompts": [
                "Before we let go, what is your guess—will it float on top or sink to the bottom?",
                "Let's look closely! Which items stayed up on top, and which ones went all the way down?",
            ],
            "drawingPrompt": "Draw a blue pond with a wooden boat and a green leaf floating on top, and a gray stone resting on the bottom.",
        },
        "sourceNotes": [
            {
                "title": "Head Start Early Learning Outcomes Framework — Scientific Reasoning (P-SCI)",
                "organization": "Office of Head Start, U.S. HHS",
                "url": "https://headstart.gov/interactive-head-start-early-learning-outcomes-framework-ages-birth-five",
                "note": "Early prediction, testing, and observation of physical properties in water.",
            },
        ],
        "characterAnchor": (
            "Character continuity lock (NO human children, NO frogs, NO ducks, NO other animals): "
            "Pippa is ALWAYS a small cream lop-eared rabbit wearing a sage-green knit button cardigan; "
            "Bramble is ALWAYS a gentle warm cinnamon-brown bear with round ears and soft dark eyes (wearing no clothes and no scarf)."
        ),
        "voice": "Charon",
        "voiceInstructions": (
            "Speak in warm, playful, crystal-clear American English like a gentle preschool science storyteller. "
            "Pause warmly when inviting the child to guess 'sink or float?' and celebrate each discovery clearly. Never switch languages."
        ),
        "musicRootHz": 261.63,  # C4 calm pond folk
        "scenes": [
            {
                "imagePrompt": (
                    "A sunlit mossy garden pond edge where Pippa the small cream lop-eared rabbit in her sage-green knit cardigan and Bramble the gentle warm cinnamon-brown bear (no clothes, no scarf) "
                    "sit happily beside clear blue-green pond water with a small wicker basket resting on the grass holding a little wooden boat, a smooth gray stone, a green oak leaf, and a small shiny metal spoon. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Full-bleed watercolor scene with zero book borders and zero frames. "
                    "Calm sunlit pond water ripples gently and meadow grass sways softly while Pippa and Bramble smile curiously beside their basket. No text, no speech."
                ),
                "narration": "Down by the sunny garden pond, Pippa and Bramble are playing Sink or Float! Let's guess what happens in the water!",
                "pauseAfter": 1.6,
            },
            {
                "imagePrompt": (
                    "Clean side-view underwater-and-surface cross-section of a crystal-clear sunlit garden pond showing ONE small carved brown wooden toy boat "
                    "floating gently high on TOP of the calm blue-green water surface, with clear sunlit water and a clean sandy bottom visible below (ZERO other objects, ZERO fish, ZERO characters). " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off stationary camera with zero zooming and zero new objects appearing. "
                    "The single little wooden boat bobs very gently right on top of the calm sunlit water surface while soft light rays shimmer down into the clear pond. No text, no speech."
                ),
                "narration": "First, a little wooden boat! Will it sink or float? Look—it stays right on top of the water! The wooden boat FLOATS!",
                "pauseAfter": 2.0,
            },
            {
                "imagePrompt": (
                    "Clean side-view underwater-and-surface cross-section of a crystal-clear sunlit garden pond showing ONE smooth round gray river stone "
                    "resting all the way down on the sandy pond bottom beneath the clear blue-green water, with a few tiny delicate water bubbles rising softly above it (ZERO boats, ZERO leaves, ZERO fish, ZERO characters). " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off stationary camera with zero zooming and zero new objects appearing. "
                    "The smooth round gray stone rests completely still on the sandy bottom while a few tiny translucent bubbles drift upward through the sunlit clear water. No text, no speech."
                ),
                "narration": "Next, a smooth heavy gray stone! Will it sink or float? Plop—down, down to the sandy bottom! The heavy stone SINKS!",
                "pauseAfter": 2.0,
            },
            {
                "imagePrompt": (
                    "Clean side-view underwater-and-surface cross-section of a crystal-clear sunlit garden pond showing ONE light fresh green oak leaf "
                    "floating flat and lightly right on TOP of the calm blue-green water surface, with clear sunlit water and an empty sandy bottom below (ZERO stones, ZERO boats, ZERO fish, ZERO characters). " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off stationary camera with zero zooming and zero new objects appearing. "
                    "The single fresh green oak leaf glides gently across the calm sunlit water surface while soft ripples shimmer beneath it. No text, no speech."
                ),
                "narration": "Now a light green oak leaf! What is your guess? It rests right on top like a little green raft—the leaf FLOATS!",
                "pauseAfter": 2.0,
            },
            {
                "imagePrompt": (
                    "Clean side-view underwater-and-surface cross-section of a crystal-clear sunlit garden pond showing FOUR distinct objects cleanly separated (ZERO fish, ZERO characters): "
                    "floating calmly ON TOP of the water surface are the little wooden boat on the left and the green oak leaf on the right; "
                    "resting DOWN ON THE SANDY BOTTOM below are the smooth round gray stone on the left and one small shiny silver metal spoon on the right. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off stationary camera with zero zooming and zero objects changing places. "
                    "The wooden boat and green leaf float gently on top of the rippling water surface while the gray stone and shiny metal spoon stay completely still on the sandy bottom below. No text, no speech."
                ),
                "narration": "Look at all four together! The wooden boat and green leaf FLOAT on top... and the gray stone and metal spoon SINK to the bottom!",
                "pauseAfter": 2.0,
            },
            {
                "imagePrompt": (
                    "Warm sunlit meadow scene beside the sparkling garden pond where Pippa the small cream lop-eared rabbit in her sage-green knit cardigan and Bramble the warm cinnamon-brown bear (no clothes, no scarf) "
                    "smile and wave happily together beside their small wicker basket in golden afternoon light. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Full-bleed watercolor scene with zero book borders and zero picture frames. "
                    "Pond water sparkles softly and wildflowers sway in a warm breeze while Pippa and Bramble smile and wave warmly. No text, no speech."
                ),
                "narration": "Making a guess and testing it makes you a real scientist! Try a big bowl of water at home and test which things sink or float.",
                "pauseAfter": 1.5,
            },
        ],
    },
    {
        "id": "learn-science-02-inside-a-little-seed",
        "episodeCode": "LN02",
        "title": "Inside a Little Seed — How Plants Grow",
        "seriesTitle": "Storybox Learn · Nature & Early Science",
        "ageBand": "4-5",
        "contentType": "nature-film",
        "topic": "nature",
        "hook": "Peek underground to see how water, soil, and warm sunlight help one tiny seed grow roots, a sprout, and a golden flower.",
        "synopsis": (
            "In a sunny cottage garden, Pippa the rabbit and Bramble the bear plant a single sunflower seed in warm soil "
            "and watch each stage of plant growth—roots reaching down for water, a tender green sprout pushing up toward the sun, "
            "sturdy leaves, and a blooming golden flower. Designed for ages 4–5 to build early life-science observation."
        ),
        "learningGoal": (
            "Sequence the basic life cycle of a flowering plant (seed, roots, sprout, leafy stem, flower) "
            "and identify what plants need to sprout and grow (water, warmth, sunlight, and soil for nutrients and sturdy roots)."
        ),
        "qualityRubric": (
            "Frame-audited start/mid/end of every scene: 1 intact seed in soil in Scene 2, pale roots growing downward + green sprout upward in Scene 3, "
            "sturdy leafy green stem in Scene 4, 1 blooming golden sunflower in Scene 5, consistent Pippa & Bramble character art, "
            "and silent Veo 3.1 + clean English TTS narration."
        ),
        "standardsAlignments": [
            {
                "frameworkId": "head-start-elof",
                "frameworkName": "Head Start Early Learning Outcomes Framework: Ages Birth to Five",
                "code": "P-SCI 1, 2, 5",
                "description": "Observes living things, notices how plants change over time, and describes basic needs such as water and sunlight.",
                "sourceUrl": "https://headstart.gov/interactive-head-start-early-learning-outcomes-framework-ages-birth-five",
            },
            {
                "frameworkId": "naeyc-dap",
                "frameworkName": "NAEYC Developmentally Appropriate Practice",
                "code": "Authentic Nature & Life-Science Inquiry",
                "description": "Connects story-based observation of living plants to direct, screen-free hands-on care at home.",
                "sourceUrl": "https://www.naeyc.org/resources/position-statements/dap/principles",
            },
        ],
        "parentGuide": {
            "whyItMatters": "Seeing the hidden underground half of a plant—tiny roots drinking water down in the soil while the green shoot reaches up for sunlight—helps children understand that plants are alive and active.",
            "talkAbout": [
                "Ask: 'Which way do the roots grow, and which way does the green sprout grow? Why?'",
                "Name the three big helpers together: warm soil, gentle water, and bright sunlight.",
                "Next time you eat an apple, orange, or pepper, look inside together to spot the hidden seeds!",
            ],
            "tryTogether": "Start a Window-Jar Sprout Watch with a damp paper towel and 2 dry beans in a clear glass jar so your child can watch real roots and sprouts emerge.",
        },
        "offlineCompanion": {
            "title": "Window-Jar Sprout Watch",
            "activity": (
                "Tuck a damp folded paper towel inside a clear glass jar and press 2 dry pinto or lima beans gently between the glass "
                "and the damp towel so you can see them clearly. Place the jar on a bright windowsill, keep the towel damp each day, "
                "and draw what you notice on Day 1, Day 3, and Day 6 as roots grow down and green sprouts reach up with just water and warmth—then move the leafy sprouts into a pot of soil for nutrients and sturdy roots."
            ),
            "materials": [
                "1 clear glass jar",
                "2 damp paper towels",
                "2 dry beans (pinto, lima, or sunflower seeds)",
                "1 small flower pot with potting soil (for transplanting once leaves appear)",
                "Paper and crayons for a growth journal",
            ],
            "prompts": [
                "Which part peeked out of our seed first—the tiny pale root going down, or the green sprout going up?",
                "What does our seed need every day to stay happy and growing?",
            ],
            "drawingPrompt": "Draw a terracotta pot with roots reaching down into brown soil and a tall golden sunflower reaching up toward the sun.",
        },
        "sourceNotes": [
            {
                "title": "Head Start Early Learning Outcomes Framework — Scientific Reasoning (P-SCI)",
                "organization": "Office of Head Start, U.S. HHS",
                "url": "https://headstart.gov/interactive-head-start-early-learning-outcomes-framework-ages-birth-five",
                "note": "Early life-science observation of plant growth stages and basic needs.",
            },
        ],
        "characterAnchor": (
            "Character continuity lock (NO human children, NO birds, NO squirrels, NO other animals): "
            "Pippa is ALWAYS a small cream lop-eared rabbit wearing a sage-green knit button cardigan; "
            "Bramble is ALWAYS a gentle warm cinnamon-brown bear with round ears and soft dark eyes (wearing no clothes and no scarf)."
        ),
        "voice": "Charon",
        "voiceInstructions": (
            "Speak in warm, wondrous, crystal-clear American English like a patient Montessori nature guide. "
            "Convey gentle amazement at how roots grow down and sprouts grow up toward the sun. Never switch languages."
        ),
        "musicRootHz": 293.66,  # D4 sunny garden folk
        "scenes": [
            {
                "imagePrompt": (
                    "A warm sunlit cottage garden where Pippa the small cream lop-eared rabbit in her sage-green knit cardigan and Bramble the gentle warm cinnamon-brown bear (no clothes, no scarf) "
                    "kneel happily beside a clean warm brown terracotta flower pot filled with dark garden soil and a small green watering can resting nearby in soft morning light. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Full-bleed watercolor scene with zero book borders and zero picture frames. "
                    "Warm morning sunlight filters through garden leaves swaying softly while Pippa and Bramble smile gently beside their terracotta pot. No text, no speech."
                ),
                "narration": "Today in the sunny garden, Pippa and Bramble tucked one tiny sunflower seed into warm brown soil. Let's peek inside!",
                "pauseAfter": 1.6,
            },
            {
                "imagePrompt": (
                    "Clean botanical watercolor cross-section view of rich dark brown soil inside a warm terracotta pot showing ONE plump striped sunflower seed "
                    "tucked snugly under the soil surface, while gentle silver raindrops fall softly onto the top of the soil from above (ZERO characters, ZERO roots yet). " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off stationary camera with zero zooming. "
                    "Gentle translucent water droplets patter softly onto the top of the dark garden soil and soak gently downward toward the single resting sunflower seed. No text, no speech."
                ),
                "narration": "Inside every little seed is a sleepy baby plant waiting to wake up! First, gentle water soaks into the soil to give it a drink.",
                "pauseAfter": 1.8,
            },
            {
                "imagePrompt": (
                    "Clean botanical watercolor cross-section view of rich dark brown soil inside the same terracotta pot showing the single sunflower seed gently split open: "
                    "delicate pale white roots growing DOWNWARD into the dark soil, and ONE tender tiny bright green sprout pushing UPWARD just above the soil surface into warm golden sunlight (ZERO characters). " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off stationary camera with zero zooming. "
                    "Warm golden sunbeams shimmer softly over the tiny green sprout peeking above the dark soil while the delicate pale roots stay clear underground. No text, no speech."
                ),
                "narration": "Look underground! Tiny pale roots reach DOWN to drink water, while a tender green sprout reaches UP toward the warm sun!",
                "pauseAfter": 2.0,
            },
            {
                "imagePrompt": (
                    "Clean warm watercolor view of the brown terracotta flower pot sitting on a sunny garden bench holding ONE sturdy tall green sunflower stem "
                    "with four lush broad green leaves spreading out toward golden morning sunbeams against a soft sunlit garden backdrop (no flower yet, ZERO characters). " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off completely stationary camera with zero zooming, zero book borders, and zero plants disappearing or shrinking. "
                    "The sturdy tall green sunflower stem and all four broad green leaves stay firmly rooted in the terracotta pot for the entire shot, swaying very subtly in warm golden sunbeams. No text, no speech."
                ),
                "narration": "With water from the roots and sunshine on its leaves, the little sprout grows taller and stronger into a leafy green stem!",
                "pauseAfter": 1.8,
            },
            {
                "imagePrompt": (
                    "Clean warm watercolor view of the same brown terracotta flower pot on the sunny garden bench now crowned with ONE big radiant golden-yellow sunflower "
                    "blooming wide open with a warm brown seeded center and green leaves basking in bright golden sunlight (ZERO characters). " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off gentle camera with zero zooming and zero book borders. "
                    "The big golden sunflower sways softly in warm sunlit air as golden light sparkles gently across its bright yellow petals. No text, no speech."
                ),
                "narration": "And then—a bright golden sunflower blooms wide open! And inside its warm brown center, brand-new seeds are already growing!",
                "pauseAfter": 2.0,
            },
            {
                "imagePrompt": (
                    "Warm sunlit cottage garden where Pippa the small cream lop-eared rabbit in her sage-green knit cardigan and Bramble the warm cinnamon-brown bear (no clothes, no scarf) "
                    "stand smiling proudly beside their terracotta pot with the tall blooming golden sunflower in soft golden afternoon light. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Full-bleed watercolor scene with zero book borders and zero picture frames. "
                    "The tall golden sunflower nods gently in the warm breeze while Pippa and Bramble smile and wave warmly in the sunny garden. No text, no speech."
                ),
                "narration": "Soil, water, and warm sunlight—that's how a tiny seed becomes a flower! Try sprouting a bean in a sunny window jar at home.",
                "pauseAfter": 1.5,
            },
        ],
    },
    {
        "id": "learn-science-03-following-shadows",
        "episodeCode": "LN03",
        "title": "Following Shadows — Light, Shade & Changing Shapes",
        "seriesTitle": "Storybox Learn · Nature & Early Science",
        "ageBand": "4-5",
        "contentType": "science-film",
        "topic": "science",
        "hook": "Discover why shadows always hide on the opposite side of the sun—and how they stretch long in the morning and shrink short at noon.",
        "synopsis": (
            "Out on a sunny meadow lawn, Pippa the rabbit and Bramble the bear notice how light makes shadows whenever something blocks the sun. "
            "Watching a single garden post from morning to noon to late afternoon, children ages 4–5 discover that shadows change length and direction "
            "as the sun moves across the sky."
        ),
        "learningGoal": (
            "Observe that shadows form when an object blocks light, always fall away from the light source, and grow long when the sun is low and short when the sun is high."
        ),
        "qualityRubric": (
            "Frame-audited start/mid/end of every scene: low left morning sun casting long shadow to the right in Scene 2, high noon sun casting short shadow near the base in Scene 3, "
            "low right afternoon sun casting long shadow to the left in Scene 4, matching ball & tree shadows in Scene 5, and consistent Pippa & Bramble character art."
        ),
        "standardsAlignments": [
            {
                "frameworkId": "head-start-elof",
                "frameworkName": "Head Start Early Learning Outcomes Framework: Ages Birth to Five",
                "code": "P-SCI 1–4",
                "description": "Observes light and shadow patterns in the outdoor environment and describes how shadows change with the position of the sun.",
                "sourceUrl": "https://headstart.gov/interactive-head-start-early-learning-outcomes-framework-ages-birth-five",
            },
            {
                "frameworkId": "naeyc-dap",
                "frameworkName": "NAEYC Developmentally Appropriate Practice",
                "code": "Outdoor Phenomenon-Based Science",
                "description": "Builds curiosity and spatial reasoning through direct outdoor observation of sunlight and shadow shapes.",
                "sourceUrl": "https://www.naeyc.org/resources/position-statements/dap/principles",
            },
        ],
        "parentGuide": {
            "whyItMatters": "Tracking how one simple garden post casts a long shadow, a short shadow, and then a long shadow on the opposite side builds concrete cause-and-effect reasoning about light and Earth's daily sun cycle.",
            "talkAbout": [
                "Point to the sun and the shadow together: 'Notice how the shadow ALWAYS hides on the opposite side of the sun!'",
                "Compare morning and noon: 'When the sun is low, the shadow stretches long. When the sun is high overhead, the shadow shrinks short!'",
                "Notice shadow shapes: a round ball makes a round shadow, and a tall tree makes a tall tree shadow.",
            ],
            "tryTogether": "Stand in the exact same sunny sidewalk spot in the morning and again near lunchtime, and trace your child's shadow with chalk (or mark its tip with a stone) to compare!",
        },
        "offlineCompanion": {
            "title": "Sunny Sidewalk Shadow Trace",
            "activity": (
                "Pick one sunny spot outside (or place a toy figurine on a sheet of paper by a sunny window). "
                "Trace the shadow in the morning, then come back to the exact same spot near noon and trace it again in a different color! "
                "Compare which shadow is longer, which is shorter, and which direction each one points."
            ),
            "materials": ["Sidewalk chalk (or 1 sheet of paper + 2 crayons)", "1 small toy figurine or cup", "A sunny outdoor spot or sunny windowsill"],
            "prompts": [
                "Where is the sun shining from right now—and which side is your shadow hiding on?",
                "How did your shadow change between morning and lunchtime?",
            ],
            "drawingPrompt": "Draw a sunny meadow post with a low golden sun on the left and a long cool shadow stretching out to the right.",
        },
        "sourceNotes": [
            {
                "title": "Head Start Early Learning Outcomes Framework — Scientific Reasoning (P-SCI)",
                "organization": "Office of Head Start, U.S. HHS",
                "url": "https://headstart.gov/interactive-head-start-early-learning-outcomes-framework-ages-birth-five",
                "note": "Cause-and-effect observation of sunlight, shadows, and daily sky patterns.",
            },
        ],
        "characterAnchor": (
            "Character continuity lock (NO human children, NO birds, NO dogs, NO other animals): "
            "Pippa is ALWAYS a small cream lop-eared rabbit wearing a sage-green knit button cardigan; "
            "Bramble is ALWAYS a gentle warm cinnamon-brown bear with round ears and soft dark eyes (wearing no clothes and no scarf)."
        ),
        "voice": "Charon",
        "voiceInstructions": (
            "Speak in warm, curious, crystal-clear American English like a gentle outdoor science storyteller. "
            "Emphasize spatial and comparison words clearly (opposite side, long shadow, short shadow) with unhurried pacing. Never switch languages."
        ),
        "musicRootHz": 329.63,  # E4 airy sunny meadow waltz
        "scenes": [
            {
                "imagePrompt": (
                    "A bright sunlit meadow footpath in clear golden morning light where Pippa the small cream lop-eared rabbit in her sage-green knit cardigan and Bramble the gentle warm cinnamon-brown bear (no clothes, no scarf) "
                    "stand looking curiously down at their own crisp dark cool shadows stretching neatly across the sunny dirt path beside them. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Full-bleed watercolor scene with zero book borders and zero picture frames. "
                    "Golden morning sunlight glows across the meadow path while Pippa and Bramble tilt their heads curiously looking at their crisp shadows on the ground. No text, no speech."
                ),
                "narration": "Out on the sunny meadow path, Pippa and Bramble noticed something following them everywhere—their shadows! Where do shadows come from?",
                "pauseAfter": 1.6,
            },
            {
                "imagePrompt": (
                    "Clean wide sunlit green meadow lawn with ONE simple upright brown wooden garden post standing straight in the center (ZERO characters, ZERO other posts): "
                    "a bright golden morning sun shines LOW in the sky on the FAR LEFT, casting ONE crisp, VERY LONG dark cool shadow from the wooden post stretching far across the grass to the RIGHT. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off completely stationary camera with zero panning, zero zooming, and zero shadow movement. "
                    "The low golden sun on the left glows warmly while blades of meadow grass sway gently around the wooden post and its very long shadow stretching right. No text, no speech."
                ),
                "narration": "A shadow appears whenever an object blocks the light! In the morning, the sun sits low on the left—so the shadow stretches LONG to the right!",
                "pauseAfter": 2.0,
            },
            {
                "imagePrompt": (
                    "Clean wide sunlit green meadow lawn with the EXACT SAME upright brown wooden garden post standing straight in the center (ZERO characters, ZERO other posts): "
                    "a bright warm midday sun shines HIGH directly overhead near the top center of the sky, casting ONE crisp, VERY SHORT small dark shadow tucked close around the base of the post. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off completely stationary camera with zero panning, zero zooming, and zero shadow movement. "
                    "The bright midday sun shines high overhead while meadow grass sways gently around the wooden post and its tiny short shadow tucked right at its base. No text, no speech."
                ),
                "narration": "By lunchtime, the sun climbs HIGH overhead! Look at the shadow now—it shrank into a tiny SHORT shadow right beside the post!",
                "pauseAfter": 2.0,
            },
            {
                "imagePrompt": (
                    "Clean wide sunlit green meadow lawn with the EXACT SAME upright brown wooden garden post standing straight in the center (ZERO characters, ZERO other posts): "
                    "a warm golden late-afternoon sun shines LOW in the sky on the FAR RIGHT, casting ONE crisp, VERY LONG dark cool shadow from the wooden post stretching far across the grass to the LEFT. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off completely stationary camera with zero panning, zero zooming, and zero shadow movement. "
                    "The warm late-afternoon sun glows low on the right while meadow grass sways gently around the wooden post and its very long shadow stretching far left. No text, no speech."
                ),
                "narration": "In late afternoon, the sun dips low on the right—so the shadow flips to the opposite side and stretches LONG to the left!",
                "pauseAfter": 2.0,
            },
            {
                "imagePrompt": (
                    "Clean sunlit meadow picnic view of a plain cream linen mat holding TWO simple toys side by side in bright clear diagonal sunlight from the left (ZERO characters, ZERO extra objects): "
                    "a smooth round red wooden ball on the left casting a crisp round dark shadow behind it, and a simple tall carved green wooden pine-tree toy on the right casting a crisp pointed tree-shaped dark shadow behind it. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Locked-off completely stationary camera with zero panning, zero zooming, and zero objects moving. "
                    "Warm sunlight glows steadily across the round red ball, the green wooden tree toy, and their crisp matching round and tree-shaped shadows on the cream mat. No text, no speech."
                ),
                "narration": "Shadows match the shape of what blocks the light! A round ball makes a round shadow, and a pointy tree makes a pointy shadow!",
                "pauseAfter": 2.0,
            },
            {
                "imagePrompt": (
                    "Warm golden late-afternoon meadow footpath where Pippa the small cream lop-eared rabbit in her sage-green knit cardigan and Bramble the warm cinnamon-brown bear (no clothes, no scarf) "
                    "wave happily with their arms up as their long playful shadows stretch across the sunny meadow path beside them. " + WATERCOLOR_STYLE
                ),
                "motionPrompt": (
                    "Full-bleed watercolor scene with zero book borders and zero picture frames. "
                    "Golden late-afternoon light shimmers over meadow grass while Pippa and Bramble wave warmly beside their long stretching shadows. No text, no speech."
                ),
                "narration": "Shadows always hide on the opposite side of the light! Step outside on a sunny day and trace your shadow in the morning and at noon.",
                "pauseAfter": 1.5,
            },
        ],
    },
]


def main() -> int:
    parser = argparse.ArgumentParser(description="Build Storybox Learn Nature & Early Science 1080p Veo 3.1 episodes.")
    parser.add_argument("episodes", nargs="*", help="Episode IDs to build (default: all).")
    parser.add_argument("--images-only", action="store_true", help="Only paint scene PNGs so they can be visually audited before Veo.")
    parser.add_argument("--scenes", default="", help="Comma-separated 1-based scene numbers to refresh (e.g. 2,5).")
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
                out_root=OUT_ROOT,
            )
        )
    if not args.images_only:
        print("\nSUMMARY:")
        for r in results:
            print(f" - {r['id']}: {r['runtimeLabel']} | {Path(r['finalVideo']).stat().st_size // 1024} KB | {r['finalVideo']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
