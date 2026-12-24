from PIL import Image, ImageDraw, ImageFont

W = 1280
H = 720
BG = (18, 22, 31)
ACCENT = (250, 194, 71)
INK = (18, 22, 31)
WHITE = (244, 246, 250)
MUTED = (176, 186, 204)
LINE = (42, 49, 66)
BLOB = (32, 40, 56)
BOLD = r"C:\Windows\Fonts\arialbd.ttf"
REG = r"C:\Windows\Fonts\arial.ttf"
GLUE = {
    "в", "во", "на", "с", "со", "к", "ко", "о", "об", "обо", "у", "от", "до",
    "из", "за", "по", "для", "и", "а", "но", "или", "да", "ни", "не", "при",
    "без", "над", "под", "про", "через",
}


def font(path: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(path, size)


def width(text: str, fnt: ImageFont.FreeTypeFont) -> float:
    return fnt.getlength(text)


def ellipsis(text: str, fnt: ImageFont.FreeTypeFont, max_w: float) -> str:
    if width(text, fnt) <= max_w:
        return text

    cut = text
    while cut and width(cut + "...", fnt) > max_w:
        cut = cut[:-1].rstrip()
    return cut + "..."


def wrap(text: str, fnt: ImageFont.FreeTypeFont, max_w: float) -> list[str]:
    words = text.split()
    lines: list[str] = []
    cur: list[str] = []

    for word in words:
        trial = " ".join(cur + [word])
        if not cur or width(trial, fnt) <= max_w:
            cur.append(word)
            continue
        if len(cur) > 1 and cur[-1].lower() in GLUE:
            moved = cur.pop()
            lines.append(" ".join(cur))
            cur = [moved, word]
        else:
            lines.append(" ".join(cur))
            cur = [word]
        if width(" ".join(cur), fnt) > max_w:
            lines.append(ellipsis(cur[0], fnt, max_w))
            cur = cur[1:]

    if cur:
        lines.append(" ".join(cur))

    fixed: list[str] = []
    i = 0
    while i < len(lines):
        parts = lines[i].split()
        if i < len(lines) - 1 and parts and parts[-1].lower() in GLUE and len(parts) > 1:
            glue = parts.pop()
            fixed.append(" ".join(parts))
            lines[i + 1] = glue + " " + lines[i + 1]
        else:
            fixed.append(lines[i])
        i += 1
    return fixed


def fit_title(text: str, max_w: float) -> tuple[ImageFont.FreeTypeFont, list[str]]:
    for size in (72, 52):
        fnt = font(BOLD, size)
        lines = wrap(text, fnt, max_w)
        if len(lines) <= 3:
            return fnt, lines

    fnt = font(BOLD, 52)
    lines = wrap(text, fnt, max_w)[:3]
    lines[2] = ellipsis(lines[2], fnt, max_w)
    return fnt, lines


def rounded(draw: ImageDraw.ImageDraw, box: tuple[int, int, int, int], r: int, fill: tuple[int, int, int]) -> None:
    draw.rounded_rectangle(box, radius=r, fill=fill)


def base() -> Image.Image:
    img = Image.new("RGB", (W, H), BG)
    draw = ImageDraw.Draw(img)
    draw.ellipse((1210, 40, 1670, 500), fill=BLOB)
    return img


def announce(title: str, meta: str, deadline: str) -> Image.Image:
    img = base()
    draw = ImageDraw.Draw(img)
    x = 80
    y = 80
    max_w = W - 160

    label = font(BOLD, 28)
    pad_x = 18
    pad_y = 10
    lw = int(width("ML / AI", label))
    lh = 28
    rounded(draw, (x, y, x + lw + pad_x * 2, y + lh + pad_y * 2), 14, ACCENT)
    draw.text((x + pad_x, y + pad_y - 2), "ML / AI", font=label, fill=INK)
    y += lh + pad_y * 2 + 32

    fnt, lines = fit_title(title, max_w)
    step = int(fnt.size * 1.15)
    for line in lines:
        draw.text((x, y), line, font=fnt, fill=WHITE)
        y += step

    y += 40
    draw.text((x, y), meta, font=font(REG, 40), fill=WHITE)

    if deadline:
        df = font(BOLD, 40)
        dw = int(width(deadline, df))
        dh = 40
        bx = 80
        by = H - 80 - dh - 28
        rounded(draw, (bx, by, bx + dw + 36, by + dh + 28), 16, ACCENT)
        draw.text((bx + 18, by + 10), deadline, font=df, fill=INK)

    return img


def chip_w(labels: list[str]) -> int:
    fnt = font(BOLD, 32)
    widest = max(width(s, fnt) for s in labels)
    return int(widest) + 36


def row_h() -> int:
    return 64


def digest(rows: list[tuple[str, str]], page: int, pages: int) -> Image.Image:
    img = base()
    draw = ImageDraw.Draw(img)
    x = 70
    y = 70

    draw.text((x, y), "Дедлайны", font=font(BOLD, 60), fill=WHITE)
    if pages > 1:
        mark = f"{page}/{pages}"
        mf = font(BOLD, 28)
        draw.text((W - 70 - width(mark, mf), y + 16), mark, font=mf, fill=MUTED)
    y += 68
    draw.text((x, y), "ML / AI  ·  ближайшие 3 недели", font=font(BOLD, 30), fill=ACCENT)
    y += 30 + 36

    labels = [d for d, _ in rows]
    cw = max(148, chip_w(labels))
    name_f = font(BOLD, 36)
    date_f = font(BOLD, 32)
    name_x = x + cw + 24
    name_w = W - 70 - name_x
    gap = 28
    block = row_h()

    for i, (date, name) in enumerate(rows):
        top = y
        rounded(draw, (x, top, x + cw, top + block), 14, ACCENT)
        dw = width(date, date_f)
        draw.text((x + (cw - dw) / 2, top + (block - 32) / 2 - 2), date, font=date_f, fill=INK)
        ny = top + (block - 36) / 2 - 2
        draw.text((name_x, ny), ellipsis(name, name_f, name_w), font=name_f, fill=WHITE)
        y += block
        if i < len(rows) - 1:
            mid = y + gap / 2
            draw.line((x, mid, W - 70, mid), fill=LINE, width=2)
            y += gap

    return img


def save(img: Image.Image, name: str) -> None:
    img.save(rf"C:\Users\matve\ml-schools\covers\{name}.png")


def main() -> None:
    save(announce(
        "Лето с AIRI",
        "13-27 июля 2027  ·  Усть-Лабинск",
        "Подать до 29 апреля",
    ), "announce-1")
    save(announce(
        "Летняя школа по машинному обучению",
        "30 августа - 3 сентября 2027  ·  Барселона",
        "Подать до 28 марта",
    ), "announce-2")
    save(announce(
        "Очень длинное название международной летней школы по машинному обучению и агентам для студентов и аспирантов",
        "26-30 июля 2027  ·  Пула или онлайн",
        "Подать до 15 декабря",
    ), "announce-3")
    save(announce(
        "Летняя школа по машинному обучению",
        "4-22 января 2027  ·  онлайн",
        "",
    ), "announce-4")

    schools = [
        ("28 мар", "M2L"),
        ("31 мар", "EEML"),
        ("1 апр", "Лето с AIRI"),
        ("5 апр", "SMILES"),
        ("15 апр", "ProbAI"),
        ("2 мая", "MLSS Tübingen"),
        ("12 мая", "Очень длинное название летней школы по машинному обучению и агентам которого нельзя переносить"),
        ("10 июн", "OxML"),
    ]
    packs = {
        "digest-1": schools[:1],
        "digest-4": schools[:4],
        "digest-5": schools[:5],
    }
    for name, rows in packs.items():
        save(digest(rows, 1, 1), name)

    pages = [schools[:5], schools[5:]]
    for i, rows in enumerate(pages, start=1):
        save(digest(rows, i, 2), f"digest-8-{i}")


if __name__ == "__main__":
    main()
