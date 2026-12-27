"""Reproduce the offline procedural art used by the internal home-print proof."""

import random
from pathlib import Path

from PIL import Image, ImageChops, ImageColor, ImageDraw, ImageFilter


OUTPUT = Path(__file__).resolve().parents[1] / "data" / "synthetic_fixtures"
PAPER = "#f9f2df"


class Wash:
    def __init__(self, seed, wide, paper=PAPER):
        self.rng = random.Random(seed)
        self.wide = wide
        self.image = Image.new("RGB", (1536, 864) if wide else (1152, 864), paper)
        self.s = self.image.width / 1000
        self.h = self.image.height / self.s
        self.draw = ImageDraw.Draw(self.image, "RGBA")

    def ink(self, color, opacity):
        return (*ImageColor.getrgb(color), opacity)

    def oval(self, x, y, rx, ry, color, opacity=255):
        self.draw.ellipse(tuple(round(v * self.s) for v in (x-rx, y-ry, x+rx, y+ry)),
                          fill=self.ink(color, opacity))

    def polygon(self, points, color, opacity=255):
        self.draw.polygon([(round(x*self.s), round(y*self.s)) for x, y in points],
                          fill=self.ink(color, opacity))

    def line(self, points, color, width=2, opacity=255):
        self.draw.line([(round(x*self.s), round(y*self.s)) for x, y in points],
                       fill=self.ink(color, opacity), width=max(1, round(width*self.s)), joint="curve")

    def pool(self, x, y, rx, ry, color, opacity=30):
        self.oval(x, y, rx, ry, color, opacity)
        for _ in range(22):
            self.oval(x + self.rng.gauss(0, rx / 4), y + self.rng.gauss(0, ry / 4),
                      rx * self.rng.uniform(.18, .65), ry * self.rng.uniform(.18, .65),
                      color, max(3, opacity // 8))

    def haze(self):
        self.image = self.image.filter(ImageFilter.GaussianBlur(9))
        self.draw = ImageDraw.Draw(self.image, "RGBA")

    def tree(self, x, y, size, bark, leaf):
        self.polygon([(x-19*size, y), (x-8*size, y-180*size), (x+9*size, y-258*size),
                      (x+14*size, y-135*size), (x+23*size, y)], bark, 190)
        for direction in (-1, 1):
            self.line([(x, y-109*size), (x+direction*28*size, y-164*size),
                       (x+direction*68*size, y-206*size)], bark, 8*size, 165)
        for _ in range(65):
            dx, dy = self.rng.gauss(0, 61), self.rng.gauss(-213, 41)
            radius = self.rng.uniform(12, 48)*size
            self.oval(x+dx*size, y+dy*size, radius, radius*.65, leaf, self.rng.randrange(13, 42))

    def blades(self, y, color, count=190, bloom=None):
        for _ in range(count):
            x = self.rng.uniform(0, 1000)
            root = self.rng.uniform(y, self.h)
            height = self.rng.uniform(4, 30)
            tilt = self.rng.uniform(-9, 9)
            self.line([(x, root), (x+tilt, root-height)], color, 1.4, 140)
            if bloom and self.rng.random() < .22:
                self.oval(x+tilt, root-height, 4.5, 3, bloom, 200)

    def pippa(self, x, y, size, seated=False):
        def points(*coords):
            return [(x+a*size, y+b*size) for a, b in coords]

        def oval(a, b, rx, ry, color, opacity=255):
            self.oval(x+a*size, y+b*size, rx*size, ry*size, color, opacity)

        if not seated:
            self.line(points((-12,-30),(-15,-8)), "#775854", 10*size)
            self.line(points((12,-29),(16,-8)), "#775854", 10*size)
            oval(-16, -5, 13, 7, "#a24739")
            oval(18, -5, 13, 7, "#a24739")
        self.polygon(points((-29,-29),(-18,-56),(-16,-82),(15,-81),(23,-52),
                            (32,-29),(10,-22),(-16,-23)), "#657c72")
        self.line(points((12,-75),(30,-57),(44,-62)), "#657c72", 12*size)
        oval(44, -62, 6, 6, "#cf9873")
        self.line(points((-13,-78),(11,-42)), "#c49b65", 3*size)
        oval(13, -39, 12, 9, "#a96d45")
        oval(-6, -101, 23, 22, "#725449")
        oval(3, -100, 19, 20, "#d1a07f")
        oval(15, -98, 2.1, 2.1, "#433933")
        oval(12, -91, 4.7, 2.5, "#be795d", 150)
        oval(-5, -116, 24, 17, "#b47a35")
        oval(-14, -132, 7, 7, "#c99551")
        self.line(points((-26,-112),(-7,-108),(19,-111)), "#95632c", 4*size, 190)

    def bramble(self, x, y, size, curled=False):
        def oval(a, b, rx, ry, color, opacity=255):
            self.oval(x+a*size, y+b*size, rx*size, ry*size, color, opacity)
        self.line([(x-16*size, y-14*size), (x-30*size, y-25*size),
                   (x-31*size, y-32*size)], "#876650", 4*size)
        oval(0, -13, 22, 12, "#ba956f")
        oval(13, -20 if curled else -27, 13, 11, "#d7b98f")
        oval(5, -22 if curled else -27, 5, 10, "#89654b")
        oval(24, -18 if curled else -24, 4.5, 3, "#634e42")
        if not curled:
            oval(18, -31, 1.8, 1.8, "#493d34")
            oval(2, -4, 10, 4, "#997355")
            self.line([(x+2*size, y-21*size), (x+13*size, y-19*size)], "#ad5140", 2.5*size)

    def finish(self, scene):
        grain = bytes(round(self.rng.gauss(128, 2.2)) for _ in range(256))
        noise = Image.frombytes("L", self.image.size,
                               self.rng.randbytes(self.image.width * self.image.height).translate(grain))
        channels = [ImageChops.add(channel, noise, offset=-128) for channel in self.image.split()]
        paper = Image.merge("RGB", channels)
        if not self.wide:
            mask = Image.new("L", paper.size)
            ImageDraw.Draw(mask).ellipse((45, 65, paper.width - 45, paper.height - 65), fill=255)
            mask = mask.filter(ImageFilter.GaussianBlur(47))
            paper = Image.composite(paper, Image.new("RGB", paper.size, "white"), mask)
        paper.save(OUTPUT / f"{scene}.png", optimize=True)


def morning():
    a = Wash(1, False)
    a.pool(495, 390, 410, 260, "#ce955e", 82)
    a.pool(590, 320, 220, 150, "#f2cd79", 114)
    a.haze()
    a.polygon([(185,516),(789,512),(883,637),(117,648)], "#bc936a", 77)
    a.polygon([(541,205),(750,197),(752,390),(543,395)], "#b07d52", 152)
    a.polygon([(554,213),(737,209),(739,378),(556,382)], "#f5d99b")
    a.line([(639,208),(643,385)], "#b5966c", 5)
    a.line([(552,295),(740,291)], "#b5966c", 5)
    a.line([(536,390),(758,385)], "#936c48", 9)
    a.pool(643, 463, 131, 39, "#e9c576", 41)
    a.line([(235,344),(458,342)], "#a57250", 13, 150)
    for x, color in ((263,"#a77653"), (300,"#a78460"), (339,"#879680"), (401,"#b77056")):
        a.oval(x, 325, 14, 15, color, 190)
        a.line([(x-9,309),(x+9,308)], "#a48462", 3, 166)
    a.oval(414, 550, 112, 15, "#9c755e", 62)
    a.oval(403, 469, 101, 19, "#a5754d")
    a.line([(343,475),(327,548)], "#996a47", 13)
    a.line([(465,475),(484,546)], "#996a47", 13)
    a.oval(392, 447, 37, 12, "#b66b50")
    a.oval(392, 441, 35, 7, "#edcc9a")
    a.oval(458, 447, 13, 7, "#ce995a")
    a.pippa(590, 548, 1.32)
    a.bramble(691, 550, 1.23)
    a.finish("s1-morning-kitchen")


def rain():
    a = Wash(2, True, "#d6ded1")
    a.pool(494, 236, 336, 175, "#e6e5c6", 180)
    a.pool(870, 293, 291, 299, "#456b61", 126)
    a.pool(100, 162, 279, 271, "#62877d", 152)
    a.haze()
    for x,y,s in [(90,403,1.62),(264,342,1.12),(775,339,1.08),(943,412,1.66)]:
        a.tree(x,y,s,"#49665d","#53776c")
    a.polygon([(0,408),(283,355),(465,404),(644,397),(851,359),(1000,398),
               (1000,563),(0,563)], "#759080", 177)
    a.pool(552, 462, 271, 80, "#9bbbc0", 205)
    for _ in range(61):
        x,y=a.rng.uniform(275,817),a.rng.uniform(398,528)
        a.line([(x,y),(x+a.rng.uniform(9,43),y-1)], "#d5ddd0", 1.8, 115)
    a.pippa(414, 432, 1.02, seated=True)
    a.bramble(346, 434, .93)
    a.polygon([(535,449),(583,447),(570,463),(549,465)], "#b57850")
    a.polygon([(546,448),(557,433),(572,448)], "#f0dc9e")
    a.blades(461,"#4f7565",163)
    for _ in range(193):
        x,y=a.rng.uniform(0,1000),a.rng.uniform(1,543)
        a.line([(x,y),(x-5,y+13)], "#e6ede2", 1.1, 79)
    a.finish("s2-rainy-forest")


def meadow():
    a = Wash(3, True, "#f6ecd4")
    a.pool(625, 144, 382, 186, "#e8bd68", 105)
    a.pool(272, 116, 287, 131, "#aec6bf", 86)
    a.pool(790, 215, 326, 120, "#f4d889", 150)
    a.haze()
    a.polygon([(0,312),(153,276),(291,284),(446,320),(633,266),(817,272),
               (1000,325),(1000,563),(0,563)], "#bcbb79", 184)
    a.pool(634, 458, 470, 102, "#d5a651", 87)
    a.pool(167, 429, 254, 117, "#789173", 83)
    a.tree(804, 329, .83, "#8f7855", "#8b9a66")
    a.tree(870, 338, .67, "#8f7855", "#8b9a66")
    a.oval(449, 463, 64, 9, "#887f56", 48)
    a.oval(575, 465, 38, 8, "#887f56", 48)
    a.pippa(438, 462, 1.18)
    a.bramble(566, 465, 1.15)
    a.blades(403,"#7b875d",235,"#f0db96")
    for x,y in [(195,438),(245,473),(712,423),(775,482),(118,509)]:
        a.line([(x,y+36),(x-4,y)], "#7a8a62", 2, 151)
        for _ in range(15):
            a.oval(x-4+a.rng.gauss(0,5),y+a.rng.gauss(0,4),2.1,1.4,"#f5ebcd",175)
    a.finish("s3-sunlit-meadow")


def treehouse():
    a = Wash(4, False)
    a.pool(505, 397, 431, 289, "#a1ae87", 101)
    a.pool(380, 278, 199, 142, "#efd492", 92)
    a.haze()
    a.tree(589, 597, 1.77, "#79664e", "#7d9064")
    a.tree(275, 566, .92, "#9b9876", "#a0ae7c")
    a.polygon([(433,296),(659,290),(655,391),(442,397)], "#b78a56")
    a.polygon([(412,300),(538,235),(680,294),(666,307),(538,252),(429,314)], "#82684f")
    for y in range(322,392,17):
        a.line([(448,y),(651,y-6)], "#987048", 2, 176)
    a.polygon([(549,317),(602,316),(603,376),(550,380)], "#e1c27e")
    a.line([(575,317),(577,377)], "#a98d60", 4)
    a.line([(430,392),(678,386)], "#866745", 13)
    for x in (467, 517):
        a.line([(x,391),(x-24,567)], "#916c48", 5)
    for y in range(411,568,23):
        x=466-(y-391)*.135
        a.line([(x,y),(x+50,y-1)], "#ac875d", 6)
    a.pool(486, 589, 234, 42, "#8a9468", 63)
    a.pippa(490, 388, .65)
    a.bramble(624, 385, .70)
    a.finish("s4-treehouse")


def twilight():
    a = Wash(5, True, "#a5b2c0")
    a.pool(830, 167, 534, 286, "#66758f", 174)
    a.pool(210, 232, 319, 184, "#d2aca1", 81)
    a.haze()
    a.oval(770, 85, 24, 23, "#eadab2", 215)
    a.polygon([(0,318),(127,286),(250,294),(386,325),(559,302),(717,289),
               (857,319),(1000,280),(1000,563),(0,563)], "#6e8191")
    for x,y,s in [(49,393,1.73),(146,360,1.14),(862,350,1.18),(987,400,1.66)]:
        a.tree(x,y,s,"#586271","#5d707c")
    a.pool(520, 467, 227, 94, "#748895", 158)
    a.polygon([(390,538),(503,439),(612,429),(702,563),(381,563)], "#a69f87", 130)
    a.pippa(511, 481, 1.14)
    a.bramble(601, 487, 1.05)
    a.pool(567, 409, 101, 78, "#edc575", 47)
    a.pool(567, 409, 49, 40, "#f6d78b", 77)
    a.line([(558,414),(559,396),(571,392),(578,409)], "#957b60", 2.7)
    a.polygon([(558,408),(579,407),(576,435),(560,435)], "#f8dc91")
    a.line([(559,435),(578,435)], "#926c4e", 4)
    for _ in range(63):
        x,y=a.rng.uniform(120,910),a.rng.uniform(329,531)
        a.oval(x,y,2.2,1.7,"#ecd38c",a.rng.randrange(79,171))
    a.blades(504,"#626e6e",126)
    a.finish("s5-twilight-lantern")


def bedtime():
    a = Wash(6, False)
    a.pool(497, 394, 410, 260, "#b79b86", 93)
    a.pool(667, 303, 205, 158, "#9294a0", 121)
    a.pool(369, 417, 171, 119, "#edbd76", 92)
    a.haze()
    a.polygon([(549,202),(735,209),(732,391),(545,384)], "#937664")
    a.polygon([(559,214),(725,219),(722,377),(556,375)], "#8490a1")
    a.oval(679, 257, 22, 21, "#e5d3aa")
    a.oval(690, 248, 19, 17, "#8490a1")
    for x,y in ((582,251),(619,272),(702,304),(590,344),(663,326)):
        a.oval(x,y,2,2,"#f4e1b8",224)
    a.line([(636,214),(633,378)], "#ae9580", 5)
    a.line([(554,297),(728,301)], "#ae9580", 5)
    a.oval(496, 568, 262, 23, "#907a73", 68)
    a.line([(302,410),(300,554),(718,555),(717,477)], "#946e57", 13)
    a.oval(387, 447, 86, 35, "#f3deba")
    a.pippa(425, 508, 1.05, seated=True)
    a.polygon([(461,458),(495,459),(517,442),(524,469),(494,483),(468,481)], "#e8cda2")
    a.line([(495,459),(494,483)], "#a78064", 2)
    a.polygon([(309,496),(471,482),(575,500),(718,488),(711,545),(312,542)], "#9ba696")
    for i,color in enumerate(("#c69986","#cbbc99","#a89ba4","#d1b790","#b48779","#a2a594")):
        x = 315 + i*64
        a.polygon([(x,514),(x+55,510),(x+60,539),(x+2,538)], color, 195)
    a.bramble(608, 523, 1.23, curled=True)
    a.finish("s6-bedtime-story")


if __name__ == "__main__":
    for draw in (morning, rain, meadow, treehouse, twilight, bedtime):
        draw()
