"""Small macOS jobs: move a file to the Bin and back, and read and write Finder tags."""
import ctypes, json, os, plistlib, subprocess

_libc = ctypes.CDLL(None, use_errno=True)
for _f in (_libc.getxattr, _libc.setxattr):
    _f.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_char_p, ctypes.c_size_t, ctypes.c_uint32, ctypes.c_int]
_libc.getxattr.restype = ctypes.c_ssize_t
_libc.removexattr.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_int]
ENOATTR = 93
TAGS = "com.apple.metadata:_kMDItemUserTags"     # what Finder and Spotlight use


def get_attr(path, name):
    """An extended attribute's bytes, or None when the file doesn't have it."""
    p, n = os.fsencode(path), name.encode()
    size = _libc.getxattr(p, n, None, 0, 0, 0)
    if size < 0:
        return None
    buf = ctypes.create_string_buffer(size)
    size = _libc.getxattr(p, n, buf, size, 0, 0)
    return buf.raw[:size] if size >= 0 else None


def set_attr(path, name, value):
    p, n = os.fsencode(path), name.encode()
    if value is None:
        bad = _libc.removexattr(p, n, 0) and ctypes.get_errno() != ENOATTR
    else:
        bad = _libc.setxattr(p, n, value, len(value), 0, 0)
    if bad:
        e = ctypes.get_errno()
        raise OSError(e, os.strerror(e), str(path))


def _raw_tags(path):
    raw = get_attr(path, TAGS)
    try:
        return [t for t in plistlib.loads(raw) if isinstance(t, str)] if raw else []
    except (plistlib.InvalidFileException, ValueError, TypeError):
        return []


def tags(path):
    """Finder tag names. Finder stores each as "name" or "name<newline>colour number"."""
    return [t.split("\n")[0] for t in _raw_tags(path)]


def change_tag(path, tag, on):
    """Add or remove one tag and keep the others, with their colours, as they are."""
    raw = [t for t in _raw_tags(path) if t.split("\n")[0].casefold() != tag.casefold()]
    if on:
        raw.append(tag)
    set_attr(path, TAGS, plistlib.dumps(raw, fmt=plistlib.FMT_BINARY) if raw else None)
    return tags(path)


_libc.copyfile.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_void_p, ctypes.c_uint32]
COPY_ALL, COPY_CLONE = 0xF, 1 << 24          # copyfile.h: contents, dates and tags; clone where the disk can


def copy(path, to):
    """Copy a file with its dates and tags. On the same disk it is an APFS clone, which takes no extra space.
    Never replaces a file, and leaves no half-made copy behind."""
    if os.path.lexists(to):
        raise FileExistsError(17, "There is already a file there", str(to))
    if _libc.copyfile(os.fsencode(path), os.fsencode(to), None, COPY_ALL | COPY_CLONE):
        e = ctypes.get_errno()
        if os.path.lexists(to):
            os.unlink(to)
        raise OSError(e, os.strerror(e), str(path))


def choose_folder():
    """The normal macOS folder picker. None when cancelled."""
    r = subprocess.run(["osascript", "-e", "activate", "-e", 'POSIX path of (choose folder with prompt "Put the new folder in")'],
                       capture_output=True, text=True)
    return r.stdout.strip() or None


TRASH = """ObjC.import('Foundation')
function run(a) {
  const u = $.NSURL.fileURLWithPath($(a[0])), o = $(), e = $()
  const ok = $.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError(u, o, e)
  return JSON.stringify(ok ? { path: o.isNil() ? null : ObjC.unwrap(o.path) } : { error: ObjC.unwrap(e.localizedDescription) })
}"""


def trash(path):
    """Move one file to the Bin and return where it went. There is no fallback to deleting."""
    r = subprocess.run(["osascript", "-l", "JavaScript", "-e", TRASH, str(path)], capture_output=True, text=True, timeout=60)
    try:
        out = json.loads(r.stdout)
    except ValueError:
        raise OSError(r.stderr.strip()[:300] or "macOS gave no answer")
    if "error" in out:
        raise OSError(out["error"])
    return out["path"]


def put_back(where, path):
    """Move a file from the Bin to where it was. Never replaces a file."""
    if os.path.lexists(path):
        raise ValueError(f"There is already a file at {path}, so nothing was moved.")
    try:
        os.rename(where, path)
    except FileNotFoundError:
        raise ValueError("It is no longer in the Bin.")
    except (OSError, TypeError):
        raise ValueError("macOS did not let this app take it out of the Bin. Open the Bin, right-click the file and choose Put Back.")
