# 3D reconstruction from video

The page **3D Reconstruction** (`/app/reconstruct`) turns a video or photos of a real machine into a 3D point cloud. Everything is computed and stored on the computer that runs NEXUS.

## State

| Phase | Content | State |
|---|---|---|
| 1 | Study of the existing project, plan | Done |
| 2 | Upload, frame extraction, quality checks, frame selection | Done, tested |
| 3 | Camera positions and sparse point cloud with COLMAP | Done, tested with generated footage and 11 real photos of a building |
| 5, part | Point cloud viewer: orbit, zoom, pan, full screen, camera positions, download | Done |
| 4 | Import of GLB, glTF, OBJ and PLY; mesh; Gaussian splats | Not started |
| 5, rest | Selecting, isolating and exploding components | Not started |
| 6 | Marking components, component registry | Not started |
| 7 | Live sensor values on components | Not started |
| 8 | Fault colours, agents, work orders per component | Not started |
| 9 | Test with a real machine and real sensors | Not started, needs footage and a connected ESP32 |

**No video of a real machine has been reconstructed yet.** The page does not recognise machine parts, and the point cloud is not connected to sensors.

## Use it

1. Install the libraries once: `python -m pip install -r requirements.txt` in `nexus/backend`. On Windows, `run_nexus.bat` does this by itself.
2. Start NEXUS and open **3D Reconstruction**.
3. Create a project and add one video (MP4, MOV or AVI, up to 2 GB) or up to 300 photos (JPG or PNG).
4. Press **Take frames**. Blurred, too dark, too bright and repeated frames are left out. Click a frame to change that.
5. Press **Reconstruct**. You can stop it at any time. If you start it again with the same frames and quality, finished work is reused.

How to film:

- Walk once around the machine, slowly. Turning on the spot gives no depth.
- Neighbouring views should show mostly the same parts.
- Use even light without flash, and lock the exposure if possible.
- Stop the machine, and keep people and moving things out of the picture.
- Shiny or plain surfaces are hard. Stickers or chalk marks help.

No NVIDIA graphics card is needed. On a slower computer, choose 1000 px, fewer frames and **Fast**.

## How it works

```
browser ── upload ──> reconstruction.py ── starts ──> recon_worker.py (own process, low priority)
                       projects, job state              footage.py   frames and quality checks
                       files under data/                sparse.py    COLMAP on the processor
```

| File | Purpose |
|---|---|
| `backend/reconstruction.py` | Projects, uploads, one job at a time, routes under `/api/reconstruction` |
| `backend/recon_worker.py` | Runs one step in its own process, so a crash or a stop cannot harm the server |
| `backend/footage.py` | Takes the sharpest frame of each interval and judges it |
| `backend/sparse.py` | COLMAP: features, matching, camera positions, points |
| `frontend/src/pages/Reconstruct.tsx` | The page |
| `frontend/src/three/PointCloud.tsx` | The viewer |

Each project is a folder in `nexus/data/reconstruction/`, which Git ignores. `sparse/model/` is a normal COLMAP model that other tools can read.

Decisions:

- **COLMAP through `pycolmap`**, because it installs with pip. The packages on PyPI are built without CUDA, so everything runs on the processor.
- **The routes accept only this computer or a signed-in person**, even in open demonstrations, because uploads are private and the work is heavy.
- **A result is never invented.** If COLMAP finds too little structure, the step fails and says what to film again. If the camera only turned on the spot, COLMAP can sometimes build a convincing but false model, so NEXUS checks for real depth first and stops. If more than a fifth of the frames could not be placed, the footage split into pieces, or the camera moved very little, the result is marked PARTIAL.

## Measured

On an Intel Core 7 240H with 24 GB memory, processor only, 23 December 2026:

| Footage | Quality | Cameras placed | Points | Average error | Time |
|---|---|---|---|---|---|
| 11 real photos of a building ([Sceaux Castle](https://github.com/openMVG/ImageDataset_SceauxCastle)) | Normal | 11 of 11 | 9,154 | 0.39 px | 54 s |
| Generated walk, 72 frames of 640 × 480 | Fast | 72 of 72 | 14,656 | 0.37 px | 142 s |
| Generated walk, 100 frames of 640 × 480 | Fast | 100 of 100 | 18,379 | 0.37 px | 107 s |

For a generated walk with 30 frames, where the true camera positions are known, the largest camera error was 0.1 % of the distance to the machine. The generated machine has strong texture on every surface. Real machines are often plain and shiny, so expect worse results.

While a reconstruction ran, the live data still answered in about 16 ms (40 ms at worst).

## Limits

- The result is a sparse point cloud, not a surface and not a CAD model.
- It has no real-world scale. Pictures alone cannot tell a small machine from a large one.
- The limits for blur, brightness and repeated views are rules of thumb and have not been tuned on real machine footage.
- The browser cannot preview every video format. Frames can still be taken from such files.
- `pycolmap` has no ready-made package for Intel Macs or ARM computers with Windows or Linux. There the page says that COLMAP is missing, and the rest of NEXUS works.
- The Docker image has not been built with these libraries. A small cloud server will probably not have enough memory.

## Plan for the next phases

**Phase 4: models that can be shown as surfaces**

1. Import of GLB, glTF, OBJ and PLY as its own project type, always labelled as imported and never shown as a reconstruction.
2. Gaussian splats with [Brush](https://github.com/ArthurBrussee/brush), which reads COLMAP models and trains on Intel, AMD and NVIDIA graphics without CUDA. The step is offered only if Brush is found on the computer. Speed on integrated graphics must be measured first.
3. Showing splats with [Spark](https://github.com/sparkjsdev/spark). It needs a newer version of three.js than NEXUS uses, so all existing 3D views must be checked after that upgrade.
4. A mesh, only where it is possible. The dense step of COLMAP needs CUDA and a different build of COLMAP. Without it, the page will say that this step is not available.

**Phase 5, rest: viewer.** Select, highlight and isolate marked components, information panel. An exploded view works only for imported models with separate parts. A point cloud or splat has none.

**Phase 6: component registry.** A person marks a component by placing a box in the point cloud, and gives it a name, a type and sensors. This is stored in one new SQLite table with asset, component, position, box and sensor fields. Component types come from the existing `machines.json`, so the documents of the agents apply. Two marked points with a known distance give the model its real scale.

**Phase 7: live values.** The link from component to sensor field uses the existing live stream (`/ws`) and history. Generated and simulated values keep their label and are never shown as measurements.

**Phase 8: faults.** Marked components take their colour from the existing diagnosis: normal, warning (yellow), critical (red), in maintenance, repaired. The existing machine agents, fault autopsy and work orders are reused. No second diagnosis system is built.

**Phase 9: real test.** Film the real machine, connect the ESP32, reconstruct, mark the parts and compare the values with a reference instrument.
