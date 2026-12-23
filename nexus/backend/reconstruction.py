"""Reconstruction projects: footage of a real machine, the frames taken from it and the 3D result.

One folder per project in <data>/reconstruction/<id>/:
    project.json   what is known about the project
    source.mp4 | .mov | .avi, or photos/*.jpg | *.png
    frames/, thumbs/, sparse/, worker.log
Heavy steps run one at a time in a low-priority process (recon_worker.py), so the server and the
live data keep running even if a video decoder or COLMAP crashes.
"""
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import uuid
from functools import lru_cache
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Header, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from engine import EngineError

WORKER = Path(__file__).with_name("recon_worker.py")
VIDEO, PHOTO = (".mp4", ".mov", ".avi"), (".jpg", ".png")
MAX_VIDEO, MAX_PHOTO, MAX_PHOTOS = 2 * 1024 ** 3, 60 * 1024 ** 2, 300
KEEP_FREE = 3 * 1024 ** 3            # never fill the disk: live data is stored on it too
MIN_FRAMES = 5
FRAME = re.compile(r"\d{5}\.jpg")


class NewProject(BaseModel):
    name: str = Field(min_length=1, max_length=80)


class FrameOptions(BaseModel):
    interval_s: float = Field(0.5, ge=0.05, le=10)
    max_frames: int = Field(120, ge=MIN_FRAMES, le=300)
    max_side: int = Field(1600, ge=640, le=3840)


class FrameChoice(BaseModel):
    selected: bool


class SparseOptions(BaseModel):
    quality: Literal["fast", "normal", "high"] = "normal"


def file_type(head):
    """The type of a file from its first bytes. Its name is not trusted: a decoder would open anything."""
    if head[:3] == b"\xff\xd8\xff":
        return ".jpg"
    if head[:8] == b"\x89PNG\r\n\x1a\n":
        return ".png"
    if head[:4] == b"RIFF" and head[8:12] == b"AVI ":
        return ".avi"
    if head[4:8] == b"ftyp":
        if head[8:12] in (b"heic", b"heix", b"mif1", b"msf1", b"avif"):
            raise EngineError(415, "HEIC and AVIF photos are not supported. Export them as JPG.")
        return ".mov" if head[8:12] == b"qt  " else ".mp4"
    if head[4:8] in (b"moov", b"mdat", b"wide", b"free", b"skip"):
        return ".mov"
    raise EngineError(415, "This file type is not supported. Use MP4, MOV, AVI, JPG or PNG.")


def _memory_gb():
    try:
        if os.name == "nt":
            import ctypes

            class Status(ctypes.Structure):
                _fields_ = [("length", ctypes.c_ulong), ("load", ctypes.c_ulong), ("total", ctypes.c_ulonglong), ("rest", ctypes.c_ulonglong * 6)]
            status = Status(length=ctypes.sizeof(Status))
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status))
            return round(status.total / 1024 ** 3, 1)
        return round(os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / 1024 ** 3, 1)
    except (OSError, ValueError, AttributeError):
        return None


@lru_cache(maxsize=1)
def capabilities():
    """What this computer can do. Reported as found; nothing is assumed."""
    gpu = None
    if shutil.which("nvidia-smi"):
        try:
            found = subprocess.run(["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"], capture_output=True, text=True, timeout=10)
            gpu = found.stdout.strip().splitlines()[0] if found.returncode == 0 and found.stdout.strip() else None
        except (OSError, subprocess.SubprocessError):
            pass
    return {"processors": os.cpu_count(), "memory_gb": _memory_gb(), "nvidia_gpu": gpu,
            "frames": importlib.util.find_spec("cv2") is not None, "sparse": importlib.util.find_spec("pycolmap") is not None}


