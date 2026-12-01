"""Turn original apartment photos into sharp, light website images.

Usage (from the me-luxury folder):
  python3 tools/photos.py <room-id> <photo>[:<centre-y>] ...

  <photo>     path to an original photo (JPEG, or HEIC on macOS; HEIC is converted with `sips`)
  <centre-y>  optional vertical centre, in original pixels, for the wide desktop crop (default: middle)

The first photo becomes the listing photo (<room-id>.jpg). Every photo becomes a walk-through
scene (<room-id>-wide-N.webp for desktop, <room-id>-tall-N.webp for phones), and photos 2+
become gallery photos (<room-id>-photo-0N.webp). Then add the scenes to `walkScenes` in public/app.js.
Finally tools/media.py makes the phone/tablet-size copies and updates public/media.json.

Each photo is first straightened (tools/straighten.py: walls, door frames and wardrobes made truly
vertical, then cropped back to the original shape). Each image is then resized to its display size and deblurred on brightness only (Richardson-Lucy)
with three safeguards: a halo guard, an edge mask that leaves smooth walls and porcelain
untouched (no grain or banding), and stronger settings for softer originals. It is saved as
WebP, about half the size of an equivalent JPEG.

Needs: pip install opencv-python-headless pillow numpy
"""
import os, subprocess, sys, tempfile
import cv2, numpy as np
from PIL import Image, ImageOps
sys.path.insert(0, os.path.dirname(__file__))

OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'previews')
WIDE, TALL, GALLERY = (2400, 1600), (1800, 2400), (1200, 1600)


def gauss_psf(sigma):
    r = int(np.ceil(sigma * 3)); k = cv2.getGaussianKernel(2 * r + 1, sigma)
    return (k @ k.T).astype(np.float32)


def richardson_lucy(y, sigma, iters):
    psf = gauss_psf(sigma); flip = psf[::-1, ::-1]; est = y.copy()
    for _ in range(iters):
        conv = cv2.filter2D(est, -1, psf, borderType=cv2.BORDER_REFLECT)
        est = np.clip(est * cv2.filter2D(y / np.maximum(conv, 1e-4), -1, flip, borderType=cv2.BORDER_REFLECT), 0, 1)
    return est


def enhance(bgr, size, sigma, iters, amount, clarity=0.12, margin=0.012):
    img = cv2.resize(bgr, size, interpolation=cv2.INTER_AREA)
    ycc = cv2.cvtColor(img, cv2.COLOR_BGR2YCrCb).astype(np.float32) / 255
    base = ycc[..., 0].copy()
    # Edge mask: 1 on edges and texture, 0 on smooth surfaces, so flat areas keep their clean tone.
    g = cv2.GaussianBlur(base, (0, 0), 1.2)
    mag = cv2.magnitude(cv2.Sobel(g, cv2.CV_32F, 1, 0), cv2.Sobel(g, cv2.CV_32F, 0, 1))
    mask = cv2.GaussianBlur(np.clip((mag - 0.015) / 0.05, 0, 1), (0, 0), 1.5)
    y = cv2.bilateralFilter(base, 5, 0.03, 2)                 # calm sensor noise before deblurring
    k = np.ones((3, 3), np.uint8)
    lo, hi = cv2.erode(y, k) - margin, cv2.dilate(y, k) + margin
    y = richardson_lucy(y, sigma, iters)                       # recover detail lost to lens blur
    y = y + amount * (y - cv2.GaussianBlur(y, (0, 0), 1.0))    # fine edge crispness
    y = y + clarity * (y - cv2.GaussianBlur(y, (0, 0), 25))    # local contrast
    y = np.minimum(np.maximum(y, lo), hi)                      # halo guard
    ycc[..., 0] = np.clip(base + mask * (y - base), 0, 1)      # sharpen only where there is detail
    return cv2.cvtColor((ycc * 255 + .5).astype(np.uint8), cv2.COLOR_YCrCb2BGR)


def load(path):
    if path.lower().endswith('.heic'):
        tmp = os.path.join(tempfile.mkdtemp(), 'photo.jpg')
        subprocess.run(['sips', '-s', 'format', 'jpeg', '-s', 'formatOptions', '95', path, '--out', tmp], check=True, capture_output=True)
        path = tmp
    return np.asarray(ImageOps.exif_transpose(Image.open(path)).convert('RGB'))[:, :, ::-1].copy()


def sharpness(bgr):
    g = cv2.cvtColor(cv2.resize(bgr, (756, round(756 * bgr.shape[0] / bgr.shape[1])), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY)
    return cv2.Laplacian(g, cv2.CV_64F).var()


def save(bgr, name, quality):
    path = os.path.join(OUT, name); im = Image.fromarray(bgr[:, :, ::-1])
    if name.endswith('.webp'): im.save(path, 'WEBP', quality=quality, method=6)
    else: im.save(path, 'JPEG', quality=quality, optimize=True, progressive=True)
    print(f'  {name:32s} {bgr.shape[1]}x{bgr.shape[0]}  {os.path.getsize(path) // 1024} KB')


def main(room, specs):
    from straighten import measure, straighten
    for i, spec in enumerate(specs, 1):
        path, _, centre = spec.partition(':')
        im = load(path); h, w = im.shape[:2]; name = os.path.basename(path)
        m = measure(im)
        straight = lambda aspect, cy=None: straighten(im, aspect, cy, m=m)
        tall, info = straight(TALL[0] / TALL[1])
        if 'skipped' in info: print(f"{name}: not straightened ({info['skipped']})")
        else: print(f"{name}: straightened (tilt {info['roll']:+.1f} deg, walls leaning {info['lean']:.1f} deg; keeps {100 * info['kept']:.0f}% of the frame)")
        s = sharpness(tall)
        params = dict(sigma=1.2, iters=12, amount=.4) if s < 350 else dict(sigma=1.0, iters=8, amount=.3)
        print(f'{name}: sharpness {s:.0f} -> {"strong" if s < 350 else "gentle"} deblur')
        wide, _ = straight(WIDE[0] / WIDE[1], int(centre) if centre else h // 2)
        save(enhance(wide, WIDE, **params), f'{room}-wide-{i}.webp', 84)
        save(enhance(tall, TALL, **params), f'{room}-tall-{i}.webp', 84)
        gallery = enhance(tall, GALLERY, **params)
        save(gallery, f'{room}.jpg' if i == 1 else f'{room}-photo-{i:02d}.webp', 80 if i == 1 else 84)
    import media; media.main()   # smaller copies, previews and fingerprints for fast loading


if __name__ == '__main__':
    if len(sys.argv) < 3: sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2:])
