import errno, os, sys, tempfile, time, unittest
from pathlib import Path
from unittest import mock
TMP = Path(tempfile.mkdtemp(prefix="photo-show-test-")).resolve()
os.environ.update(PHOTO_ROOT=str(TMP / "photos"), PHOTO_DATA=str(TMP / "data"), PHOTO_COPIES=str(TMP / "copies"))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from PIL import Image
import app, library, mac

HOST = f"http://127.0.0.1:{app.PORT}"


class Base(unittest.TestCase):
    def setUp(self):
        self.bin = TMP / f"bin-{self.id().split('.')[-1]}"
        self.bin.mkdir()
        self.dir = TMP / "photos/2026/2026 Alex Recents"
        for f in list((TMP / "photos").rglob("*")) if (TMP / "photos").exists() else []:
            f.is_file() and f.unlink()
        (app.DATA / "deleted.json").unlink(missing_ok=True)
        (app.DATA / "tag-keys.json").unlink(missing_ok=True)
        self.dir.mkdir(parents=True, exist_ok=True)
        self.pic = self.dir / "2026-01-02_03-04-05_IMG_0001.HEIC"
        Image.new("RGB", (64, 48), "orange").save(self.pic, "HEIF")
        p = mock.patch.object(mac, "trash", self.pretend_trash)
        p.start(); self.addCleanup(p.stop)
        self.client = app.app.test_client()

    def pretend_trash(self, path):
        to = self.bin / Path(path).name
        os.rename(path, to)
        return str(to)

    def get(self, path):
        return self.client.get(path, base_url=HOST)

    def post(self, path, data=None, token=None):
        return self.client.post(path, json=data or {}, base_url=HOST, headers={"X-Token": token or app.TOKEN})

    def one(self):
        return self.get("/api/photos").json["photos"][0]


class Reading(Base):
    def test_layouts(self):
        self.assertEqual(library.source("2026/2026 Sam Camera/04 April/2026-04-04_11-11-59.mp4"), "Sam Camera")
        self.assertEqual(library.source("2026/2026 Alex Recents/x.jpg"), "Alex Recents")
        self.assertEqual(library.source("2026/x.jpg"), "Other")
        self.assertEqual(library.taken("2026-04-04_11-11-59_1.jpg", 0), "2026-04-04T11:11:59")
        self.assertTrue(library.taken("holiday.jpg", 86400 * 365).startswith("1971-01-01"))
        self.assertTrue(library.taken("2026-13-44_11-11-59.jpg", 86400 * 365).startswith("1971"))

    def test_live_photo_is_one_item_but_mp4_is_not_paired(self):
        self.pic.with_suffix(".MOV").write_bytes(b"m")
        (self.dir / "2026-01-01_10-00-00.jpg").write_bytes(b"j")
        (self.dir / "2026-01-01_10-00-00.mp4").write_bytes(b"v")
        items = library.scan(app.ROOT).values()
        self.assertEqual(sorted((p["kind"], bool(p["live"])) for p in items), [("photo", False), ("photo", True), ("video", False)])

    def test_heic_is_shown_as_jpeg_and_original_is_untouched(self):
        before = self.pic.read_bytes()
        r = self.get("/media/" + self.one()["id"])
        self.assertEqual((r.status_code, r.mimetype, r.data[:2]), (200, "image/jpeg", b"\xff\xd8"))
        self.assertEqual(self.pic.read_bytes(), before)

    def test_other_sites_are_refused(self):
        i = self.one()["id"]
        self.assertEqual(self.client.get("/api/photos", base_url="http://evil.example").status_code, 403)
        self.assertEqual(self.post(f"/api/delete/{i}", token="wrong").status_code, 403)
        self.assertTrue(self.pic.exists())


