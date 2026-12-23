"""Test footage: a camera walks around a textured machine made of boxes. The camera positions are known,
so a reconstruction can be compared with the truth. This is generated, not a film of a real machine."""
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import footage                                               # noqa: E402,F401  (sets the image limit before cv2 loads)
import cv2                                                   # noqa: E402
import numpy as np                                           # noqa: E402

W, H, FOCAL = 640, 480, 560.0
FACES = [(0, 1, 3, 2), (5, 4, 6, 7), (4, 0, 2, 6), (1, 5, 7, 3), (2, 3, 7, 6), (4, 5, 1, 0)]       # corners by bits x, y, z
#        centre x, y, z      size x, y, z
BOXES = [((0, 0, 0.55), (1.3, 0.8, 0.8)), ((0, 0, 0.08), (1.5, 1.0, 0.14)), ((0.1, 0, 1.08), (0.45, 0.4, 0.25)),
         ((0.85, 0, 0.55), (0.4, 0.16, 0.16)), ((-0.78, 0, 0.55), (0.25, 0.7, 0.7)), ((1.3, 0, 0.45), (0.45, 0.55, 0.8))]


def _texture(rng, size=320):
    out = np.zeros((size, size, 3), np.float32)
    for cells, weight in ((6, 0.4), (24, 0.35), (80, 0.35)):
        out += weight * cv2.resize(rng.random((cells, cells, 3), np.float32), (size, size), interpolation=cv2.INTER_CUBIC)
    return np.clip(out * 235, 0, 255).astype(np.uint8)


class Scene:
    def __init__(self, seed=3):
        rng = np.random.default_rng(seed)
        self.boxes = []
        for centre, size in BOXES:
            corners = np.array([[(i & 1) - 0.5, (i >> 1 & 1) - 0.5, (i >> 2 & 1) - 0.5] for i in range(8)]) * size + centre
            faces = []
            for face in FACES:
                quad = corners[list(face)]
                normal = np.cross(quad[1] - quad[0], quad[3] - quad[0])
                if normal @ (quad.mean(axis=0) - centre) < 0:
                    normal = -normal
                faces.append((quad, normal, _texture(rng)))
            self.boxes.append((np.array(centre), faces))
        g = 1.7
        self.ground = (np.array([[-g, -g, 0], [g, -g, 0], [g, g, 0], [-g, g, 0]], float), np.array([0, 0, 1.0]), _texture(rng, 700))

    def shot(self, eye, target=(0.15, 0, 0.5)):
        eye, target = np.asarray(eye, float), np.asarray(target, float)
        forward = (target - eye) / np.linalg.norm(target - eye)
        right = np.cross(forward, [0, 0, 1.0])
        right /= np.linalg.norm(right)
        rotation = np.stack([right, np.cross(forward, right), forward])
        image = np.full((H, W, 3), 60, np.uint8)
        order = sorted(self.boxes, key=lambda b: -np.linalg.norm(b[0] - eye))
        for quad, normal, texture in [self.ground] + [f for _, faces in order for f in faces]:
            if normal @ (eye - quad[0]) <= 0:
                continue
            seen = (quad - eye) @ rotation.T
            if (seen[:, 2] < 0.05).any():
                continue
            pixels = (seen[:, :2] / seen[:, 2:] * FOCAL + (W / 2, H / 2)).astype(np.float32)
            s = texture.shape[0] - 1
            m = cv2.getPerspectiveTransform(np.array([[0, 0], [s, 0], [s, s], [0, s]], np.float32), pixels)
            mask = np.zeros((H, W), np.uint8)
            cv2.fillConvexPoly(mask, np.round(pixels).astype(int), 255)
            image[mask > 0] = cv2.warpPerspective(texture, m, (W, H), flags=cv2.INTER_AREA)[mask > 0]
        return image


def circle(n, turn=360.0, radius=3.4, height=1.7):
    """Camera positions on an arc around the machine, moving slightly up and down."""
    a = np.radians(np.linspace(0, turn, n, endpoint=False))
    return np.stack([radius * np.cos(a), radius * np.sin(a), height + 0.25 * np.sin(3 * a)], axis=1)


def write_video(path, images, fps=10):
    codec = "MJPG" if str(path).endswith(".avi") else "mp4v"
    out = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*codec), fps, (W, H))
    assert out.isOpened(), f"cannot write {os.path.basename(path)}"
    for image in images:
        out.write(image)
    out.release()
    return path


def align_error(found, truth):
    """Largest distance between found and true camera positions after the best scale, rotation and shift."""
    found, truth = np.asarray(found, float), np.asarray(truth, float)
    a, b = found - found.mean(axis=0), truth - truth.mean(axis=0)
    u, s, vt = np.linalg.svd(b.T @ a)
    d = np.diag([1, 1, np.sign(np.linalg.det(u @ vt))])
    scale = (s * np.diag(d)).sum() / (a ** 2).sum()
    return float(np.linalg.norm(scale * a @ (u @ d @ vt).T - b, axis=1).max())
