"""From a video or photos of a machine to a small set of sharp, distinct frames.

Used by the reconstruction worker process only, never inside the server: video decoders are
native code, and a damaged file must not be able to stop live monitoring.

The limits below are rules of thumb. They were checked on generated test videos, not on a
collection of real machine footage, so every decision is shown and can be changed by the user.
"""
import os
from pathlib import Path

os.environ.setdefault("OPENCV_IO_MAX_IMAGE_PIXELS", str(130_000_000))      # must be set before cv2 is imported
import cv2                                                                 # noqa: E402
import numpy as np                                                         # noqa: E402

CANDIDATES = 4               # frames compared per interval; the sharpest one is used
BLUR_RATIO = 0.4             # blurred: less than this share of the sharpness of the neighbouring frames
MIN_SHARPNESS = 15           # blurred or without detail, whatever the neighbours look like
DARK, BRIGHT = 35, 225       # mean brightness, 0..255
SAME_VIEW = 0.01             # duplicate: the picture moved by less than this share of its width
MIN_OVERLAP = 0.1            # fewer re-found points than this: matching may break here
FEW, GOOD = 12, 30           # usable frames


class FootageError(Exception):
    """A problem the user can act on."""


def _scaled(image, side):
    h, w = image.shape[:2]
    f = side / max(h, w)
    return cv2.resize(image, (max(1, round(w * f)), max(1, round(h * f))), interpolation=cv2.INTER_AREA) if f < 1 else image


def probe(path):
    """Length and size of a video. Decodes one frame, so an unreadable file is found at once."""
    cap = cv2.VideoCapture(str(path), cv2.CAP_FFMPEG)
    try:
        ok, frame = cap.read()
        if not ok or frame is None:
            raise FootageError("This video cannot be decoded. Export it as MP4 (H.264) and try again.")
        fps, count = cap.get(cv2.CAP_PROP_FPS), cap.get(cv2.CAP_PROP_FRAME_COUNT)
        fps = fps if 1 <= fps <= 1000 else 30.0
        return {"width": frame.shape[1], "height": frame.shape[0], "fps": round(fps, 2),
                "duration_s": round(count / fps, 2) if count > 0 else None}
    finally:
        cap.release()


def sharpness(image):
    return float(cv2.Laplacian(cv2.cvtColor(_scaled(image, 1280), cv2.COLOR_BGR2GRAY), cv2.CV_64F).var())


def sharpest_per_interval(path, interval, report):
    """Yields (time, image). Of several frames in each interval only the sharpest is kept."""
    cap = cv2.VideoCapture(str(path), cv2.CAP_FFMPEG)
    fps = cap.get(cv2.CAP_PROP_FPS)
    fps = fps if 1 <= fps <= 1000 else 30.0
    window, best, due, i = 0, None, 0.0, 0
    try:
        while cap.grab():
            t = i / fps
            i += 1
            if t + 1e-6 < due:
                continue
            ok, frame = cap.retrieve()
            if not ok:
                continue
            due = t + interval / CANDIDATES
            now = int(t / interval + 1e-6)
            if now != window:
                if best:
                    yield best[1:]
                window, best = now, None
                report(t)
            score = sharpness(frame)
            if best is None or score > best[0]:
                best = (score, t, frame)
        if best:
            yield best[1:]
    finally:
        cap.release()


def movement(before, after):
    """(share of points found again, how far the picture moved as a share of its width)."""
    if before.shape != after.shape:
        return None, None
    points = cv2.goodFeaturesToTrack(before, 400, 0.01, 8)
    if points is None or len(points) < 20:
        return None, None
    there, found, _ = cv2.calcOpticalFlowPyrLK(before, after, points, None, winSize=(21, 21), maxLevel=4)
    back, found2, _ = cv2.calcOpticalFlowPyrLK(after, before, there, None, winSize=(21, 21), maxLevel=4)
    good = (found.ravel() == 1) & (found2.ravel() == 1) & (np.linalg.norm((points - back).reshape(-1, 2), axis=1) < 1.0)
    if not good.any():
        return 0.0, None
    step = np.linalg.norm((there - points).reshape(-1, 2)[good], axis=1)
    return float(good.mean()), float(np.median(step) / before.shape[1])


