"""Reconstruction tests on generated footage with known camera positions.

What these prove: frames are chosen as documented, COLMAP really runs and finds the true camera
positions, failures are reported as failures, and private footage stays private. What they do not
prove: that films of real machines, with shiny or plain surfaces, can be reconstructed.
"""
import json
import time

import pytest
from fastapi.testclient import TestClient

from footage_maker import Scene, align_error, circle, cv2, np, write_video

import footage
import reconstruction
from engine import EngineError
from main import create_app
from reconstruction import Projects, file_type
from settings import Settings

N = 36


def quiet(*_):
    pass


@pytest.fixture(scope="module")
def scene():
    return Scene()


@pytest.fixture(scope="module")
def walk(scene):
    eyes = circle(N)
    return eyes, [scene.shot(e) for e in eyes]


def make_client(tmp_path, client=("127.0.0.1", 50000), base_url="http://127.0.0.1", **settings):
    s = Settings(secret="s", admin_password="admin-pw", operator_password="op-pw", data_dir=tmp_path, **{"open_local": True, **settings})
    return TestClient(create_app(s, run_loop=False), client=client, base_url=base_url)


@pytest.fixture
def api(tmp_path):
    with make_client(tmp_path) as c:
        yield c


def new_project(api, data=None):
    project = api.post("/api/reconstruction", json={"name": "Test machine"}).json()
    if data is not None:
        r = api.put(f"/api/reconstruction/{project['id']}/file", content=data)
        assert r.status_code == 200, r.text
    return f"/api/reconstruction/{project['id']}"


def wait(api, url, until=lambda job: job["state"] != "RUNNING", limit=120):
    end = time.time() + limit
    while time.time() < end:
        project = api.get(url).json()
        if until(project["job"]):
            return project
        time.sleep(0.1)
    raise AssertionError(f"not finished after {limit} s: {project['job']}")


# ---- choosing frames ---------------------------------------------------------
def test_blurred_and_repeated_frames_are_left_out(walk, tmp_path):
    _, images = walk
    kernel = np.zeros((25, 25), np.float32)
    kernel[12] = 1 / 25                                      # the smear of a fast sideways movement
    clip = images[:12] + [cv2.filter2D(i, -1, kernel) for i in images[12:16]] + images[16:24] + [images[23]] * 8
    result = footage.extract(write_video(tmp_path / "a.mp4", clip), tmp_path, 0.1, 100, 1600, quiet)
    verdicts = [f["verdict"] for f in result["frames"]]
    assert verdicts == ["OK"] * 12 + ["BLURRED"] * 4 + ["OK"] * 8 + ["DUPLICATE"] * 8
    assert [f["selected"] for f in result["frames"]] == [v == "OK" for v in verdicts]
    assert result["frames"][16]["gap"] and any("too fast at 2 s" in a for a in result["advice"])
    assert len(list((tmp_path / "frames").iterdir())) == len(list((tmp_path / "thumbs").iterdir())) == 32


def test_the_sharpest_frame_of_an_interval_is_taken(walk, tmp_path):
    _, images = walk
    clip = [i if n % 4 == 2 else cv2.GaussianBlur(i, (0, 0), 4) for n, i in enumerate(images)]
    result = footage.extract(write_video(tmp_path / "a.mp4", clip), tmp_path, 0.4, 100, 1600, quiet)
    assert [round(f["t"] * 10) % 4 for f in result["frames"]] == [2] * 9


def test_a_long_video_is_covered_to_its_end_and_sizes_are_limited(walk, tmp_path):
    _, images = walk
    result = footage.extract(write_video(tmp_path / "a.avi", images), tmp_path, 0.1, 10, 320, quiet)
    assert result["interval_changed"] and result["interval_s"] == pytest.approx(0.36, abs=0.01)
    assert len(result["frames"]) == 10 and result["frames"][-1]["t"] > 3.0
    assert cv2.imread(str(tmp_path / "frames" / "00001.jpg")).shape == (240, 320, 3)


def test_dark_and_plain_footage_is_refused_with_advice(walk, tmp_path):
    _, images = walk
    result = footage.extract(write_video(tmp_path / "a.mp4", [(i * 0.1).astype(np.uint8) for i in images[:10]]), tmp_path, 0.1, 50, 1600, quiet)
    assert {f["verdict"] for f in result["frames"]} == {"DARK"} and any("too dark" in a for a in result["advice"])
    plain = [np.full_like(images[0], 128)] * 10
    result = footage.extract(write_video(tmp_path / "b.mp4", plain), tmp_path, 0.1, 50, 1600, quiet)
    assert not any(f["selected"] for f in result["frames"])


