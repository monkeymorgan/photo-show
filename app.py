"""Local slideshow page. Listens on 127.0.0.1 only."""
import errno, hashlib, hmac, json, os, re, secrets, subprocess, sys, threading, time
from pathlib import Path
from flask import Flask, abort, jsonify, request, send_file
from PIL import Image, ImageOps
import pillow_heif
import library, mac

HERE = Path(__file__).resolve().parent
ROOT = Path(os.environ.get("PHOTO_ROOT", "~/Pictures/2020s")).expanduser().resolve()
DATA = Path(os.environ.get("PHOTO_DATA", HERE / "data")).expanduser()
PORT = int(os.environ.get("PORT", 8790))
COPIES = Path(os.environ.get("PHOTO_COPIES", "~/Pictures/Photo Show Copies")).expanduser()
CACHE, CACHE_MAX, LONG_SIDE = DATA / "cache", 2_000_000_000, 2880
pillow_heif.register_heif_opener()
app = Flask(__name__, static_folder=str(HERE / "static"), static_url_path="/static")
app.config["SEND_FILE_MAX_AGE_DEFAULT"] = None
TOKEN = secrets.token_urlsafe(32)       # new each start; only our own page is given it
lock = threading.RLock()
making = [threading.Lock() for _ in range(4)]
items = {}
job = None                              # the latest "copy to a new folder"


@app.before_request
def only_this_page():
    """Refuse other websites: a wrong Host name, or an action without this start's token."""
    if request.host not in (f"127.0.0.1:{PORT}", f"localhost:{PORT}"):
        abort(403)
    if request.method not in ("GET", "HEAD") and not hmac.compare_digest(request.headers.get("X-Token", "").encode(), TOKEN.encode()):
        return jsonify(error="Photo Show was restarted. Reload this page."), 403


@app.errorhandler(ValueError)
@app.errorhandler(OSError)
def bad(e):
    if isinstance(e, PermissionError):
        return jsonify(error="macOS blocked access to the photos. Open System Settings > Privacy & Security > Files and Folders, "
                             "allow the app you started this from (such as Terminal), then start it again."), 403
    return jsonify(error=str(e)), 400


def read_json(name, default):
    p = DATA / name
    return json.loads(p.read_text()) if p.exists() else default


def write_json(name, value):
    DATA.mkdir(parents=True, exist_ok=True)
    tmp = DATA / f"{name}.{secrets.token_hex(4)}.tmp"
    tmp.write_text(json.dumps(value, indent=1))
    os.replace(tmp, DATA / name)


def item(i):
    with lock:
        if i not in items:
            abort(404)
        return items[i]


def view(p):
    return {k: p[k] for k in ("id", "rel", "taken", "source", "kind", "tags", "rotation")} | {"live": bool(p["live"])}


def slots():
    """Tags on keys 1 to 9, in the order they were first used."""
    return read_json("tag-keys.json", ["Favourite"])


@app.get("/")
def index():
    page = (HERE / "static/index.html").read_text().replace("SESSION_TOKEN", TOKEN)
    return page, 200, {"Cache-Control": "no-store", "X-Frame-Options": "DENY"}


@app.get("/api/photos")
def photos():
    global items
    with lock:
        items = library.scan(ROOT)
        return jsonify(root=str(ROOT), slots=slots(), undo=len(read_json("deleted.json", [])), photos=[view(p) for p in items.values()])


def converted(p):
    """A JPEG copy of a HEIC picture, because Chrome can't show HEIC. Kept in data/cache, up to CACHE_MAX."""
    out = CACHE / (hashlib.sha1(json.dumps([p["path"], p["stamp"]]).encode()).hexdigest() + ".jpg")
    with making[int(p["id"], 16) % len(making)]:
        if out.exists():
            os.utime(out)
            return out
        CACHE.mkdir(parents=True, exist_ok=True)
        with Image.open(p["path"]) as im:
            icc = im.info.get("icc_profile")
            im = ImageOps.exif_transpose(im).convert("RGB")
            im.thumbnail((LONG_SIDE, LONG_SIDE))
            tmp = out.with_suffix(f".{secrets.token_hex(4)}.tmp")
            im.save(tmp, "JPEG", quality=88, icc_profile=icc)
        os.replace(tmp, out)
    return out


