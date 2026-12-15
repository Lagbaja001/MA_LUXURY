"""Put a small MA Luxury logo in two corners (top left, bottom right) of every site photo and video.

tools/media.py runs this for you, so a new or replaced photo or video in public/previews is marked before it goes live.
  python3 tools/watermark.py          mark anything that is not marked yet
  python3 tools/watermark.py --redo   mark everything again from the clean originals (after changing the look below)

The clean originals are kept outside this repository, in "MA Luxury Media/Photos without logo" and
"MA Luxury Media/Videos without logo". tools/watermarked.json lists the fingerprint of each marked file,
so nothing is ever marked twice.

Needs: pip install pillow, and ffmpeg for videos
"""
import argparse, hashlib, json, os, shutil, subprocess, tempfile
from pathlib import Path
from PIL import Image, ImageFilter

TOOLS = Path(__file__).resolve().parent
PREVIEWS = TOOLS.parent / 'public' / 'previews'
MEDIA = TOOLS.parent.parent / 'MA Luxury Media'
ORIGINALS = MEDIA / 'Photos without logo'
VIDEO_ORIGINALS = MEDIA / 'Videos without logo'
RECORD = TOOLS / 'watermarked.json'
HEIGHT = .085      # logo height, as a share of the photo's shorter side
MARGIN = .028      # gap to the photo's edges, same measure
OPACITY = .9


def fingerprint(path):
    return hashlib.sha1(path.read_bytes()).hexdigest()[:10]


def marks(size, logo):
    """A see-through picture of this size with only the two logos on it."""
    width, height = size
    side = min(size)
    tall, margin = round(side * HEIGHT), round(side * MARGIN)
    logo = logo.resize((round(logo.width * tall / logo.height), tall), Image.LANCZOS)
    logo.putalpha(logo.getchannel('A').point(lambda a: int(a * OPACITY)))
    # A soft shadow keeps the gold readable on white walls and tiles.
    room = tall // 2
    shadow = Image.new('L', (logo.width + 2 * room, tall + 2 * room))
    shadow.paste(logo.getchannel('A'), (room, room))
    shadow = shadow.filter(ImageFilter.GaussianBlur(tall * .03)).point(lambda a: min(255, int(a * 1.25)))
    stamp = Image.new('RGBA', shadow.size)
    stamp.putalpha(shadow)
    stamp.alpha_composite(logo, (room, room))
    layer = Image.new('RGBA', size)
    for x, y in ((margin, margin), (width - margin - logo.width, height - margin - tall)):
        layer.paste(stamp, (x - room, y - room))
    return layer


def mark_photo(original, path, logo):
    with Image.open(original) as photo: marked = photo.convert('RGB')
    layer = marks(marked.size, logo)
    marked.paste(layer, (0, 0), layer)
    if path.suffix.lower() == '.webp': marked.save(path, 'WEBP', quality=90, method=6)
    else: marked.save(path, 'JPEG', quality=92, optimize=True, progressive=True)


def mark_video(original, path, logo):
    size = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height',
        '-of', 'csv=p=0:s=x', original], check=True, capture_output=True, text=True).stdout.strip()
    with tempfile.TemporaryDirectory() as temporary:
        layer, out = os.path.join(temporary, 'marks.png'), os.path.join(temporary, 'out.mp4')
        marks(tuple(map(int, size.split('x')[:2])), logo).save(layer)
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', original, '-i', layer, '-filter_complex',
            '[1:v]scale=out_color_matrix=bt709:out_range=tv,format=yuva420p[logo];[0:v][logo]overlay=format=yuv420,format=yuv420p[v]',
            '-map', '[v]', '-map', '0:a?', '-c:a', 'copy', '-c:v', 'libx264', '-preset', 'slow', '-crf', '25',
            '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-movflags', '+faststart', out], check=True)
        shutil.copyfile(out, path)


def main(redo=False):
    try: record = json.loads(RECORD.read_text())
    except FileNotFoundError: record = {}
    logo = Image.open(TOOLS / 'watermark-logo.png').convert('RGBA')
    files = sorted(p for p in PREVIEWS.iterdir() if p.is_file() and p.suffix.lower() in ('.webp', '.jpg', '.jpeg', '.mp4'))
    done = 0
    for path in files:
        video = path.suffix.lower() == '.mp4'
        folder = VIDEO_ORIGINALS if video else ORIGINALS
        original = folder / path.name
        if record.get(path.name) == fingerprint(path):
            if not redo: continue
            if not original.exists(): raise SystemExit(f'No clean original of {path.name} in {folder}')
        else:
            folder.mkdir(parents=True, exist_ok=True)
            shutil.copy2(path, original)
        (mark_video if video else mark_photo)(original, path, logo)
        record[path.name] = fingerprint(path)
        RECORD.write_text(json.dumps({p.name: record[p.name] for p in files if p.name in record}, indent=0) + '\n')
        done += 1
    print(f'{done} photos and videos marked, {len(files)} in all')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--redo', action='store_true')
    main(parser.parse_args().redo)
