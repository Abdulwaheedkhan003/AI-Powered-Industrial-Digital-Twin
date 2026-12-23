"""Runs one reconstruction step in its own process, started by reconstruction.py inside the project folder.

    python recon_worker.py '{"step": "frames", ...}'

Every line for the server starts with @@ and holds JSON: {"p": 0..1, "text": ...}, {"done": result}
or {"error": message}. An empty message every two seconds shows that the server still listens; if it does
not, the process ends. (Waiting for the end of the input instead would block libraries on Windows.)
"""
import json
import os
import shutil
import sys
import threading
import time
import traceback

SPEAK = threading.Lock()


def say(message):
    with SPEAK:
        try:
            print("@@" + json.dumps(message), flush=True)
        except OSError:
            os._exit(3)                                # the server is gone


def heartbeat():
    while True:
        time.sleep(2)
        say({})


def run(job):
    def report(share, text):
        say({"p": round(min(1.0, max(0.0, share)), 3), "text": text})
    if job["step"] == "sparse":
        from sparse import reconstruct
        return reconstruct(job["names"], [tuple(s) for s in job["sizes"]], job["ordered"], job["quality"], report)
    from footage import extract, probe
    if job["step"] == "probe":
        return probe(job["source"])
    if job["step"] == "frames":
        shutil.rmtree("sparse", ignore_errors=True)    # features of the old frames must not be used for the new ones
        return extract(job["source"], ".", job["interval_s"], job["max_frames"], job["max_side"], report)
    raise ValueError(f"Unknown step {job['step']}")


if __name__ == "__main__":
    threading.Thread(target=heartbeat, daemon=True).start()
    try:
        say({"done": run(json.loads(sys.argv[1]))})
    except Exception as err:
        expected = type(err).__name__ in ("FootageError", "ReconstructionError")
        if not expected:
            traceback.print_exc()
        say({"error": str(err) if expected else f"{type(err).__name__}: {err}"})
    sys.stderr.flush()
    os._exit(0)
