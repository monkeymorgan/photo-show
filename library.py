"""Reads the photo folder: YEAR/"YEAR Source"/(optional "MM Month")/YYYY-MM-DD_HH-MM-SS*.ext"""
import hashlib, os, re
from datetime import datetime
from pathlib import Path
import mac

PHOTO = {".jpg", ".jpeg", ".png", ".heic", ".heif", ".gif", ".webp"}
VIDEO = {".mov", ".mp4", ".m4v"}
ROTATION = "photo-show.rotation"
STAMP = re.compile(r"(\d{4})-(\d\d)-(\d\d)[_ T](\d\d)[-.:](\d\d)[-.:](\d\d)")
YEAR = re.compile(r"(?:19|20)\d\d")


def taken(rel, mtime):
    """When it was taken, from the file name, or the file's own time if the name has none."""
    m = STAMP.match(Path(rel).name)
    if m:
        try:
            return datetime(*map(int, m.groups())).isoformat()
        except ValueError:
            pass
    return datetime.fromtimestamp(mtime).replace(microsecond=0).isoformat()


def source(rel):
    """'2026/2026 Alex Recents/...' gives 'Alex Recents'. The folder under the year folder names the source."""
    folders = Path(rel).parts[:-1]
    for i, f in enumerate(folders):
        if YEAR.fullmatch(f):
            folders = folders[i + 1:]
            break
    if not folders:
        return "Other"
    return re.sub(r"^(?:19|20)\d\d[ _-]+", "", folders[0]) or "Other"


def rotation(path):
    raw = mac.get_attr(path, ROTATION)
    return int(raw) if raw in (b"90", b"180", b"270") else 0


def scan(root):
    """Every photo and video as {id: item}. An iPhone Live Photo (picture and .MOV with one name) is one item."""
    root, found = Path(root), {}
    if not root.is_dir():
        raise ValueError(f"There is no folder at {root}")
    errors = []
    for d, dirs, names in os.walk(root, onerror=errors.append):
        dirs[:] = [n for n in dirs if not n.startswith(".") and not n.endswith("library")]
        for n in names:
            stem, ext = os.path.splitext(n)
            if n.startswith(".") or ext.lower() not in PHOTO | VIDEO or os.path.islink(os.path.join(d, n)):
                continue
            found.setdefault(os.path.join(d, stem), []).append(ext)
    if errors and not found:
        raise PermissionError(str(errors[0]))
    items = {}
    for stem, exts in found.items():
        photos = [e for e in exts if e.lower() in PHOTO]
        movs = [e for e in exts if e.lower() == ".mov"]
        live = movs[0] if len(photos) == 1 and len(movs) == 1 else None
        for e in exts:
            if e == live:
                continue
            path = stem + e
            try:
                st = os.stat(path)
            except OSError:
                continue
            rel = os.path.relpath(path, root)
            i = hashlib.sha1(rel.encode()).hexdigest()[:16]
            items[i] = dict(id=i, path=path, rel=rel, taken=taken(rel, st.st_mtime), source=source(rel),
                            kind="video" if e.lower() in VIDEO else "photo", tags=mac.tags(path), rotation=rotation(path),
                            live=stem + live if live else None, stamp=[st.st_size, st.st_mtime_ns])
    return items
