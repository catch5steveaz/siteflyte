"""python3 -m unittest processing/test_process.py (needs pyproj and numpy; ODX itself isn't needed)."""
import json
import math
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("TOPFLIGHT_ODX", "/none")
import process
import split

JOB = {"version": 1, "site": {"code": "HALO", "name": "Halo WIPP"}, "date": "2026-12-01", "center": [-104.15, 32.4],
       "crs": {"code": "EPSG:6531", "unit": "ftUS", "vUnit": "ftUS", "vDatum": "none"},
       "gcps": [{"name": "GCP 1", "role": "gcp", "x": 597920.578, "y": 509299.868, "z": 3270.5,
                 "marks": [{"photo": "a/1.JPG", "px": 10, "py": 20}]},
                {"name": "CK1", "role": "check", "x": 597920, "y": 509299, "z": 3270, "marks": [{"photo": "a/1.JPG", "px": 1, "py": 2}]}]}


class Plan(unittest.TestCase):
    def test_a_usual_site_runs_whole_and_the_big_one_in_parts(self):
        self.assertIsNone(process.plan(300, 31.7)["part"])
        self.assertIsNotNone(process.plan(600, 31.7)["part"])
        self.assertIsNone(process.plan(600, 63.7)["part"])
        big = process.plan(4000, 31.7)
        self.assertTrue(200 <= big["part"] <= 300, big)
        self.assertLess(process.plan(4000, 31.7, megapixels=48)["part"], big["part"] / 2)
        self.assertIsNotNone(process.plan(600, 16)["part"])

    def test_disk(self):
        self.assertTrue(50 < process.disk_gb(600, 256) < 100)
        self.assertTrue(120 < process.disk_gb(4000, 256) < 250)

    def test_memory_trouble_is_recognized(self):
        for line in ("MemoryError", "std::bad_alloc", "Child returned 3221226505", "Child was terminated by signal 9"):
            self.assertTrue(process.NO_MEMORY.search(line), line)
        self.assertFalse(process.NO_MEMORY.search("[INFO] Running openmvs stage"))


class Photos(unittest.TestCase):
    def test_same_name_in_two_folders(self):
        n = process.flat_names(["100/DJI_0001.JPG", "101/DJI_0001.JPG", "101/DJI 0002.JPG"])
        self.assertEqual(len(set(n.values())), 3)
        self.assertEqual(n["101/DJI 0002.JPG"], "DJI_0002.JPG")
        self.assertEqual(n["100/DJI_0001.JPG"], "100_DJI_0001.JPG")

    def test_working_folders_are_not_read_as_photos_and_originals_survive(self):
        with tempfile.TemporaryDirectory() as d:
            for p in ("a/1.JPG", "_processing/odx/images/9.JPG", "Results/x.jpg", "notes.txt"):
                os.makedirs(os.path.dirname(os.path.join(d, p)) or d, exist_ok=True)
                with open(os.path.join(d, p), "w") as f:
                    f.write(p)
            found = process.find_photos(d)
            self.assertEqual(list(found), ["a/1.JPG"])
            images = os.path.join(d, "_processing", "odx", "images")
            process.link_photos(found, process.flat_names(found), images)
            self.assertEqual(os.listdir(images), ["1.JPG"])
            process.shutil.rmtree(os.path.join(d, "_processing"))
            with open(os.path.join(d, "a/1.JPG")) as f:
                self.assertEqual(f.read(), "a/1.JPG")


class Control(unittest.TestCase):
    def test_points_go_in_as_utm_meters_on_the_sites_datum(self):
        h, v, hu, vu = process.site_crs(JOB)
        lines, points = process.control_lines(JOB, h, vu, {"a/1.JPG": "1.JPG"})
        self.assertEqual(lines[0], "WGS84 UTM 13N")
        x, y, z, px, py, photo, name = lines[1].split()
        from pyproj import Transformer
        e, n = Transformer.from_crs("EPSG:6318", "EPSG:6342", always_xy=True).transform(-104.15, 32.4)
        self.assertAlmostEqual(float(x), e, 2)
        self.assertAlmostEqual(float(y), n, 2)
        self.assertAlmostEqual(float(z), 3270.5 * 1200 / 3937, 3)
        self.assertEqual((photo, name), ("1.JPG", "GCP_1"))
        self.assertTrue(lines[2].endswith("CHK-CK1"))
        self.assertEqual(points[1]["role"], "check")

    def test_a_height_system_is_named_when_the_site_has_one(self):
        job = json.loads(json.dumps(JOB))
        job["crs"]["vDatum"] = "EPSG:6360"
        self.assertTrue(process.site_crs(job)[1].is_compound)


class Fit(unittest.TestCase):
    def test_move_and_similarity(self):
        import numpy as np
        a = np.array([[0, 0, 0], [100, 0, 2], [0, 80, 1], [90, 70, 5.0]])
        r = math.radians(3)
        R = np.array([[math.cos(r), -math.sin(r), 0], [math.sin(r), math.cos(r), 0], [0, 0, 1]])
        b = 1.01 * a @ R.T + [5, -3, -25]
        s, Q, t = split.similarity(a, b, False)
        self.assertAlmostEqual(s, 1.01, 6)
        np.testing.assert_allclose(s * a @ Q.T + t, b, atol=1e-6)
        s, Q, t = split.similarity(a, a + [1, 2, 3], True)
        np.testing.assert_allclose(t, [1, 2, 3])
        self.assertLess(split.spread([[0, 0, 0], [100, 0, 0], [50, 1, 0]]), 10)


if __name__ == "__main__":
    unittest.main()
