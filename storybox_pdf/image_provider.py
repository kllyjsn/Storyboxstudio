import io
from abc import ABC, abstractmethod
from dataclasses import dataclass
from functools import lru_cache
from hashlib import sha256
from pathlib import Path
from random import Random
from types import MappingProxyType

from PIL import Image, ImageChops, ImageCms, UnidentifiedImageError


FIXTURE_DIR = Path(__file__).resolve().parents[1] / "data" / "synthetic_fixtures"
ALLOWED_SYNTHETIC_SCENES = MappingProxyType({
    scene_id: FIXTURE_DIR / f"{scene_id}.png"
    for scene_id in (
        "s1-morning-kitchen",
        "s2-rainy-forest",
        "s3-sunlit-meadow",
        "s4-treehouse",
        "s5-twilight-lantern",
        "s6-bedtime-story",
    )
})
SCENE_IDS = tuple(ALLOWED_SYNTHETIC_SCENES)
UPSCALE_SETTINGS = "Pillow offline 2x Lanczos + deterministic fine paper grain"
IMAGE_FORMATS = {"image/png": "PNG", "image/jpeg": "JPEG", "image/webp": "WEBP"}


@lru_cache(maxsize=1)
def srgb_profile() -> bytes:
    return ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()


def detect_image_mime(raw_bytes: bytes) -> str:
    if raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if raw_bytes.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if raw_bytes.startswith(b"RIFF") and raw_bytes[8:12] == b"WEBP":
        return "image/webp"
    raise ValueError("Unsupported fixture image signature.")


def decode_fixture(raw_bytes: bytes, mime: str) -> Image.Image:
    try:
        with Image.open(io.BytesIO(raw_bytes), formats=[IMAGE_FORMATS[mime]]) as source:
            source.verify()
        with Image.open(io.BytesIO(raw_bytes), formats=[IMAGE_FORMATS[mime]]) as source:
            source.load()
            source_profile = source.info.get("icc_profile")
            if source_profile:
                return ImageCms.profileToProfile(
                    source, io.BytesIO(source_profile), io.BytesIO(srgb_profile()), outputMode="RGB"
                )
            return source.convert("RGB")
    except (UnidentifiedImageError, OSError, SyntaxError, ImageCms.PyCMSError) as exc:
        raise ValueError("Fixture image is corrupt or not a supported RGB source.") from exc


@dataclass(frozen=True)
class SceneImage:
    image: Image.Image
    source_size: tuple[int, int]
    source_mime: str
    upscale_settings: str


class ImageProvider(ABC):
    @abstractmethod
    def get_scene_image(self, scene_id: str) -> SceneImage:
        """Return a color-managed print derivative for an approved scene ID."""


class SyntheticFixtureImageProvider(ImageProvider):
    """Snapshot fixture bytes for one proof request or local build."""

    def __init__(self):
        self._raw_fixtures: dict[str, bytes] = {}

    def _read_fixture(self, scene_id: str) -> bytes:
        if not isinstance(scene_id, str) or scene_id not in ALLOWED_SYNTHETIC_SCENES:
            raise ValueError("Only allowlisted synthetic scene IDs are accepted.")
        if scene_id not in self._raw_fixtures:
            path = ALLOWED_SYNTHETIC_SCENES[scene_id].resolve()
            if path.parent != FIXTURE_DIR.resolve():
                raise ValueError("Fixture must resolve inside the synthetic fixture directory.")
            self._raw_fixtures[scene_id] = path.read_bytes()
        return self._raw_fixtures[scene_id]

    def fixture_sha256(self, scene_id: str) -> str:
        return sha256(self._read_fixture(scene_id)).hexdigest()

    def get_scene_image(self, scene_id: str) -> SceneImage:
        raw_bytes = self._read_fixture(scene_id)
        mime = detect_image_mime(raw_bytes)
        source = decode_fixture(raw_bytes, mime)
        try:
            scaled = source.resize((source.width * 2, source.height * 2), Image.Resampling.LANCZOS)
            # Restore subtle high-frequency paper tooth lost to interpolation.
            rng = Random("storybox proof paper")
            grain = bytes(round(rng.gauss(128, 1.6)) for _ in range(256))
            noise = Image.frombytes("L", scaled.size, rng.randbytes(scaled.width * scaled.height).translate(grain))
            channels = [ImageChops.add(channel, noise, offset=-128) for channel in scaled.split()]
            result = Image.merge("RGB", channels)
            result.info["icc_profile"] = srgb_profile()
            return SceneImage(result, source.size, mime, UPSCALE_SETTINGS)
        finally:
            source.close()
