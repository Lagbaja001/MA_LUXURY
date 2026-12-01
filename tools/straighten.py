"""Straighten interior photos: make vertical lines (door frames, wall corners, wardrobes) truly vertical.

Two faults are fixed together:
  - roll:      the phone was tilted sideways, so the whole picture leans
  - keystone:  the phone was tipped up or down, so walls lean in or out towards the top

Near-vertical line segments are found, their common vanishing point is estimated (robustly, so
diagonal furniture lines are ignored), and a homography sends that point to infinity straight up.
The result is cropped to the largest rectangle of the original shape that holds no blank corners.

  python3 tools/straighten.py <photo> ...      # report the tilt of each photo, change nothing
"""
import sys
import cv2, numpy as np

MAX_DEV = np.radians(20)      # segments within 20 degrees of vertical count as "verticals"


def vertical_segments(bgr):
    scale = 1200 / max(bgr.shape[:2])
    g = cv2.cvtColor(cv2.resize(bgr, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY)
    segs = cv2.createLineSegmentDetector().detect(g)[0]
    if segs is None: return np.zeros((0, 4)), scale
    segs = segs.reshape(-1, 4) / scale
    dx, dy = segs[:, 2] - segs[:, 0], segs[:, 3] - segs[:, 1]
    length = np.hypot(dx, dy)
    dev = np.abs(np.arctan2(np.abs(dx), np.abs(dy)))
    keep = (dev < MAX_DEV) & (length > 0.06 * bgr.shape[0])
    return segs[keep], scale


def vanishing_point(segs, centre):
    """Weighted least-squares vanishing point with RANSAC, in homogeneous coordinates around the centre."""
    p1 = np.c_[segs[:, :2] - centre, np.ones(len(segs))]
    p2 = np.c_[segs[:, 2:] - centre, np.ones(len(segs))]
    lines = np.cross(p1, p2)
    lines /= np.linalg.norm(lines[:, :2], axis=1, keepdims=True)
    w = np.hypot(*(segs[:, 2:] - segs[:, :2]).T)
    mid = (p1 + p2) / 2

    def fit(idx):
        L = lines[idx] * np.sqrt(w[idx])[:, None]
        v = np.linalg.svd(L)[2][-1]
        return v / np.linalg.norm(v)

    def angular_error(v):
        # angle between each segment and the direction from its midpoint towards v
        d = v[:2] - mid[:, :2] * v[2]
        seg_dir = (p2 - p1)[:, :2]
        cos = np.abs((d * seg_dir).sum(1)) / (np.linalg.norm(d, axis=1) * np.linalg.norm(seg_dir, axis=1) + 1e-9)
        return np.degrees(np.arccos(np.clip(cos, 0, 1)))

    rng = np.random.default_rng(0); best, best_score = None, -1
    for _ in range(400):
        idx = rng.choice(len(segs), 2, replace=False, p=w / w.sum())
        v = fit(idx); inl = angular_error(v) < 0.7
        score = w[inl].sum()
        if score > best_score: best, best_score = inl, score
    v = fit(np.where(best)[0])
    inl = angular_error(v) < 0.7
    return fit(np.where(inl)[0]), inl


def homography(v, centre, keystone=1.0):
    """Rotate the vanishing point onto the vertical axis, then push it to infinity."""
    vx, vy, vw = v
    if vy * 1 < 0: vx, vy, vw = -vx, -vy, -vw            # keep the point "below or above" consistently
    roll = np.arctan2(vx, vy)                             # angle of the vanishing direction from vertical
    c, s = np.cos(roll), np.sin(roll)
    R = np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])
    vy2 = s * vx + c * vy
    P = np.array([[1, 0, 0], [0, 1, 0], [0, -keystone * vw / vy2, 1]])
    T = np.array([[1, 0, -centre[0]], [0, 1, -centre[1]], [0, 0, 1]])
    return np.linalg.inv(T) @ P @ R @ T, np.degrees(roll), vw / vy2


