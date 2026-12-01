"""Make every site photo load fast: smaller copies, a tiny blurred preview and a version fingerprint.

Run after adding or changing anything in public/previews (tools/photos.py runs it for you):
  python3 tools/media.py

For each photo in public/previews it writes
  public/previews/<width>/<name>.webp for widths 600, 900, 1400 and 1800 (only when the photo is wider)
and public/media.json, which the site reads to choose the right size for each screen:
  {"/previews/<file>": {"v": <fingerprint>, "w": width, "h": height, "sizes": [600, 1200], "lqip": "data:image/webp;base64,…"}}
Videos only get a fingerprint. The fingerprint changes whenever the file changes, so browsers can
keep photos for a year and still fetch a replaced one at once. build.mjs refuses to build if
media.json is out of date.

Needs: pip install pillow
"""
import base64, hashlib, io, json, os
from PIL import Image

ROOT = os.path.join(os.path.dirname(__file__), '..', 'public')
PREVIEWS = os.path.join(ROOT, 'previews')
WIDTHS = (600, 900, 1400, 1800)


def fingerprint(path):
    with open(path, 'rb') as f: return hashlib.sha1(f.read()).hexdigest()[:10]


def webp_bytes(im, quality):
    out = io.BytesIO(); im.save(out, 'WEBP', quality=quality, method=6); return out.getvalue()


def main():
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
                with open(target, 'wb') as f: f.write(webp_bytes(small, 80))
                made += 1
            entry['sizes'].append(width)
        tiny = im.resize((16, max(1, round(h * 16 / w))), Image.LANCZOS)
        entry['lqip'] = 'data:image/webp;base64,' + base64.b64encode(webp_bytes(tiny, 45)).decode()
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
    main()