class Changing(Base):
    def test_tags_are_finder_tags_and_keep_others(self):
        import plistlib
        mac.set_attr(self.pic, mac.TAGS, plistlib.dumps(["Red\n6"], fmt=plistlib.FMT_BINARY))
        before, i = self.pic.stat(), self.one()["id"]
        r = self.post(f"/api/tag/{i}", {"tag": " Print  me ", "on": True}).json
        self.assertEqual((r["photo"]["tags"], r["slots"]), (["Red", "Print me"], ["Favourite", "Print me"]))
        self.assertEqual(plistlib.loads(mac.get_attr(self.pic, mac.TAGS)), ["Red\n6", "Print me"])
        self.assertEqual(self.post(f"/api/tag/{i}", {"tag": "print me", "on": False}).json["photo"]["tags"], ["Red"])
        self.assertEqual((self.pic.stat().st_size, self.pic.stat().st_mtime_ns), (before.st_size, before.st_mtime_ns))
        self.post(f"/api/tag/{i}", {"tag": "Red", "on": False})
        self.assertIsNone(mac.get_attr(self.pic, mac.TAGS))

    def test_rotation_is_remembered_without_rewriting(self):
        before, i = self.pic.read_bytes(), self.one()["id"]
        self.post(f"/api/rotate/{i}", {"right": False})
        self.assertEqual((self.one()["rotation"], self.pic.read_bytes()), (270, before))
        self.post(f"/api/rotate/{i}", {"right": True})
        self.assertEqual(self.one()["rotation"], 0)

    def test_delete_and_undo_take_both_parts_of_a_live_photo(self):
        mov = self.pic.with_suffix(".MOV"); mov.write_bytes(b"m")
        i = self.one()["id"]
        self.assertEqual(self.post(f"/api/delete/{i}").status_code, 200)
        self.assertEqual((self.pic.exists(), mov.exists(), len(list(self.bin.iterdir()))), (False, False, 2))
        self.assertEqual(self.post("/api/undo").json["photo"]["id"], i)
        self.assertTrue(self.pic.exists() and mov.exists())
        self.assertEqual(self.post("/api/undo").status_code, 400)

    def test_half_a_delete_is_undone(self):
        self.pic.with_suffix(".MOV").write_bytes(b"m")
        i = self.one()["id"]
        def only_first(path):
            if str(path).endswith(".MOV"): raise OSError("no")
            return self.pretend_trash(path)
        with mock.patch.object(mac, "trash", only_first):
            self.assertEqual(self.post(f"/api/delete/{i}").status_code, 400)
        self.assertTrue(self.pic.exists())

    def test_a_changed_file_is_not_deleted(self):
        i = self.one()["id"]
        self.pic.write_bytes(b"something new")
        self.assertEqual(self.post(f"/api/delete/{i}").status_code, 400)
        self.assertTrue(self.pic.exists())

    def test_undo_never_replaces_a_file(self):
        self.post(f"/api/delete/{self.one()['id']}")
        self.pic.write_bytes(b"new")
        self.assertEqual(self.post("/api/undo").status_code, 400)
        self.assertEqual(self.pic.read_bytes(), b"new")


class Copying(Base):
    def copy(self, name="Trip", **more):
        ids = [p["id"] for p in self.get("/api/photos").json["photos"]]
        r = self.post("/api/copy", dict(ids=ids, name=name, **more))
        if r.status_code != 200:
            return r
        for _ in range(500):
            j = self.get("/api/copy").json["job"]
            if j["state"] != "copying":
                return j
            time.sleep(.01)
        self.fail("the copy did not end")

    def test_copies_keep_tags_dates_and_live_video_and_leave_originals(self):
        self.pic.with_suffix(".MOV").write_bytes(b"m")
        os.utime(self.pic, (1e9, 1e9))
        mac.change_tag(self.pic, "Print", True)
        before = self.pic.read_bytes()
        j = self.copy()
        out = Path(j["folder"])
        self.assertEqual((j["state"], j["done"], j["failed"]), ("done", 1, []))
        self.assertEqual(sorted(f.suffix for f in out.iterdir()), [".HEIC", ".MOV"])
        new = out / self.pic.name
        self.assertEqual((new.read_bytes(), mac.tags(new), new.stat().st_mtime), (before, ["Print"], 1e9))
        new.write_bytes(b"changed copy")
        self.assertEqual((self.pic.read_bytes(), mac.tags(self.pic)), (before, ["Print"]))

    def test_same_name_from_two_sources_and_a_taken_folder_name(self):
        other = TMP / "photos/2026/2026 Sam Camera"; other.mkdir(exist_ok=True)
        (other / self.pic.name.lower()).write_bytes(b"other")
        first, second = self.copy("Two/names"), self.copy("Two/names")
        self.assertEqual(len(list(Path(first["folder"]).iterdir())), 2)
        self.assertEqual([Path(j["folder"]).name for j in (first, second)], ["Two-names", "Two-names 2"])

    def test_bad_places_and_names_are_refused(self):
        for name, more in ((" .. ", {}), ("x", dict(parent=str(TMP / "photos/2026")))):
            self.assertEqual(self.copy(name, **more).status_code, 400)
        self.assertFalse((TMP / "photos/2026/x").exists())

    def test_one_bad_file_is_reported_but_a_full_disk_ends_it(self):
        self.pic.with_suffix(".MOV").write_bytes(b"m")
        real = mac.copy
        for code, state in ((errno.EIO, "done"), (errno.ENOSPC, "error")):
            def fail(path, to):
                if str(path).endswith(".MOV"): raise OSError(code, "no")
                real(path, to)
            with mock.patch.object(mac, "copy", fail):
                j = self.copy()
            self.assertEqual((j["state"], j["done"], list(Path(j["folder"]).iterdir())), (state, 0, []))


if __name__ == "__main__":
    unittest.main()
