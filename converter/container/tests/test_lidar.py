"""LiDAR: a point cloud by itself, added to a live flight or made into a flight of its own.

The real conversions need GDAL, PDAL and untwine: they run in the converter image and are skipped
elsewhere.
"""
import json
import math
import os
import random
import shutil
import subprocess
import tempfile
import unittest
from unittest import mock

import _path  # noqa: F401
import convert
from convert import CLOUD_AWAY, CLOUD_HEIGHTS, KEPT, cloud_only_entry, validate
from test_mesh_only import DIR, IN, PREFIX, SITE, STATUS, Gateway, flight, job, old_index

HAVE_TOOLS = bool(shutil.which("untwine") and shutil.which("pdal") and shutil.which("gdaldem"))
EPSG = "EPSG:6428+6360"  # NAD83(2011) / Colorado Central (ftUS) + NAVD88 height (ftUS)
CLOUD = {"lidar": True, "color": False, "intensity": [100, 900], "classes": [2, 5]}
LAS = IN + "pointcloud/survey.las"
X, Y, Z = 3180000.0, 1613000.0, 6000.0
SIDE = 300.0


def cloud_job(attempt=1, **inputs):
    return {**job(attempt, **(inputs or {"pointcloud": LAS})), "previousPacks": []}


class ValidateTest(unittest.TestCase):
    def test_a_point_cloud_alone_is_a_job(self):
        validate(cloud_job())

    def test_nothing_else_without_an_orthomosaic(self):
        for inputs in ({"pointcloud": LAS, "dsm": IN + "dsm/dsm.tif"},
                       {"pointcloud": LAS, "mesh": [IN + "mesh/mesh.obj"]}):
            with self.assertRaises(ValueError):
                validate(job(**inputs))


class EntryTest(unittest.TestCase):
    def test_the_new_points_go_first_and_replace_only_earlier_lidar(self):
        before = {**flight(["pcolder1", "msmesh11", "2dabc121"], ("ortho", "mesh")), "failed3d": True}
        e = cloud_only_entry(before, CLOUD, "pcmesh11")
        self.assertEqual(e["packs"], ["pcmesh11", "msmesh11", "2dabc121"])
        self.assertEqual(e["layers"], ["ortho", "pointcloud", "mesh"])
        self.assertEqual(e["cloud"], CLOUD)
        self.assertNotIn("failed3d", e)


def height(x, y):
    """Flat ground with a 40 ft cone (a stockpile) in the middle."""
    return Z + max(0.0, 40 - math.hypot(x - X - SIDE / 2, y - Y - SIDE / 2) * 0.6)


def make_lidar(path, srs=EPSG, color=False, at=(0, 0), lift=0.0, count=90_000):
    """A survey as a scanner writes it: ground, some trees above it, a few noise points far off."""
    r = random.Random(1)
    text = path + ".txt"
    with open(text, "w") as f:
        f.write("X,Y,Z,Intensity,Classification,ReturnNumber,NumberOfReturns,Red,Green,Blue\n")
        for i in range(count):
            x, y = X + r.random() * SIDE, Y + r.random() * SIDE
            z, c, n = height(x, y), 2, 1
            if x < X + 60 and i % 3 == 0:
                z, c, n = z + 20, 5, 2
            if i % 5000 == 0:
                z, c = Z + 900, 7
            rgb = (40000, 30000, 20000) if color else (0, 0, 0)
            f.write(f"{x + at[0]:.3f},{y + at[1]:.3f},{z + lift:.3f},{400 + (i % 200)},{c},1,{n},"
                    f"{rgb[0]},{rgb[1]},{rgb[2]}\n")
    writer = {"type": "writers.las", "filename": path, "minor_version": 4, "dataformat_id": 7,
              "scale_x": 0.001, "scale_y": 0.001, "scale_z": 0.001, "offset_x": X, "offset_y": Y, "offset_z": Z}
    if srs:
        writer["a_srs"] = srs
    subprocess.run(["pdal", "pipeline", "--stdin"], check=True, text=True,
                   input=json.dumps([{"type": "readers.text", "filename": text}, writer]))
    os.remove(text)
    with open(path, "rb") as f:
        return f.read()


class Portal(Gateway):
    """The gateway of a site that keeps what the first claim says, as the portal does."""
    site = {"horizontal": None, "vertical": None, "grid": None}

    def claim(self, body):
        self.log.append(("claim", body))
        self.site = {k: self.site[k] or (body[k] if body["horizontal"] else None) for k in self.site}
        return dict(self.site)

    def list_flights(self, site):
        return []