class Projects:
    def __init__(self, data_dir):
        self.root = Path(data_dir) / "reconstruction"
        self.root.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self.items, self.process, self.running = {}, None, None
        for file in self.root.glob("*/project.json"):
            try:
                project = json.loads(file.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue                               # leave a damaged project on disk, just do not show it
            if project.get("id") != file.parent.name:
                continue
            if project["job"] and project["job"]["state"] == "RUNNING":
                project["job"].update(state="INTERRUPTED", error="NEXUS was closed during this step. Start it again to continue.")
            self.items[project["id"]] = project

    # ---- projects -------------------------------------------------------------
    def folder(self, project):
        return self.root / project["id"]

    def get(self, project_id):
        project = self.items.get(project_id)
        if not project:
            raise EngineError(404, "Unknown reconstruction project")
        return project

    def save(self, project):
        with self.lock:
            file = self.folder(project) / "project.json"
            part = file.with_suffix(".part")
            part.write_text(json.dumps(project), encoding="utf-8")
            part.replace(file)

    def create(self, name):
        project = {"id": uuid.uuid4().hex[:12], "name": name.strip() or "Machine", "created": time.time(), "source": None,
                   "frames": [], "frame_set": None, "sparse": None, "job": None}
        with self.lock:
            self.folder(project).mkdir()
            self.items[project["id"]] = project
            self.save(project)
        return project

    def delete(self, project_id):
        with self.lock:
            project = self.get(project_id)
            self.idle(project)
            (self.folder(project) / "project.json").unlink(missing_ok=True)
            del self.items[project_id]
        shutil.rmtree(self.folder(project), ignore_errors=True)

    def idle(self, project):
        if self.running == project["id"]:
            raise EngineError(409, "This project is being processed. Stop that first.")

    def summary(self, project):
        return {k: project[k] for k in ("id", "name", "created", "source", "job")} | {
            "frames": sum(f["selected"] for f in project["frames"]),
            "sparse": {k: project["sparse"][k] for k in ("verdict", "points", "placed")} if project["sparse"] else None}

    # ---- footage --------------------------------------------------------------
    def add_file(self, project, part, kind, size):
        """Takes over a finished upload. A video replaces what was there; photos are added to the other photos."""
        folder = self.folder(project)
        info = self.once({"step": "probe", "source": part.name}, folder) if kind in VIDEO else None
        with self.lock:
            self.idle(project)
            source = project["source"]
            if kind in VIDEO:
                self._clear_source(folder)
                part.replace(folder / f"source{kind}")
                project["source"] = {"kind": "video", "file": f"source{kind}", "bytes": size, "count": 1, **info}
            else:
                if not source or source["kind"] != "photos":
                    self._clear_source(folder)
                    source = project["source"] = {"kind": "photos", "bytes": 0, "count": 0}
                if source["count"] >= MAX_PHOTOS:
                    raise EngineError(413, f"A project can hold {MAX_PHOTOS} photos.")
                (folder / "photos").mkdir(exist_ok=True)
                part.replace(folder / "photos" / f"{source['count'] + 1:05d}{kind}")
                source.update(count=source["count"] + 1, bytes=source["bytes"] + size)
            project.update(frames=[], frame_set=None, sparse=None, job=None)
            self.save(project)
        return project

    def _clear_source(self, folder):
        for ending in VIDEO:
            (folder / f"source{ending}").unlink(missing_ok=True)
        shutil.rmtree(folder / "photos", ignore_errors=True)

    # ---- work -----------------------------------------------------------------
    def _spawn(self, job, folder, log):
        flags = {"creationflags": subprocess.BELOW_NORMAL_PRIORITY_CLASS | subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}
        return subprocess.Popen([sys.executable, str(WORKER), json.dumps(job)], cwd=folder, stdin=subprocess.DEVNULL,
                                stdout=subprocess.PIPE, stderr=log, text=True, encoding="utf-8", errors="replace", **flags)

    def once(self, job, folder, timeout=60):
        """A quick step whose answer is needed at once."""
        process = self._spawn(job, folder, subprocess.DEVNULL)
        timer = threading.Timer(timeout, process.kill)
        timer.start()
        try:
            answer = [json.loads(line[2:]) for line in process.stdout if line.startswith("@@") and len(line) > 5]
            process.wait()
        finally:
            timer.cancel()
        if answer and "done" in answer[-1]:
            return answer[-1]["done"]
        raise EngineError(422, answer[-1]["error"] if answer and "error" in answer[-1] else "This file could not be read.")

    def start(self, project, job, finish, **reset):
        with self.lock:
            if self.running:
                raise EngineError(409, "Another reconstruction step is running. Wait for it or stop it first.")
            folder = self.folder(project)
            with open(folder / "worker.log", "w", encoding="utf-8") as log:
                self.process = self._spawn(job, folder, log)
            self.running = project["id"]
            project.update(reset, job={"step": job["step"], "state": "RUNNING", "progress": 0.0, "text": "Starting",
                                       "started": time.time(), "finished": None, "error": None})
            self.save(project)
            threading.Thread(target=self._follow, args=(project, self.process, finish), daemon=True).start()

    def _follow(self, project, process, finish):
        job, result, error, code = project["job"], None, None, None
        try:
            for line in process.stdout:
                if line.startswith("@@"):
                    message = json.loads(line[2:])
                    if "p" in message:
                        job.update(progress=message["p"], text=message["text"])
                    result, error = message.get("done", result), message.get("error", error)
            code = process.wait()
        except Exception as err:                       # a broken line must not leave the job "running" for ever
            error, result = repr(err), None
        with self.lock:
            try:
                if job["state"] == "RUNNING":          # not stopped by the user meanwhile
                    if result is not None:
                        finish(result)
                        job.update(state="DONE", progress=1.0, text="Finished")
                    else:
                        job.update(state="FAILED", error=error or f"The process ended unexpectedly (code {code}). It may have run out of "
                                                                  "memory: use fewer or smaller frames.")
                job["finished"] = time.time()
                self.save(project)
            finally:
                self.process = self.running = None

    def cancel(self, project):
        with self.lock:
            if self.running != project["id"]:
                raise EngineError(409, "Nothing is running for this project.")
            project["job"].update(state="CANCELLED", text="Stopped")
            self.process.kill()

    def stop(self):
        with self.lock:
            if self.process:
                self.process.kill()

    def take_frames(self, project, options):
        source = project["source"]
        if not capabilities()["frames"]:
            raise EngineError(501, "OpenCV is not installed. Run: python -m pip install -r requirements.txt")
        if not source:
            raise EngineError(409, "Upload a video or photos first.")

        def finish(result):
            project.update(frames=result.pop("frames"), frame_set={**result, **options.model_dump(exclude={"interval_s"})})
        self.start(project, {"step": "frames", "source": source.get("file", "photos"), **options.model_dump()}, finish,
                   frames=[], frame_set=None, sparse=None)

    def choose(self, project, name, selected):
        with self.lock:
            self.idle(project)
            frame = next((f for f in project["frames"] if f["file"] == name), None)
            if not frame:
                raise EngineError(404, "Unknown frame")
            frame["selected"] = selected
            if project["sparse"]:
                project["sparse"]["outdated"] = True
            self.save(project)
        return frame

    def reconstruct(self, project, options):
        if not capabilities()["sparse"]:
            raise EngineError(501, "COLMAP is not installed. Run: python -m pip install -r requirements.txt")
        used = [f for f in project["frames"] if f["selected"]]
        if len(used) < MIN_FRAMES:
            raise EngineError(409, f"Select at least {MIN_FRAMES} frames first. 30 or more is better.")
        self.start(project, {"step": "sparse", "names": [f["file"] for f in used], "sizes": [(f["width"], f["height"]) for f in used],
                             "ordered": project["frame_set"]["ordered"], **options.model_dump()},
                   lambda result: project.update(sparse=result), sparse=None)


def router(projects, allow):
    """The API. `allow(request, authorization, role)` must raise for anyone who may not see private footage."""
    api = APIRouter(prefix="/api/reconstruction")

    @api.get("")
    def overview(request: Request, authorization: str | None = Header(None)):
        allow(request, authorization, "viewer")
        return {"capabilities": capabilities(), "running": projects.running,
                "limits": {"video_bytes": MAX_VIDEO, "photo_bytes": MAX_PHOTO, "photos": MAX_PHOTOS, "min_frames": MIN_FRAMES},
                "projects": [projects.summary(p) for p in sorted(projects.items.values(), key=lambda p: -p["created"])]}

    @api.post("")
    def create(request: Request, body: NewProject, authorization: str | None = Header(None)):
        allow(request, authorization, "operator")
        return projects.create(body.name)

    @api.get("/{project_id}")
    def one(request: Request, project_id: str, authorization: str | None = Header(None)):
        allow(request, authorization, "viewer")
        return projects.get(project_id)

    @api.delete("/{project_id}")
    def delete(request: Request, project_id: str, authorization: str | None = Header(None)):
        allow(request, authorization, "operator")
        projects.delete(project_id)
        return {"deleted": project_id}

    @api.put("/{project_id}/file")
    async def upload(request: Request, project_id: str, authorization: str | None = Header(None)):
        """The body is the file itself. It is written to disk while it arrives, never held in memory."""
        allow(request, authorization, "operator")
        project = projects.get(project_id)
        projects.idle(project)
        part = projects.folder(project) / f"upload-{uuid.uuid4().hex}.part"
        if shutil.disk_usage(part.parent).free - int(request.headers.get("content-length") or MAX_VIDEO) < KEEP_FREE:
            raise EngineError(507, "Not enough free disk space.")
        kind, size, head = None, 0, b""
        try:
            with open(part, "wb") as out:
                async for chunk in request.stream():
                    if kind is None:
                        head += chunk[:16 - len(head)]
                        kind = file_type(head) if len(head) >= 12 else None
                    size += len(chunk)
                    limit = MAX_PHOTO if kind in PHOTO else MAX_VIDEO
                    if size > limit:
                        raise EngineError(413, f"This file is too large. The limit is {limit // 1024 ** 2} MB.")
                    out.write(chunk)
            if kind is None:
                raise EngineError(415, "This file is empty or damaged.")
            return await run_in_threadpool(projects.add_file, project, part, kind, size)
        finally:
            part.unlink(missing_ok=True)

    @api.post("/{project_id}/frames")
    def frames(request: Request, project_id: str, body: FrameOptions, authorization: str | None = Header(None)):
        allow(request, authorization, "operator")
        projects.take_frames(projects.get(project_id), body)
        return projects.get(project_id)

    @api.put("/{project_id}/frames/{name}")
    def choose(request: Request, project_id: str, name: str, body: FrameChoice, authorization: str | None = Header(None)):
        allow(request, authorization, "operator")
        return projects.choose(projects.get(project_id), name, body.selected)

    @api.post("/{project_id}/sparse")
    def sparse(request: Request, project_id: str, body: SparseOptions, authorization: str | None = Header(None)):
        allow(request, authorization, "operator")
        projects.reconstruct(projects.get(project_id), body)
        return projects.get(project_id)

    @api.post("/{project_id}/cancel")
    def cancel(request: Request, project_id: str, authorization: str | None = Header(None)):
        allow(request, authorization, "operator")
        projects.cancel(projects.get(project_id))
        return projects.get(project_id)

    @api.get("/{project_id}/files/{kind}/{name}")
    def file(request: Request, project_id: str, kind: str, name: str, authorization: str | None = Header(None)):
        allow(request, authorization, "viewer")
        project = projects.get(project_id)
        known = (kind in ("frames", "thumbs") and FRAME.fullmatch(name)) or (kind == "sparse" and name == "points.ply")
        folder = projects.folder(project) / kind
        if kind == "source" and project["source"] and name == project["source"].get("file"):
            known, folder = True, projects.folder(project)
        if not known or not (folder / name).is_file():
            raise EngineError(404, "This file does not exist.")
        return FileResponse(folder / name, headers={"Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff"})

    return api