def test_file_types_are_recognised_by_content():
    assert file_type(b"\x00\x00\x00\x18ftypisom0000") == ".mp4" and file_type(b"\x00\x00\x00\x14ftypqt  0000") == ".mov"
    assert file_type(b"RIFF\x00\x00\x00\x00AVI LIST") == ".avi" and file_type(b"\xff\xd8\xff\xe0" + b"0" * 12) == ".jpg"
    for bad in (b"#EXTM3U\n#EXT-X-T", b"ffconcat version", b"\x00\x00\x00\x18ftypheic0000", b"RIFF\x00\x00\x00\x00WAVEfmt ", b"MZ" + b"\x00" * 14):
        with pytest.raises(EngineError) as err:
            file_type(bad)
        assert err.value.status == 415


# ---- the whole way, through the API ------------------------------------------
def test_video_to_camera_positions_with_stop_and_resume(api, walk, tmp_path):
    eyes, images = walk
    url = new_project(api, write_video(tmp_path / "walk.mp4", images).read_bytes())
    source = api.get(url).json()["source"]
    assert (source["width"], source["height"], source["duration_s"]) == (640, 480, 3.6)
    assert api.get(f"{url}/files/source/source.mp4", headers={"Range": "bytes=0-9"}).status_code == 206      # the browser can seek
    assert api.post(f"{url}/sparse", json={}).status_code == 409                                            # no frames yet

    assert api.post(f"{url}/frames", json={"interval_s": 0.1}).status_code == 200
    project = wait(api, url)
    assert project["job"]["state"] == "DONE" and sum(f["selected"] for f in project["frames"]) == N
    assert api.get(f"{url}/files/thumbs/00001.jpg").headers["content-type"] == "image/jpeg"
    assert api.put(f"{url}/frames/00036.jpg", json={"selected": False}).json()["selected"] is False

    # stop in the middle, then continue
    api.post(f"{url}/sparse", json={"quality": "fast"})
    assert api.post(f"{url}/frames", json={}).status_code == 409 and api.delete(url).status_code == 409
    wait(api, url, lambda job: job["progress"] > 0.2 or job["state"] != "RUNNING")
    process = api.app.state.projects.process
    assert api.post(f"{url}/cancel").json()["job"]["state"] == "CANCELLED"
    assert process.wait(10) is not None
    while api.app.state.projects.running:
        time.sleep(0.05)
    assert api.get(url).json()["sparse"] is None                 # a stopped run shows no result

    assert api.post(f"{url}/sparse", json={"quality": "fast"}).status_code == 200
    project = wait(api, url)
    result = project["sparse"]
    assert project["job"]["state"] == "DONE", project["job"]
    assert result["verdict"] == "GOOD" and result["frames"] == result["placed"] == N - 1 and result["points"] > 1000
    truth = [eyes[round(next(f for f in project["frames"] if f["file"] == c["file"])["t"] * 10)] for c in result["cameras"]]
    assert align_error([c["center"] for c in result["cameras"]], truth) < 0.034          # 1 % of the distance to the machine
    ply = api.get(f"{url}/files/sparse/points.ply").content
    assert ply.startswith(b"ply") and f"element vertex {result['points']}".encode() in ply[:400]

    api.put(f"{url}/frames/00001.jpg", json={"selected": False})
    assert api.get(url).json()["sparse"]["outdated"]
    assert api.delete(url).status_code == 200 and not (tmp_path / "reconstruction" / url.split("/")[-1]).exists()


def test_turning_on_the_spot_is_reported_as_a_failure(api, scene, tmp_path):
    """Without a change of place there is no depth. The answer must be an error, not an invented model."""
    images = [scene.shot((3.4, 0, 1.7), (0.15, y, 0.5)) for y in np.linspace(-1.2, 1.2, 14)]
    url = new_project(api, write_video(tmp_path / "turn.mp4", images).read_bytes())
    api.post(f"{url}/frames", json={"interval_s": 0.1})
    wait(api, url)
    api.post(f"{url}/sparse", json={"quality": "fast"})
    project = wait(api, url)
    assert project["job"]["state"] == "FAILED" and project["sparse"] is None
    assert "turned on the spot" in project["job"]["error"]


def test_little_movement_is_marked_as_uncertain(api, scene, tmp_path):
    images = [scene.shot((3.4, y, 1.7)) for y in np.linspace(-0.15, 0.15, 14)]
    url = new_project(api, write_video(tmp_path / "slide.mp4", images).read_bytes())
    api.post(f"{url}/frames", json={"interval_s": 0.1})
    for frame in wait(api, url)["frames"]:
        api.put(f"{url}/frames/{frame['file']}", json={"selected": True})        # some are left out as the same view
    api.post(f"{url}/sparse", json={"quality": "fast"})
    project = wait(api, url)
    assert project["job"]["state"] == "DONE", project["job"]
    assert project["sparse"]["verdict"] == "PARTIAL" and any("moved very little" in n for n in project["sparse"]["notes"])