def trim_cache():
    """Remove the least recently shown copies when the cache is over its limit."""
    if not CACHE.exists():
        return
    for t in CACHE.glob("*.tmp"):
        t.unlink(missing_ok=True)
    kept = 0
    for st, f in sorted(((f.stat(), f) for f in CACHE.glob("*.jpg")), key=lambda x: -x[0].st_mtime):
        kept += st.st_size
        if kept > CACHE_MAX:
            f.unlink(missing_ok=True)


@app.get("/media/<i>")
def media(i):
    p = item(i)
    if p["kind"] == "video":
        return send_file(p["path"], mimetype="video/mp4", conditional=True)     # Chrome plays .mov only under this name
    if p["path"].lower().endswith((".heic", ".heif")):
        return send_file(converted(p), mimetype="image/jpeg", conditional=True)
    return send_file(p["path"], conditional=True)


@app.get("/live/<i>")
def live(i):
    p = item(i)
    if not p["live"]:
        abort(404)
    return send_file(p["live"], mimetype="video/mp4", conditional=True)


@app.post("/api/tag/<i>")
def tag(i):
    p, body = item(i), request.get_json()
    name, on = re.sub(r"\s+", " ", str(body["tag"])).strip(), bool(body["on"])
    if not name or len(name) > 60:
        raise ValueError("A tag needs 1 to 60 characters.")
    with lock:
        name = next((t for q in items.values() for t in q["tags"] if t.casefold() == name.casefold()), name)
        keys = slots()
        name = next((t for t in keys if t.casefold() == name.casefold()), name)
        p["tags"] = mac.change_tag(p["path"], name, on)
        if on and name not in keys and len(keys) < 9:
            write_json("tag-keys.json", keys + [name])
    return jsonify(photo=view(p), slots=slots())


@app.post("/api/rotate/<i>")
def rotate(i):
    """Remembers a turn beside the photo, as an extended attribute. The picture itself is not rewritten."""
    p = item(i)
    with lock:
        turn = (p["rotation"] + (90 if request.get_json()["right"] else -90)) % 360
        mac.set_attr(p["path"], library.ROTATION, str(turn).encode() if turn else None)
        p["rotation"] = turn
    return jsonify(photo=view(p))


@app.post("/api/delete/<i>")
def delete(i):
    """Move a photo to the macOS Bin, with the video part of a Live Photo. Refuses a file that changed since it was listed."""
    p = item(i)
    with lock:
        if i not in items:
            raise ValueError("It was already deleted.")
        st = os.stat(p["path"])
        if [st.st_size, st.st_mtime_ns] != p["stamp"]:
            raise ValueError("This file changed since it was shown, so it was left alone. Reload the page first.")
        moved = []
        try:
            for path in filter(None, (p["path"], p["live"])):
                moved.append([mac.trash(path), path])
        except (OSError, subprocess.SubprocessError) as e:
            for where, path in moved:
                mac.put_back(where, path)
            raise ValueError(f"It could not be moved to the Bin, so it was left where it is ({e}).")
        log = read_json("deleted.json", [])
        write_json("deleted.json", (log + [dict(photo=p, moved=moved, at=time.time())])[-200:])
        del items[i]
    return jsonify(ok=True)


@app.post("/api/undo")
def undo():
    """Put the last deleted photo back. Works after a restart too, until the Bin is emptied."""
    with lock:
        log = read_json("deleted.json", [])
        if not log:
            raise ValueError("There is nothing to put back.")
        last, problem = log[-1], None
        for where, path in last["moved"]:
            if os.path.exists(path) and not (where and os.path.exists(where)):
                continue                            # already put back, for example from Finder
            try:
                mac.put_back(where, path)
            except ValueError as e:
                problem = problem or str(e)
        write_json("deleted.json", log[:-1])
        if problem:
            raise ValueError(f"{Path(last['photo']['rel']).name}: {problem}")
        p = last["photo"]
        items[p["id"]] = p
    return jsonify(photo=view(p))


