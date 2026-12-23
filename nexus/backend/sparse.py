"""Camera positions and a sparse point cloud from the selected frames, with COLMAP on the processor.

Used by the reconstruction worker process only. Works inside the project folder:
    sparse/database.db   features and matches; kept, so an interrupted run continues where it stopped
    sparse/model/        the COLMAP model (cameras, images, points3D)
    sparse/points.ply    the coloured point cloud
The result has no real-world scale: pictures alone cannot tell a small machine from a large one.
"""
import json
import os
import shutil
import sqlite3
import threading
from contextlib import closing
from pathlib import Path

import numpy as np
import pycolmap

QUALITY = {"fast": (1000, 4096), "normal": (1600, 8192), "high": (2400, 12000)}     # longest side in pixels, features per image
ALL_PAIRS_UP_TO = 80         # frames; above this, neighbours in time plus a coarse check for a closed loop
LOOP_STEP = 6
MIN_DEPTH_PAIRS = 0.05       # rule of thumb: 0 when the camera only turned, 0.12 or more with 3 cm of real movement at 3.4 m
LITTLE_MOVEMENT = 0.1        # camera spread divided by distance; below this, depth is weak
WORK = Path("sparse")


class ReconstructionError(Exception):
    """Reconstruction gave no usable result; the message says what to do."""


def _watch(database, table, total, report, start, end, text):
    """Reports progress by counting finished rows while COLMAP works. Returns a function that stops it."""
    stop = threading.Event()

    def loop():
        while not stop.wait(1.0):
            try:
                with closing(sqlite3.connect(f"file:{database.as_posix()}?mode=ro", uri=True, timeout=1)) as db:
                    done = db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
                report(start + (end - start) * min(1.0, done / max(1, total)), f"{text} ({min(done, total)} of {total})")
            except sqlite3.Error:
                pass                                   # the file is just being created or written
    thread = threading.Thread(target=loop, daemon=True)
    thread.start()
    return lambda: (stop.set(), thread.join())


def loop_pairs(names):
    """Pairs between distant frames, so that a walk around the machine closes."""
    some = names[::LOOP_STEP]
    return [(a, b) for i, a in enumerate(some) for b in some[i + 2:]]


def depth_share(database):
    """Share of the matching frame pairs that show depth. The others look the same as a flat surface or a camera that only turned.
    From such pairs alone COLMAP sometimes builds a model that looks right and is invented."""
    with closing(sqlite3.connect(database)) as db:
        kinds = [k for k, in db.execute("SELECT config FROM two_view_geometries WHERE rows >= 15")]
    depth = (int(pycolmap.TwoViewGeometryConfiguration.CALIBRATED), int(pycolmap.TwoViewGeometryConfiguration.UNCALIBRATED))
    return sum(k in depth for k in kinds) / len(kinds) if kinds else None


def view_frame(ups, points):
    """How the viewer should look at the model: middle, size and the direction that was up for the cameras."""
    middle = np.median(points, axis=0)
    up = ups.mean(axis=0)
    length = np.linalg.norm(up)
    return {"center": middle.tolist(), "radius": float(np.percentile(np.linalg.norm(points - middle, axis=1), 90)) or 1.0,
            "up": (up / length if length > 1e-6 else np.array([0.0, -1.0, 0.0])).tolist()}


