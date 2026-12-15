"""Make every site photo load fast: responsive copies and a version fingerprint.

Run after adding or changing anything in public/previews (tools/photos.py runs it for you):
  python3 tools/media.py

To prepare new originals without cropping, stretching, or zooming:
  python3 tools/media.py --full-frame name.webp=/path/to/photo.jpg ...

First tools/watermark.py puts the small MA Luxury logo on any photo or video that does not have it yet.
Then, for each photo in public/previews, it writes
  public/previews/<width>/<name>.webp for widths 600, 900, 1400 and 1800 (only when the photo is wider)
and public/media.json, which the site reads to choose the right size for each screen:
  {"/previews/<file>": {"v": <fingerprint>, "w": width, "h": height, "sizes": [600, 1200]}}
Videos only get a fingerprint. The fingerprint changes whenever the file changes, so browsers can
keep photos for a year and still fetch a replaced one at once. build.mjs refuses to build if
media.json is out of date.

Needs: pip install pillow
"""
import argparse, hashlib, io, json, os, subprocess, tempfile
from pathlib import Path
from PIL import Image, ImageCms, ImageFilter, ImageOps

ROOT = os.path.join(os.path.dirname(__file__), '..', 'public')
PREVIEWS = os.path.join(ROOT, 'previews')
WIDTHS = (600, 900, 1400, 1800)


def fingerprint(path):
    with open(path, 'rb') as f: return hashlib.sha1(f.read()).hexdigest()[:10]


def webp_bytes(im, quality):
    out = io.BytesIO(); im.save(out, 'WEBP', quality=quality, method=6); return out.getvalue()


def prepare_full_frame(spec):
    name, delimiter, source = spec.partition('=')
    if not delimiter or Path(name).name != name or not name.endswith('.webp'):
        raise ValueError('Use name.webp=/path/to/photo for each original')
    with tempfile.TemporaryDirectory() as temporary:
        if Path(source).suffix.lower() in ('.heic', '.heif'):
            decoded = str(Path(temporary) / 'original.png')
            subprocess.run(['sips', '-s', 'format', 'png', source, '--out', decoded], check=True, capture_output=True)
            source = decoded
        with Image.open(source) as original:
            image = ImageOps.exif_transpose(original).convert('RGB')
            if profile := original.info.get('icc_profile'):
                image = ImageCms.profileToProfile(image, io.BytesIO(profile), ImageCms.createProfile('sRGB'))
        image.thumbnail((2400, 2400), Image.Resampling.LANCZOS)
        # Sharpen edges in the luminance channel to preserve the original framing and colours.
        lightness, blue_difference, red_difference = image.convert('YCbCr').split()
        lightness = lightness.filter(ImageFilter.UnsharpMask(radius=1.1, percent=110, threshold=3))
        image = Image.merge('YCbCr', (lightness, blue_difference, red_difference)).convert('RGB')
        image.save(os.path.join(PREVIEWS, name), 'WEBP', quality=91, method=6)
        print(f'{name}: {image.width} × {image.height}')


def main():
    import watermark; watermark.main()   # small MA Luxury logo on any photo or video that does not have it yet
    manifest, made = {}, 0
    try: previous = json.load(open(os.path.join(ROOT, 'media.json')))
    except (OSError, ValueError): previous = {}
    wanted = {width: set() for width in WIDTHS}
    for name in sorted(os.listdir(PREVIEWS)):
        path = os.path.join(PREVIEWS, name)
        if not os.path.isfile(path): continue
        ext = name.rsplit('.', 1)[-1].lower()
        if ext == 'mp4':
            manifest['/previews/' + name] = {'v': fingerprint(path)}; continue
        if ext not in ('jpg', 'jpeg', 'webp'): continue
        v = fingerprint(path)
        im = Image.open(path).convert('RGB'); w, h = im.size
        entry = {'v': v, 'w': w, 'h': h, 'sizes': []}
        stem = name.rsplit('.', 1)[0] + '.webp'
        for width in WIDTHS:
            if w < width * 1.15: continue
            folder = os.path.join(PREVIEWS, str(width)); os.makedirs(folder, exist_ok=True)
            target = os.path.join(folder, stem); wanted[width].add(stem)
            if not (os.path.exists(target) and previous.get('/previews/' + name, {}).get('v') == v):
                small = im.resize((width, round(h * width / w)), Image.LANCZOS)
                with open(target, 'wb') as f: f.write(webp_bytes(small, 86))
                made += 1
            entry['sizes'].append(width)
        manifest['/previews/' + name] = entry
    # Remove copies of photos that no longer exist.
    for width in WIDTHS:
        folder = os.path.join(PREVIEWS, str(width))
        if not os.path.isdir(folder): continue
        for name in os.listdir(folder):
            if name not in wanted[width]: os.remove(os.path.join(folder, name))
    with open(os.path.join(ROOT, 'media.json'), 'w') as f: json.dump(manifest, f, separators=(',', ':'))
    size = os.path.getsize(os.path.join(ROOT, 'media.json'))
    print(f'{len(manifest)} files in media.json ({size // 1024} KB), {made} smaller copies made')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--full-frame', nargs='+', metavar='NAME=SOURCE')
    args = parser.parse_args()
    for spec in args.full_frame or []:
        prepare_full_frame(spec)
    main()