# --- Copying the filtered photos to a new folder. The originals are only read.

def new_folder(parent, name):
    """Make a folder that wasn't there before: 'Name', or 'Name 2' and so on if that is taken."""
    name = re.sub(r"[/:\x00-\x1f]+", "-", name).strip(" .-")[:100].strip()
    if not name:
        raise ValueError("Give the new folder a name.")
    if (parent / name).resolve().is_relative_to(ROOT):
        raise ValueError("Choose a place outside your photo folder, or the copies would join the slideshow.")
    parent.mkdir(parents=True, exist_ok=True)
    n = 1
    while True:
        folder = parent / (name if n == 1 else f"{name} {n}")
        try:
            folder.mkdir()
            return folder
        except FileExistsError:
            n += 1


def copy_names(p, used):
    """[from, new name] for a photo, keeping a Live Photo's two names alike. The same name from two sources gets ' (2)'."""
    files = [Path(f) for f in (p["path"], p["live"]) if f]
    n = 1
    while True:
        names = [f.stem + ("" if n == 1 else f" ({n})") + f.suffix for f in files]
        if not any(x.casefold() in used for x in names):
            used.update(x.casefold() for x in names)
            return list(zip(files, names))
        n += 1


def run_copy(j, photos):
    used = set()
    try:
        for p in photos:
            if j["stop"]:
                j["state"] = "stopped"
                return
            made = []
            try:
                for path, name in copy_names(p, used):
                    mac.copy(path, Path(j["folder"]) / name)
                    made.append(Path(j["folder"]) / name)
                j["done"] += 1
            except OSError as e:
                for f in made:                  # no half of a Live Photo
                    f.unlink(missing_ok=True)
                if e.errno in (errno.ENOSPC, errno.EDQUOT) or not os.path.isdir(j["folder"]):
                    raise
                j["failed"].append(p["rel"])
        j["state"] = "done"
    except Exception as e:                      # the page must always learn that it ended
        j.update(state="error", error="The disk is full." if getattr(e, "errno", 0) in (errno.ENOSPC, errno.EDQUOT) else str(e))


def job_view():
    return jsonify(job=job and {k: job[k] for k in ("state", "done", "total", "folder", "failed", "error")}, parent=str(COPIES))


@app.get("/api/copy")
def copy_state():
    return job_view()


@app.post("/api/copy")
def copy_start():
    global job
    body = request.get_json()
    with lock:
        if job and job["state"] == "copying":
            raise ValueError("Another copy is still running.")
        photos = [items[i] for i in dict.fromkeys(body["ids"]) if i in items]
        if not photos:
            raise ValueError("There are no photos to copy.")
        folder = new_folder(Path(body.get("parent") or COPIES).expanduser(), str(body["name"]))
        job = dict(state="copying", done=0, total=len(photos), folder=str(folder), failed=[], error=None, stop=False)
        threading.Thread(target=run_copy, args=(job, photos), daemon=True).start()
    return job_view()


@app.post("/api/copy/stop")
def copy_stop():
    if job:
        job["stop"] = True
    return job_view()


@app.post("/api/copy/reveal")
def copy_reveal():
    if job:
        subprocess.run(["open", job["folder"]], check=False, timeout=20)
    return jsonify(ok=True)


@app.post("/api/choose-folder")
def choose_folder():
    return jsonify(path=mac.choose_folder())


@app.post("/api/reveal/<i>")
def reveal(i):
    subprocess.run(["open", "-R", item(i)["path"]], check=False, timeout=20)
    return jsonify(ok=True)


if __name__ == "__main__":
    trim_cache()
    print(f"Photo Show: http://127.0.0.1:{PORT}   photos: {ROOT}   Ctrl+C stops it", flush=True)
    import logging
    logging.getLogger("werkzeug").setLevel(logging.ERROR)
    sys.modules["flask.cli"].show_server_banner = lambda *a: None
    app.run("127.0.0.1", PORT, threaded=True)
