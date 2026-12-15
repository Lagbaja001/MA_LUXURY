"""Put a small MA Luxury logo in two corners (top left, bottom right) of every site photo.

tools/media.py runs this for you, so a new or replaced photo in public/previews is marked before it goes live.
  python3 tools/watermark.py          mark photos that are not marked yet
  python3 tools/watermark.py --redo   mark everything again from the clean originals (after changing the look below)

The clean original of each photo is kept outside this repository, in "MA Luxury Media/Photos without logo".
tools/watermarked.json lists the fingerprint of each marked photo, so no photo is ever marked twice.

Needs: pip install pillow
"""
import argparse, hashlib, json, shutil
from pathlib import Path
from PIL import Image, ImageFilter

TOOLS = Path(__file__).resolve().parent
PREVIEWS = TOOLS.parent / 'public' / 'previews'
ORIGINALS = TOOLS.parent.parent / 'MA Luxury Media' / 'Photos without logo'
RECORD = TOOLS / 'watermarked.json'
HEIGHT = .085      # logo height, as a share of the photo's shorter side
MARGIN = .028      # gap to the photo's edges, same measure
OPACITY = .9


def fingerprint(path):
    return hashlib.sha1(path.read_bytes()).hexdigest()[:10]


def mark(photo, logo):
    photo = photo.convert('RGB')
    side = min(photo.size)
    height, margin = round(side * HEIGHT), round(side * MARGIN)
    logo = logo.resize((round(logo.width * height / logo.height), height), Image.LANCZOS)
    logo.putalpha(logo.getchannel('A').point(lambda a: int(a * OPACITY)))
    # A soft shadow keeps the gold readable on white walls and tiles.
    room = height // 2
    shadow = Image.new('L', (logo.width + 2 * room, height + 2 * room))
    shadow.paste(logo.getchannel('A'), (room, room))
    shadow = shadow.filter(ImageFilter.GaussianBlur(height * .03)).point(lambda a: min(255, int(a * 1.25)))
    for x, y in ((margin, margin), (photo.width - margin - logo.width, photo.height - margin - height)):
        photo.paste((0, 0, 0), (x - room, y - room), shadow)
        photo.paste(logo, (x, y), logo)
    return photo


def main(redo=False):
    try: record = json.loads(RECORD.read_text())
    except FileNotFoundError: record = {}
    logo = Image.open(TOOLS / 'watermark-logo.png').convert('RGBA')
    ORIGINALS.mkdir(parents=True, exist_ok=True)
    photos = sorted(p for p in PREVIEWS.iterdir() if p.is_file() and p.suffix.lower() in ('.webp', '.jpg', '.jpeg'))
    done = 0
    for path in photos:
        original = ORIGINALS / path.name
        if record.get(path.name) == fingerprint(path):
            if not redo: continue
            if not original.exists(): raise SystemExit(f'No clean original of {path.name} in {ORIGINALS}')
        else:
            shutil.copy2(path, original)
        with Image.open(original) as photo: marked = mark(photo, logo)
        if path.suffix.lower() == '.webp': marked.save(path, 'WEBP', quality=90, method=6)
        else: marked.save(path, 'JPEG', quality=92, optimize=True, progressive=True)
        record[path.name] = fingerprint(path)
        RECORD.write_text(json.dumps({p.name: record[p.name] for p in photos if p.name in record}, indent=0) + '\n')
        done += 1
    print(f'{done} photos marked, {len(photos)} in all')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--redo', action='store_true')
    main(parser.parse_args().redo)
