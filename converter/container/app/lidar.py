"""LiDAR files (LAS/LAZ): what their points hold, and a map made from them (PDAL and GDAL).

A LiDAR survey has no photo and no elevation model of its own. rasters() makes both, so a date
with only LiDAR works like any other: the 2D map, elevations, volumes and the 3D surface.
"""
import json
import math
import os
import subprocess

from units import TO_FT

# ASPRS classes 7 (low noise) and 18 (high noise): birds, dust, stray returns.
NOISE = "Classification != 7 && Classification != 18"
# Grid cells: each of PDAL's four grids (heights, red, green, blue) keeps up to three doubles a
# cell in memory, so 50 million cells stay under 5 GB of the container's 12.
MAX_CELLS = 50_000_000
# A cell is two point spacings wide, and between these.
MIN_CELL_FT, MAX_CELL_FT = 0.15, 3.0
# How many points a look at the file reads.
SAMPLE = 1_000_000
PIPELINE_TIMEOUT = 60 * 60


def _pipeline(stages, *args):
    out = subprocess.run(["pdal", "pipeline", "--stdin", *args], input=json.dumps(stages), text=True, check=True,
                         capture_output=True, timeout=PIPELINE_TIMEOUT)
    return out.stdout


def _statistics(reader, dims, meta, count=None):
    """filters.stats over a reader's points: {dimension: its statistics}."""
    stats = {"type": "filters.stats", "dimensions": ",".join(dims)}
    if count:
        stats["count"] = count
    _pipeline([reader, stats, {"type": "writers.null"}], "--metadata", meta)
    with open(meta) as f:
        stages = json.load(f)["stages"]
    os.remove(meta)
    found = stages["filters.stats"]["statistic"]
    return {s["name"]: s for s in (found if isinstance(found, list) else [found])}


def _dimensions(path):
    out = subprocess.run(["pdal", "info", "--schema", path], check=True, capture_output=True, text=True,
                         timeout=300).stdout
    return {d["name"] for d in json.loads(out)["schema"]["dimensions"]}


def _color_max(stats):
    return max((stats[d]["maximum"] for d in ("Red", "Green", "Blue") if d in stats), default=0)


def describe(copc, alone):
    """What the web point cloud's points hold, for the 3D page's choices:
      lidar      it is LiDAR, not points worked out from photos
      color      the points have a photo's colors (LiDAR without a camera stores black)
      intensity  [low, high] worth coloring by, or None
      classes    the ASPRS classes there are
    `alone`: the file came by itself, as LiDAR does. Read from an even sample: a COPC file's upper
    levels cover the whole site thinly."""
    have = _dimensions(copc)
    dims = [d for d in ("Red", "Green", "Blue", "Intensity", "Classification", "NumberOfReturns") if d in have]
    with_size = json.loads(subprocess.run(["pdal", "info", "--metadata", copc], check=True, capture_output=True,
                                          text=True, timeout=300).stdout)["metadata"]
    # The resolution that leaves about SAMPLE points if they lie flat on the site.
    area = max(1e-6, (with_size["maxx"] - with_size["minx"]) * (with_size["maxy"] - with_size["miny"]))
    reader = {"type": "readers.copc", "filename": copc, "resolution": math.sqrt(area / SAMPLE)}
    s = _statistics(reader, dims, copc + ".stats.json", "Classification")
    i = s.get("Intensity")
    intensity = None
    if i and i["maximum"] > i["minimum"]:
        # A few mirror-bright returns would leave everything else dark.
        spread = 2 * i["stddev"]
        intensity = [round(max(i["minimum"], i["average"] - spread)), round(min(i["maximum"], i["average"] + spread))]
        if intensity[1] <= intensity[0]:
            intensity = [round(i["minimum"]), round(i["maximum"])]
    returns = s.get("NumberOfReturns", {}).get("maximum", 0) > 1
    counts = s.get("Classification", {}).get("counts") or []
    return {"lidar": bool(returns or (alone and intensity)), "color": _color_max(s) > 0, "intensity": intensity,
            "classes": sorted({int(float(c.split("/")[0])) for c in counts})}