def reconstruct(names, sizes, ordered, quality, report):
    side, features = QUALITY[quality]
    threads = max(1, min(8, (os.cpu_count() or 2) - 2))       # leave room for live monitoring; more threads need more memory
    n = len(names)
    WORK.mkdir(exist_ok=True)
    database, recipe = WORK / "database.db", WORK / "recipe.json"
    want = json.dumps({"names": names, "quality": quality})
    if not (recipe.exists() and recipe.read_text(encoding="utf-8") == want):       # other frames or settings: start again
        for old in WORK.glob("database.db*"):
            old.unlink()
        recipe.write_text(want, encoding="utf-8")
    for old in ("model", "models"):
        shutil.rmtree(WORK / old, ignore_errors=True)
    (WORK / "points.ply").unlink(missing_ok=True)

    pycolmap.logging.minloglevel = 2
    pycolmap.set_random_seed(0)

    # 1. features
    options = pycolmap.FeatureExtractionOptions()
    options.max_image_size, options.sift.max_num_features, options.num_threads = side, features, threads
    one_camera = ordered or len(set(sizes)) == 1
    stop = _watch(database, "descriptors", n, report, 0.0, 0.3, "Finding features")
    try:
        pycolmap.extract_features(database, "frames", names, pycolmap.CameraMode.SINGLE if one_camera else pycolmap.CameraMode.PER_IMAGE,
                                  extraction_options=options, device=pycolmap.Device.cpu)
    finally:
        stop()

    # 2. matches
    matching = pycolmap.FeatureMatchingOptions()
    matching.num_threads = threads
    everything = not ordered or n <= ALL_PAIRS_UP_TO
    pairs = n * (n - 1) // 2 if everything else n * 12 + len(loop_pairs(names))
    stop = _watch(database, "two_view_geometries", pairs, report, 0.3, 0.7, "Matching frames, pairs")
    try:
        if everything:
            pycolmap.match_exhaustive(database, matching_options=matching, device=pycolmap.Device.cpu)
        else:
            pycolmap.match_sequential(database, matching_options=matching, device=pycolmap.Device.cpu)
            chosen = WORK / "loop_pairs.txt"
            chosen.write_text("\n".join(f"{a} {b}" for a, b in loop_pairs(names)), encoding="utf-8")
            pairing = pycolmap.ImportedPairingOptions()
            pairing.match_list_path = chosen
            pycolmap.match_image_pairs(database, matching_options=matching, pairing_options=pairing, device=pycolmap.Device.cpu)
    finally:
        stop()

    depth = depth_share(database)
    if depth is not None and depth < MIN_DEPTH_PAIRS:
        raise ReconstructionError("No 3D structure was found: the camera only turned on the spot, or it filmed one flat surface. "
                                  "Film again and walk around the machine.")

    # 3. camera positions and points
    mapping = pycolmap.IncrementalPipelineOptions()
    mapping.num_threads, mapping.random_seed, mapping.min_model_size = threads, 0, 3
    placed = [2]

    def one_more():
        placed[0] += 1
        report(0.7 + 0.28 * min(1.0, placed[0] / n), f"Placing cameras ({min(placed[0], n)} of {n})")
    report(0.7, "Placing cameras")
    (WORK / "models").mkdir()
    models = pycolmap.incremental_mapping(database, "frames", WORK / "models", mapping, next_image_callback=one_more)
    if not models:
        raise ReconstructionError("No 3D structure was found. The frames share too few visible details, or the camera only turned on the spot. "
                                  "Film again: walk around the machine slowly, with good light. Shiny or plain surfaces need some texture.")
    best = max(models.values(), key=lambda m: (m.num_reg_images(), m.num_points3D()))
    if best.num_reg_images() < 3 or best.num_points3D() < 100:
        raise ReconstructionError(f"Only {best.num_reg_images()} of {n} frames and {best.num_points3D()} points could be connected. "
                                  "That is too little for a model. Record more overlapping views.")

    report(0.98, "Saving the result")
    (WORK / "model").mkdir()
    best.write(WORK / "model")
    best.export_PLY(WORK / "points.ply")
    shutil.rmtree(WORK / "models", ignore_errors=True)
    cameras, ups = [], []
    for image in sorted(best.images.values(), key=lambda i: i.name):
        if not image.has_pose:
            continue
        rotation = image.cam_from_world().rotation.matrix()        # rows: right, down and forward of the camera
        ups.append(-rotation[1])
        cameras.append({"file": image.name, "center": np.round(image.projection_center(), 5).tolist(), "forward": np.round(rotation[2], 5).tolist()})
    points = np.array([p.xyz for p in best.points3D.values()])
    share, notes = len(cameras) / n, []
    centres = np.array([c["center"] for c in cameras])
    middle = centres.mean(axis=0)
    weak = np.linalg.norm(centres - middle, axis=1).max() < LITTLE_MOVEMENT * np.median(np.linalg.norm(points - middle, axis=1))
    if weak:
        notes.append("The camera moved very little compared with its distance to the machine, so the depth is uncertain. Walk further around it.")
    if len(cameras) < n:
        notes.append(f"{n - len(cameras)} of {n} frames could not be placed, so parts of the machine may be missing.")
    if len(models) > 1:
        notes.append(f"The footage split into {len(models)} separate pieces. Only the largest is shown. Film the transition again with more overlap.")
    return {"quality": quality, "frames": n, "placed": len(cameras), "pieces": len(models), "points": len(points),
            "reprojection_error_px": round(float(best.compute_mean_reprojection_error()), 3),
            "verdict": "GOOD" if share >= 0.8 and len(models) == 1 and not weak else "PARTIAL", "notes": notes,
            "cameras": cameras, "view": view_frame(np.array(ups), points)}
