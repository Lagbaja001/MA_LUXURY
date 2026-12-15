"""Turn an apartment's photos into a short silent video, for apartments with no filmed video.

  /usr/bin/python3 tools/slideshow.py <room-id> <photo.webp> <photo.webp> ...

Photos are names in public/previews, in the order the apartment page shows them. It writes
public/previews/<room-id>.mp4 in the same format as the filmed clips: 720 × 1280, 30 frames a second,
H.264, no sound. A tall photo slowly pans across so the whole room is seen; a wide one sits on a
blurred copy of itself. Each photo fades into the next. Photos are taken from
the clean originals without the logo; run python3 tools/media.py afterwards, which puts the logo on the video.

Needs: Pillow (the macOS /usr/bin/python3 has it) and ffmpeg.
"""
import math, os, subprocess, sys
from PIL import Image, ImageFilter

PREVIEWS = os.path.join(os.path.dirname(__file__), '..', 'public', 'previews')
CLEAN = os.path.join(os.path.dirname(__file__), '..', '..', 'MA Luxury Media', 'Photos without logo')   # see tools/watermark.py
W, H, FPS = 720, 1280, 30
HOLD, FADE = 3.4, 0.6          # seconds each photo is on screen, and of each crossfade


def ease(t):
    return 0.5 - 0.5 * math.cos(math.pi * t)


def shot(path, index):
    """A function from 0..1 to a frame: a tall photo pans, a wide one sits on a blurred copy and slowly grows."""
    image = Image.open(path).convert('RGB')
    w, h = image.size
    if w / h <= 0.8:
        crop = h * W / H                                    # the 9:16 slice of the full height
        travel = w - crop
        start, end = (0, travel) if index % 2 == 0 else (travel, 0)
        def frame(t):
            zoom = 1 + 0.035 * t                            # a little depth as it moves
            cw, ch = crop / zoom, h / zoom
            x = start + (end - start) * ease(t) + (crop - cw) / 2
            y = (h - ch) / 2
            s = cw / W
            return image.transform((W, H), Image.AFFINE, (s, 0, x, 0, s, y), resample=Image.BICUBIC)
        return frame
    cover = image.resize((round(w * H / h), H), Image.LANCZOS)
    left = (cover.width - W) // 2
    back = cover.crop((left, 0, left + W, H)).filter(ImageFilter.GaussianBlur(28))
    back = Image.blend(back, Image.new('RGB', (W, H), (18, 16, 17)), 0.35)
    def frame(t):
        zoom = 1 + 0.05 * ease(t)
        fw = W * zoom
        fh = h * fw / w
        s = w / fw
        x, y = (W - fw) / 2, (H - fh) / 2
        picture = image.transform((W, H), Image.AFFINE, (s, 0, -x * s, 0, s, -y * s), resample=Image.BICUBIC)
        mask = Image.new('L', (W, H), 0)
        mask.paste(255, (max(0, round(x)), max(0, round(y)), min(W, round(x + fw)), min(H, round(y + fh))))
        return Image.composite(picture, back, mask)
    return frame


def main(room, names):
    missing = [name for name in names if not os.path.exists(os.path.join(CLEAN, name))]
    if missing: sys.exit(f'No clean original of {", ".join(missing)}. Run python3 tools/media.py first.')
    shots = [shot(os.path.join(CLEAN, name), i) for i, name in enumerate(names)]
    out = os.path.join(PREVIEWS, room + '.mp4')
    encoder = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-',
        '-c:v', 'libx264', '-preset', 'slow', '-crf', '28', '-pix_fmt', 'yuv420p', '-color_primaries', 'bt709', '-color_trc', 'bt709',
        '-colorspace', 'bt709', '-movflags', '+faststart', '-an', out], stdin=subprocess.PIPE)
    span = HOLD + FADE                                       # each photo moves through its own hold and both fades
    step = round(HOLD * FPS)
    total = step * len(shots) + round(FADE * FPS)
    for n in range(total):
        now = n / FPS
        i = min(int(now // HOLD), len(shots) - 1)
        t = min(1, (now - i * HOLD) / span)
        frame = shots[i](t)
        into = now - (i + 1) * HOLD + FADE                   # the next photo fades in over the end of this one
        if i + 1 < len(shots) and into > 0:
            frame = Image.blend(frame, shots[i + 1](into / span), ease(min(1, into / FADE)))
        encoder.stdin.write(frame.tobytes())
    encoder.stdin.close()
    if encoder.wait(): sys.exit('ffmpeg failed')
    print(f'{room}.mp4: {len(names)} photos, {total / FPS:.1f} s, {os.path.getsize(out) // 1024} KB')


if __name__ == '__main__':
    if len(sys.argv) < 3: sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2:])