def cell_size(count, width, height, to_ft):
    """The grid's cell in the file's unit: fine enough for the points there are, never so fine that
    the grid is mostly holes or doesn't fit in memory."""
    area = max(width * height, 1e-6)
    cell = 2 * math.sqrt(area / max(count, 1))
    cell = min(max(cell, MIN_CELL_FT / to_ft), MAX_CELL_FT / to_ft)
    return max(cell, math.sqrt(area / MAX_CELLS))


def rasters(path, cloud, folder, sh):
    """{"ortho": path, "dsm": path} made from a LiDAR file. cloud: its system (crsinfo.Detected with
    `horizontal` filled). Heights are the average of all returns near a cell, noise left out. The
    picture is the points' own colors, or a shaded relief when they have none."""
    import crsinfo

    count, (x0, y0, _, x1, y1, _) = crsinfo.cloud_box(path)
    if not count or not (x1 > x0 and y1 > y0):
        raise RuntimeError("the point cloud is empty")
    unit = cloud.horizontal["unit"]
    cell = cell_size(count, x1 - x0, y1 - y0, TO_FT[unit])
    srs = cloud.wkt or cloud.horizontal["wkt"]
    reader = {"type": "readers.las", "filename": path}
    head = _statistics({**reader, "count": SAMPLE}, ["Red", "Green", "Blue"], os.path.join(folder, "stats.json")) \
        if {"Red", "Green", "Blue"} <= _dimensions(path) else {}
    brightest = _color_max(head)

    dsm = os.path.join(folder, "lidar-dsm.tif")
    # Bounds given, so PDAL streams the points and only the grids are in memory. window_size fills
    # the small gaps between scan lines from the cells beside them.
    grid = {"type": "writers.gdal", "gdaldriver": "GTiff", "resolution": cell, "radius": cell,
            "power": 2, "window_size": 3,
            "bounds": f"([{x0!r},{x1!r}],[{y0!r},{y1!r}])", "override_srs": srs, "nodata": -9999,
            "gdalopts": "COMPRESS=DEFLATE,TILED=YES,BIGTIFF=IF_SAFER"}
    stages = [{**reader, "override_srs": srs}, {"type": "filters.expression", "expression": NOISE},
              {**grid, "filename": dsm, "output_type": "idw", "data_type": "float32"}]
    bands = []
    if brightest:
        for name in ("Red", "Green", "Blue"):
            bands.append(os.path.join(folder, f"lidar-{name.lower()}.tif"))
            stages.append({**grid, "filename": bands[-1], "dimension": name, "output_type": "mean",
                           "data_type": "float32"})
    _pipeline(stages, "--stream")

    ortho, plain = os.path.join(folder, "lidar-ortho.tif"), os.path.join(folder, "lidar-plain.tif")
    if bands:
        vrt = os.path.join(folder, "lidar-rgb.vrt")
        sh(["gdalbuildvrt", "-q", "-separate", vrt, *bands])
        # LAS colors are 16-bit; some software writes 0 to 255 into them all the same. 0 stays free
        # for "empty".
        top = "255" if brightest <= 255 else "65535"
        sh(["gdal_translate", "-q", "-ot", "Byte", "-scale", "0", top, "1", "255", "-a_nodata", "0",
            "-colorinterp", "red,green,blue", "-co", "COMPRESS=DEFLATE", "-co", "TILED=YES", vrt, plain])
        for f in (*bands, vrt):
            os.remove(f)
    else:
        shade = os.path.join(folder, "lidar-shade.tif")
        z_unit = (cloud.vertical or {}).get("unit") or unit
        # Twice the real relief: graded ground is too flat to read otherwise.
        sh(["gdaldem", "hillshade", "-q", "-multidirectional", "-compute_edges", "-z",
            repr(2 * TO_FT[z_unit] / TO_FT[unit]), dsm, shade])
        sh(["gdal_translate", "-q", "-b", "1", "-b", "1", "-b", "1", "-a_nodata", "0",
            "-colorinterp", "red,green,blue", "-co", "COMPRESS=DEFLATE", "-co", "TILED=YES", shade, plain])
        os.remove(shade)
    # Empty as a see-through band, like an orthomosaic: "black is empty" doesn't survive the web
    # version's lossy compression at the edges.
    sh(["gdalwarp", "-q", "-dstalpha", "-co", "COMPRESS=DEFLATE", "-co", "TILED=YES", plain, ortho])
    os.remove(plain)
    return {"ortho": ortho, "dsm": dsm}