def inscribed(H, w, h, aspect, centre_y=None, drift=0.25, drift_y=None):
    """Largest axis-aligned rectangle with the given aspect inside the warped image.

    The rectangle may slide away from its starting centre (by up to `drift` of the frame) towards
    the side with more picture, which keeps far more of the room than a centred crop. With
    `centre_y` (in original pixels) it starts there and may only move `drift_y` of the height."""
    corners = cv2.perspectiveTransform(np.float32([[[0, 0], [w, 0], [w, h], [0, h]]]), H)[0].astype(np.float64)
    cx0, cy0 = cv2.perspectiveTransform(np.float32([[[w / 2, h / 2 if centre_y is None else centre_y]]]), H)[0, 0]
    drift_y = drift if drift_y is None else drift_y
    edges = [(corners[i], corners[(i + 1) % 4]) for i in range(4)]

    def fits(cx, cy, rw):
        rh = rw / aspect
        for px, py in ((cx - rw / 2, cy - rh / 2), (cx + rw / 2, cy - rh / 2), (cx + rw / 2, cy + rh / 2), (cx - rw / 2, cy + rh / 2)):
            for (ax, ay), (bx, by) in edges:          # corners run clockwise in image coordinates
                if (bx - ax) * (py - ay) - (by - ay) * (px - ax) < -1e-6: return False
        return True

    def largest(cx, cy):
        lo, hi = 0.0, 2.0 * w
        for _ in range(30):
            mid = (lo + hi) / 2
            lo, hi = (mid, hi) if fits(cx, cy, mid) else (lo, mid)
        return lo

    Hinv = np.linalg.inv(H)

    def content(cx, cy, rw):
        """Area of the original photo that the crop shows (the warp magnifies some parts, so measure before it)."""
        rh = rw / aspect
        q = cv2.perspectiveTransform(np.float64([[[cx - rw / 2, cy - rh / 2], [cx + rw / 2, cy - rh / 2],
                                                  [cx + rw / 2, cy + rh / 2], [cx - rw / 2, cy + rh / 2]]]), Hinv)[0]
        x, y = q[:, 0], q[:, 1]
        return 0.5 * abs(np.dot(x, np.roll(y, 1)) - np.dot(y, np.roll(x, 1)))

    rw0 = largest(cx0, cy0); best = (content(cx0, cy0, rw0), rw0, cx0, cy0); step = drift * w / 4
    while step > 1:                                   # hill-climb the centre within the drift limit
        improved = False
        for dx, dy in ((step, 0), (-step, 0), (0, step), (0, -step), (step, step), (-step, step), (step, -step), (-step, -step)):
            cx, cy = best[2] + dx, best[3] + dy
            if abs(cx - cx0) > drift * w or abs(cy - cy0) > drift_y * h: continue
            rw = largest(cx, cy); a = content(cx, cy, rw)
            if a > best[0] * 1.0005: best, improved = (a, rw, cx, cy), True
        if not improved: step /= 2
    _, rw, cx, cy = best; rh = rw / aspect
    inscribed.kept = best[0] / (w * h)
    return cx - rw / 2, cy - rh / 2, rw, rh


def measure(bgr):
    h, w = bgr.shape[:2]; centre = np.array([w / 2, h / 2])
    segs, _ = vertical_segments(bgr)
    if len(segs) < 6: return None
    v, inl = vanishing_point(segs, centre)
    H, roll, k = homography(v, centre)
    # keystone expressed as how far the left and right image edges lean, in degrees
    lean = np.degrees(np.arctan(abs(k) * w / 2))
    return dict(v=v, H=H, roll=roll, lean=lean, lines=int(inl.sum()), total=len(segs))


def straighten(bgr, aspect=None, centre_y=None, keystone=1.0, m=None, min_fix=0.15, max_fix=25):
    """Return (straightened crop, info). The crop has the given aspect (default: the photo's own) and stays at
    the photo's native resolution; `centre_y` (original pixels) keeps a band crop on the same part of the room.
    Tiny tilts are left alone, and so are implausible ones (check those by eye)."""
    h, w = bgr.shape[:2]; centre = np.array([w / 2, h / 2]); aspect = aspect or w / h
    m = m or measure(bgr)
    skip = ('too few vertical lines' if not m or m['lines'] < 6 else
            'already straight' if abs(m['roll']) < min_fix and m['lean'] < min_fix else
            'tilt implausible, check by eye' if abs(m['roll']) > max_fix or m['lean'] > max_fix else None)
    if skip:
        H = np.eye(3); info = dict(m or {}, skipped=skip)
    else:
        H, _, _ = homography(m['v'], centre, keystone); info = dict(m)
    x, y, rw, rh = inscribed(H, w, h, aspect, centre_y, drift_y=None if centre_y is None else 0.06)
    size = (round(rw), round(rw / aspect))
    S = np.array([[size[0] / rw, 0, -x * size[0] / rw], [0, size[1] / rh, -y * size[1] / rh], [0, 0, 1]])
    out = cv2.warpPerspective(bgr, S @ H, size, flags=cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_REFLECT)
    return out, dict(info, kept=inscribed.kept)


if __name__ == '__main__':
    sys.path.insert(0, __import__('os').path.dirname(__file__))
    from photos import load
    for path in sys.argv[1:]:
        m = measure(load(path))
        name = path.rsplit('/', 1)[-1]
        if not m: print(f'{name}: too few vertical lines'); continue
        print(f"{name}: roll {m['roll']:+.2f} deg, verticals lean {m['lean']:.2f} deg at the edges ({m['lines']}/{m['total']} lines agree)")