def judge(frames, greys, ordered):
    """Decides which frames are used. Changes the frame records in place."""
    sharp = np.array([f["sharpness"] for f in frames])
    last = None
    for i, f in enumerate(frames):
        near = np.median(sharp[max(0, i - 5):i + 6])
        f.update(verdict="OK", overlap=None, shift=None, gap=False)
        if f["brightness"] < DARK:
            f["verdict"] = "DARK"
        elif f["brightness"] > BRIGHT:
            f["verdict"] = "BRIGHT"
        elif f["sharpness"] < max(MIN_SHARPNESS, BLUR_RATIO * near):
            f["verdict"] = "BLURRED"
        elif last is not None:
            overlap, shift = movement(greys[last], greys[i])
            f["overlap"] = None if overlap is None else round(overlap, 2)
            f["shift"] = None if shift is None else round(shift, 4)
            if shift is not None and overlap > 0.5 and shift < SAME_VIEW:
                f["verdict"] = "DUPLICATE"
            elif ordered and overlap is not None and overlap < MIN_OVERLAP:
                f["gap"] = True
        f["selected"] = f["verdict"] == "OK"
        if f["selected"]:
            last = i


def advice(frames):
    used = [f for f in frames if f["selected"]]
    share = {v: sum(f["verdict"] == v for f in frames) / max(1, len(frames)) for v in ("BLURRED", "DUPLICATE", "DARK", "BRIGHT")}
    gaps = [f for f in used if f["gap"]]
    out = []
    if len(used) < FEW:
        out.append(f"Only {len(used)} usable frames. That is often too few. More views from more sides make the result safer.")
    elif len(used) < GOOD:
        out.append(f"{len(used)} usable frames is a small set. {GOOD} or more is safer.")
    if share["BLURRED"] > 0.25:
        out.append("Many frames are blurred. Move the camera more slowly and add light.")
    if share["DUPLICATE"] > 0.4:
        out.append("The camera hardly moves in much of the footage. Walk around the machine; turning on the spot gives no depth.")
    if share["DARK"] + share["BRIGHT"] > 0.1:
        out.append("Some frames are too dark or too bright. Use even light and lock the exposure.")
    if gaps:
        when = ", ".join(f"{f['t']:.0f} s" for f in gaps[:5])
        out.append(f"The view changes too fast at {when}. The reconstruction may split there. Shorten the interval or film that side again.")
    return out


def extract(source, out, interval, max_frames, max_side, report):
    """Writes out/frames/*.jpg and out/thumbs/*.jpg. `source` is a video file or a folder with photos."""
    source, out = Path(source), Path(out)
    for name in ("frames", "thumbs"):
        (out / name).mkdir(parents=True, exist_ok=True)
        for old in (out / name).glob("*.jpg"):
            old.unlink()
    ordered, wanted = source.is_file(), interval
    if ordered:
        duration = probe(source)["duration_s"] or 0
        interval = max(interval, duration / max_frames)          # stretch over the whole video, do not cut its end
        images = sharpest_per_interval(source, interval, lambda t: report(t / duration if duration else 0, "Reading the video"))
    else:
        photos = sorted(p for p in source.iterdir() if p.suffix in (".jpg", ".png"))[:max_frames]
        images = ((i, cv2.imread(str(p))) for i, p in enumerate(photos))
    frames, greys = [], []
    for t, image in images:
        if image is None:
            raise FootageError(f"Photo {t + 1} cannot be read. Remove it and try again.")
        if len(frames) >= max_frames:                  # the stated length of a video can be wrong
            break
        name = f"{len(frames) + 1:05d}.jpg"
        small = cv2.cvtColor(_scaled(image, 640), cv2.COLOR_BGR2GRAY)
        saved = _scaled(image, max_side)
        if not (cv2.imwrite(str(out / "frames" / name), saved, [cv2.IMWRITE_JPEG_QUALITY, 95])
                and cv2.imwrite(str(out / "thumbs" / name), _scaled(image, 280), [cv2.IMWRITE_JPEG_QUALITY, 75])):
            raise FootageError("The frames could not be saved. Check the free disk space.")
        frames.append({"file": name, "t": round(float(t), 2), "sharpness": round(sharpness(image), 1),
                       "brightness": round(float(small.mean()), 1), "width": saved.shape[1], "height": saved.shape[0]})
        greys.append(small)
        if not ordered:
            report(len(frames) / len(photos), "Reading the photos")
    if not frames:
        raise FootageError("No frame could be read.")
    report(1.0, "Checking the frames")
    judge(frames, greys, ordered)
    return {"frames": frames, "ordered": ordered, "interval_s": round(interval, 3) if ordered else None,
            "interval_changed": ordered and interval > wanted + 1e-6, "advice": advice(frames)}