def test_photos_are_collected_and_checked(api, walk):
    _, images = walk
    url = new_project(api)
    for image in images[:6]:
        assert api.put(f"{url}/file", content=cv2.imencode(".jpg", image)[1].tobytes()).status_code == 200
    assert api.get(url).json()["source"]["count"] == 6
    api.post(f"{url}/frames", json={})
    project = wait(api, url)
    assert len(project["frames"]) == 6 and project["frame_set"]["ordered"] is False and project["frame_set"]["interval_s"] is None


# ---- things that go wrong ----------------------------------------------------
def test_damaged_and_foreign_files_are_refused_and_removed(api, tmp_path, monkeypatch):
    url = new_project(api)
    folder = tmp_path / "reconstruction" / url.split("/")[-1]
    for data, status in ((b"", 415), (b"hello, this is text", 415), (b"\x00\x00\x00\x18ftypisom" + b"\x01" * 5000, 422)):
        assert api.put(f"{url}/file", content=data).status_code == status
    monkeypatch.setattr(reconstruction, "MAX_PHOTO", 1000)
    assert api.put(f"{url}/file", content=b"\xff\xd8\xff" + b"0" * 5000).status_code == 413
    monkeypatch.setattr(reconstruction, "KEEP_FREE", 10 ** 18)
    assert api.put(f"{url}/file", content=b"\xff\xd8\xff" + b"0" * 500).status_code == 507
    assert [p.name for p in folder.iterdir()] == ["project.json"]
    assert api.post(f"{url}/frames", json={}).status_code == 409


def test_only_known_files_can_be_read(api, walk, tmp_path):
    url = new_project(api, write_video(tmp_path / "a.mp4", walk[1][:5]).read_bytes())
    for path in ("source/project.json", "source/worker.log", "sparse/database.db", "frames/..%2Fproject.json", "frames/%2e%2e%5cproject.json",
                 "..%2F/project.json", "thumbs/00001.jpg"):
        r = api.get(f"{url}/files/{path}")
        assert r.status_code == 404 or "Test machine" not in r.text, path
    assert api.get("/api/reconstruction/..%2F..").status_code == 404


def test_a_crashed_worker_is_reported_and_the_next_job_can_start(api, walk, tmp_path):
    url = new_project(api, write_video(tmp_path / "a.mp4", walk[1]).read_bytes())
    api.post(f"{url}/frames", json={"interval_s": 0.1})
    projects = api.app.state.projects
    projects.process.kill()                              # stands in for a crash of the native code
    project = wait(api, url)
    assert project["job"]["state"] == "FAILED" and "ended unexpectedly" in project["job"]["error"] and project["frames"] == []
    while projects.running:
        time.sleep(0.05)
    assert api.post(f"{url}/frames", json={"interval_s": 0.1}).status_code == 200
    assert wait(api, url)["job"]["state"] == "DONE"


def test_a_job_cut_off_by_a_restart_is_shown_as_interrupted(tmp_path):
    first = Projects(tmp_path)
    project = first.create("Pump")
    project["job"] = {"step": "sparse", "state": "RUNNING", "progress": 0.4}
    first.save(project)
    (tmp_path / "reconstruction" / "broken").mkdir()
    (tmp_path / "reconstruction" / "broken" / "project.json").write_text("{", encoding="utf-8")
    again = Projects(tmp_path)
    assert list(again.items) == [project["id"]] and again.get(project["id"])["job"]["state"] == "INTERRUPTED"
    json.dumps(again.summary(again.get(project["id"])))


def test_footage_is_private_even_on_an_open_deployment(tmp_path):
    with make_client(tmp_path, client=("203.0.113.9", 50000), base_url="http://demo.example", open_access=True) as visitor:
        assert visitor.get("/api/snapshot").status_code == 200
        assert visitor.get("/api/reconstruction").status_code == 403
        assert visitor.post("/api/reconstruction", json={"name": "x"}).status_code == 403
        token = visitor.post("/api/auth/login", json={"username": "operator", "password": "op-pw"}).json()["token"]
        assert visitor.post("/api/reconstruction", json={"name": "x"}, headers={"Authorization": f"Bearer {token}"}).status_code == 200


def test_other_web_pages_cannot_use_the_reconstruction_data(api, tmp_path):
    assert api.get("/api/reconstruction", headers={"Origin": "http://localhost:5173"}).status_code == 200
    assert api.get("/api/reconstruction", headers={"Origin": "https://other.vercel.app"}).status_code == 403
    with make_client(tmp_path / "2", base_url="http://rebound.example") as c:          # a foreign name that points to this computer
        assert c.get("/api/reconstruction").status_code == 403