@unittest.skipUnless(HAVE_TOOLS, "needs GDAL, PDAL and untwine (the converter image has them)")
class RealLidarTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir, ignore_errors=True)
        work = mock.patch.object(convert, "WORK", os.path.join(self.dir, "work"))
        work.start()
        self.addCleanup(work.stop)
        self.sleeps = []

    def las(self, **k):
        return make_lidar(os.path.join(self.dir, "survey.las"), **k)

    def run_job(self, gw, attempt=1):
        convert.run(cloud_job(attempt), gw=gw, sleep=self.sleeps.append)
        return json.loads(gw.objects[STATUS])

    def site(self, epsg=EPSG):
        import crsinfo
        from osgeo import osr
        srs = osr.SpatialReference()
        srs.SetFromUserInput(epsg)
        return {"horizontal": crsinfo.horizontal_of(srs), "vertical": crsinfo.vertical_of(srs), "grid": None}

    def entry(self, gw):
        return json.loads(gw.objects[PREFIX + "flight.json"])

    def served(self, gw, name):
        """A file as the portal serves it: from the first pack that has it."""
        for pack in self.entry(gw)["packs"]:
            index = json.loads(gw.objects[f"{PREFIX}{pack}.json"])
            if name in index["files"]:
                whole = b"".join(gw.objects[f"{PREFIX}{convert.chunk_name(pack, i)}"] for i in range(index["chunks"]))
                f = index["files"][name]
                start, size = (f[0], f[1]) if isinstance(f, list) else (f["offset"], f["size"])
                path = os.path.join(self.dir, name)
                with open(path, "wb") as out:
                    out.write(whole[start:start + size])
                return path
        self.fail(f"{name} is in no pack")

    def test_a_date_of_its_own_gets_a_map_heights_and_the_points(self):
        from osgeo import gdal
        gw = Portal({LAS: self.las()})
        status = self.run_job(gw)
        self.assertEqual((status["state"], status["message"]), ("done", None))
        self.assertEqual(status["steps"], {"check": "done", "ortho": "done", "dsm": "done", "pointcloud": "done",
                                           "mesh": "skipped", "publish": "done"})
        e = self.entry(gw)
        self.assertEqual(e["layers"], ["ortho", "dsm", "pointcloud"])
        self.assertIs(e["lidarMap"], True)
        self.assertEqual((e["cloud"]["lidar"], e["cloud"]["color"], e["cloud"]["classes"]), (True, False, [2, 5, 7]))
        self.assertTrue(400 <= e["cloud"]["intensity"][0] < e["cloud"]["intensity"][1] <= 600)
        self.assertEqual(e["heights"]["datum"], "EPSG:6360")
        # The noise 900 ft up is in no height; the top of the pile is.
        self.assertLess(e["dsmRangeFt"][1], 6041)
        self.assertGreater(e["dsmRangeFt"][1], 6038)
        ds = gdal.Open(self.served(gw, "dsm_native.cog.tif"))
        gt, band = ds.GetGeoTransform(), ds.GetRasterBand(1)
        for dx, dy in ((155, 158), (170, 150), (250, 250), (150, 120)):
            v = band.ReadAsArray(int((X + dx - gt[0]) / gt[1]), int((Y + dy - gt[3]) / gt[5]), 1, 1)[0][0]
            self.assertAlmostEqual(v, height(X + dx, Y + dy), delta=1.0)
        ortho = gdal.Open(self.served(gw, "ortho.cog.tif"))
        self.assertEqual(ortho.RasterCount, 4)
        lo, hi = ortho.GetRasterBand(1).ComputeRasterMinMax(False)
        self.assertGreater(hi - lo, 30)  # a relief, not a flat gray
        ds = ortho = band = None

    def test_colored_points_make_a_colored_map(self):
        from osgeo import gdal
        gw = Portal({LAS: self.las(color=True)})
        self.assertEqual(self.run_job(gw)["state"], "done")
        self.assertIs(self.entry(gw)["cloud"]["color"], True)
        ds = gdal.Open(self.served(gw, "ortho.cog.tif"))
        r, g, b = (ds.GetRasterBand(i).ReadAsArray(ds.RasterXSize // 2, ds.RasterYSize // 2, 1, 1)[0][0]
                   for i in (1, 2, 3))
        for got, want in ((r, 156), (g, 117), (b, 78)):
            self.assertAlmostEqual(int(got), want, delta=6)
        ds = None

    def test_lidar_joins_the_flight_on_the_date(self):
        before = {**flight(["2dabc121", "3dabc121"], ("ortho", "dsm")), "dsmRangeFt": [5990.0, 6050.0]}
        gw = Portal({LAS: self.las(), PREFIX + "flight.json": json.dumps(before).encode()})
        gw.site = self.site()
        status = self.run_job(gw)
        self.assertEqual((status["state"], status["warnings"]), ("done", []))
        e = self.entry(gw)
        self.assertEqual(e["packs"], ["pcmesh11", "2dabc121", "3dabc121"])
        self.assertEqual(e["layers"], ["ortho", "dsm", "pointcloud"])
        self.assertEqual((e["label"], e["dsmRangeFt"]), ("After grading", [5990.0, 6050.0]))
        self.assertNotIn("lidarMap", e)
        self.assertNotIn(LAS, gw.objects)
        self.assertEqual(self.sleeps, [])
        copc = self.served(gw, "pointcloud.copc.laz")
        meta = json.loads(subprocess.run(["pdal", "info", "--metadata", copc], check=True, capture_output=True,
                                         text=True).stdout)["metadata"]
        self.assertEqual((int(meta["count"]), bool(meta["copc"])), (90_000, True))

    def test_new_lidar_replaces_the_earlier_lidar_only(self):
        before = flight(["pcolder1", "2dabc121"])
        gw = Portal({LAS: self.las(), PREFIX + "flight.json": json.dumps(before).encode(),
                     PREFIX + "pcolder1.json": old_index("pcolder1", 1), PREFIX + "pcolder1.000": b"x"})
        gw.site = self.site()
        self.run_job(gw)
        self.assertEqual(self.entry(gw)["packs"], ["pcmesh11", "2dabc121"])
        self.assertNotIn(PREFIX + "pcolder1.000", gw.objects)

    def test_a_lidar_date_is_built_again_from_new_points(self):
        gw = Portal({LAS: self.las()})
        self.run_job(gw)
        first = self.entry(gw)["packs"]
        gw.objects[LAS] = self.las(lift=2.0)
        convert.run({**cloud_job(2), "previousPacks": first}, gw=gw, sleep=self.sleeps.append)
        e = self.entry(gw)
        self.assertEqual(json.loads(gw.objects[STATUS])["state"], "done")
        self.assertFalse(set(first) & set(e["packs"]))
        self.assertGreater(e["dsmRangeFt"][1], 6040)
        self.assertFalse([k for k in gw.objects if any(p in k for p in first)])

    def test_another_coordinate_system_is_refused_and_the_flight_stays(self):
        before = json.dumps(flight(["2dabc121"])).encode()
        gw = Portal({LAS: self.las(), PREFIX + "flight.json": before})
        gw.site = self.site("EPSG:6531+6360")
        status = self.run_job(gw)
        self.assertEqual(status["state"], "failed")
        self.assertIn("New Mexico East", status["message"])
        self.assertTrue(status["message"].endswith(KEPT))
        self.assertEqual(gw.objects[PREFIX + "flight.json"], before)
        self.assertIn(LAS, gw.objects)

    def test_a_file_that_names_no_system_gets_the_sites_and_says_so(self):
        gw = Portal({LAS: self.las(srs=None), PREFIX + "flight.json": json.dumps(flight(["2dabc121"])).encode()})
        gw.site = self.site()
        status = self.run_job(gw)
        self.assertEqual(status["state"], "done")
        self.assertIn(convert.NO_CLOUD_SYSTEM, status["warnings"])
        self.assertIn(CLOUD_HEIGHTS, status["warnings"])

    def test_no_system_anywhere_is_refused(self):
        status = self.run_job(Portal({LAS: self.las(srs=None)}))
        self.assertEqual((status["state"], status["message"]), ("failed", convert.CLOUD_NO_SYSTEM))

    def test_a_date_of_its_own_takes_the_sites_system_when_the_file_has_none(self):
        gw = Portal({LAS: self.las(srs=None)})
        gw.site = {**self.site(), "vertical": {"datum": "none", "name": "", "unit": None}}
        status = self.run_job(gw)
        self.assertEqual((status["state"], status["message"]), ("done", None))
        self.assertEqual(self.entry(gw)["heights"]["datum"], "none")

    def test_a_site_without_a_named_height_system_takes_lidar_that_names_one(self):
        gw = Portal({LAS: self.las()})
        gw.site = {**self.site(), "vertical": {"datum": "none", "name": "", "unit": None}}
        status = self.run_job(gw)
        self.assertEqual(status["state"], "done")
        self.assertIn(CLOUD_HEIGHTS, status["warnings"])

    def test_points_far_from_the_surface_or_the_site_are_flagged(self):
        before = {**flight(["2dabc121"]), "dsmRangeFt": [1800.0, 1850.0]}
        gw = Portal({LAS: self.las(), PREFIX + "flight.json": json.dumps(before).encode()})
        gw.site = {**self.site(), "grid": [0, 0, 1000, 1000]}
        status = self.run_job(gw)
        self.assertEqual(status["state"], "done")
        self.assertIn(CLOUD_AWAY, status["warnings"])
        self.assertTrue(any("4,150 ft above" in w for w in status["warnings"]), status["warnings"])


class CellTest(unittest.TestCase):
    @unittest.skipUnless(HAVE_TOOLS, "imports crsinfo's neighbors")
    def test_cells_follow_the_points_and_fit_in_memory(self):
        from lidar import MAX_CELLS, cell_size
        self.assertAlmostEqual(cell_size(4_000_000, 1000, 1000, 1), 1.0)
        self.assertAlmostEqual(cell_size(10**9, 1000, 1000, 1), 0.15)
        self.assertAlmostEqual(cell_size(100, 1000, 1000, 1), 3.0)
        self.assertLessEqual(20_000 * 20_000 / cell_size(10**9, 20_000, 20_000, 1) ** 2, MAX_CELLS * 1.0001)


if __name__ == "__main__":
    unittest.main()
