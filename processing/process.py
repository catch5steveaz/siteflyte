"""Turns a folder of drone photos into an orthomosaic, a DSM and a point cloud on this PC.

Run by "Process photos.cmd" with the Python that comes with ODX (https://github.com/WebODM/ODX), the
free photogrammetry engine that does the work. The folder holds the photos and the topflight-job.json
written by the portal's "Process photos" page (viewer/process.html): the site's coordinate system, the
control points and where each was clicked. The results are written in the site's own system and units,
ready to upload on the site's Manage page.

Heights and positions: everything between here and ODX is in UTM meters on the SITE's own datum, made
by map projection math alone, with no datum shift in either direction. What goes in as a control
point's easting, northing and elevation is therefore what comes out at that spot.
"""
import argparse
import ctypes
import datetime
import json
import math
import os
import re
import shutil
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
JOB = "topflight-job.json"
WORK = "_processing"
RESULTS = "Results"
PHOTO = re.compile(r"\.(jpe?g)$", re.I)
US_FT = 1200 / 3937
UNIT_M = {"ftUS": US_FT, "ft": 0.3048, "m": 1.0}

# Photos processed in one go, by memory. ODX holds every photo open at once while it drapes them on the
# surface: 80 MB each was measured for 21-megapixel photos. A bigger job is cut into overlapping parts,
# done one after another and joined (see split.py).
MB_PER_MEGAPIXEL = 4
SYSTEM_MB = 3072  # for Windows itself
PART = 0.7  # of what fits in one go: each part gains overlap photos from its neighbors
# Working disk, measured at about 70 MB for a photo in the part being built and 15 for the others.
DISK_MB_BUSY, DISK_MB_REST = 100, 35
# The portal's converter refuses an orthomosaic with more pixels than this, and has 20 GB of disk.
MAX_ORTHO_PIXELS = 6_000_000_000


class Stop(Exception):
    """A problem to tell the person about, in plain words."""


def say(text=""):
    print(text, flush=True)


# ---------- the job

def load_job(folder):
    path = os.path.join(folder, JOB)
    if not os.path.isfile(path):
        raise Stop(f"There is no {JOB} in this folder. On the portal, open the site's Manage page, click "
                   "Process photos, and finish with Save for processing. Put the file it saves in the folder with the photos.")
    try:
        with open(path, encoding="utf-8-sig") as f:
            job = json.load(f)
    except ValueError:
        raise Stop(f"{JOB} can't be read. Save it again from the portal.")
    if job.get("version") != 1:
        raise Stop("The job file is from a newer portal. Download the processing kit again from the Process photos page.")
    return job


def site_crs(job):
    """(horizontal CRS, CRS to write for the DSM and point cloud, horizontal unit, height unit)."""
    from pyproj import CRS
    c = job["crs"]
    code = str(c.get("code") or "")
    m = re.match(r"^EPSG:(\d+)", code)
    horizontal = CRS.from_epsg(int(m.group(1))) if m else CRS.from_proj4(c["proj4"])
    if not horizontal.is_projected:
        raise Stop("The site's coordinate system is latitude and longitude. Pick a projected one, such as a state plane.")
    vertical = horizontal
    m = re.match(r"^EPSG:(\d+)$", str(c.get("vDatum") or ""))
    if m:
        from pyproj.crs import CompoundCRS
        vertical = CompoundCRS(name=f"{horizontal.name} + {c.get('vName') or 'height'}",
                               components=[horizontal, CRS.from_epsg(int(m.group(1)))])
    unit = c.get("unit") or "m"
    return horizontal, vertical, unit, c.get("vUnit") or unit


def working_crs(horizontal, zone):
    """UTM meters on the site's own datum."""
    from pyproj.crs import ProjectedCRS
    from pyproj.crs.coordinate_operation import UTMConversion
    return ProjectedCRS(UTMConversion(zone), geodetic_crs=horizontal.geodetic_crs, name=f"UTM {zone}N, site datum")


def zone_of(lon):
    return int(math.floor((lon + 180) / 6)) % 60 + 1


def control_lines(job, horizontal, v_unit, names):
    """ODX's gcp_list.txt lines, and the points as [{name, role, x, y, z, marks}] in working meters."""
    from pyproj import Transformer
    gcps = [g for g in job.get("gcps", []) if g.get("marks")]
    if not gcps:
        return None, []
    zone = zone_of(float(job["center"][0]))
    t = Transformer.from_crs(horizontal, working_crs(horizontal, zone), always_xy=True)
    points, lines = [], [f"WGS84 UTM {zone}N"]
    for i, g in enumerate(gcps):
        x, y = t.transform(float(g["x"]), float(g["y"]))
        z = float(g["z"]) * UNIT_M[v_unit]
        safe = re.sub(r"[^A-Za-z0-9_.-]+", "_", str(g["name"])) or str(i + 1)
        check = g.get("role") == "check"
        marks = [{"photo": names[m["photo"]], "px": float(m["px"]), "py": float(m["py"])} for m in g["marks"] if m["photo"] in names]
        points.append({"name": str(g["name"]), "role": "check" if check else "gcp", "x": x, "y": y, "z": z, "marks": marks})
        for m in marks:
            lines.append(f"{x:.4f} {y:.4f} {z:.4f} {m['px']:.2f} {m['py']:.2f} {m['photo']} {'CHK-' if check else ''}{safe}")
    return lines, points


# ---------- this computer

def memory_gb():
    try:
        if sys.platform == "win32":
            class Status(ctypes.Structure):
                _fields_ = [("length", ctypes.c_ulong), ("load", ctypes.c_ulong)] + [
                    (n, ctypes.c_ulonglong) for n in ("total", "avail", "page", "pageavail", "virt", "virtavail", "ext")]
            s = Status(length=ctypes.sizeof(Status))
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(s))
            return s.total / 2 ** 30
        return os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / 2 ** 30
    except Exception:
        return 16.0


def plan(count, gb, split=None, megapixels=20):
    """How to run this many photos: {part: photos in each part or None, threads}."""
    fits = max(60, int((gb * 1024 - SYSTEM_MB) / (MB_PER_MEGAPIXEL * max(megapixels, 12))))
    part = split if split is not None else (None if count <= fits else int(fits * PART))
    # Each worker needs a couple of GB while it reads photos at full size.
    threads = max(1, min(os.cpu_count() or 4, int(gb / 2)))
    return {"part": part or None, "threads": threads, "fits": fits}


def find_photos(folder):
    """Photos in this folder and the folders in it, as {relative/path: full path}."""
    found = {}
    for root, dirs, files in os.walk(folder):
        dirs[:] = [d for d in dirs if d not in (WORK, RESULTS) and not d.startswith(".")]
        for f in files:
            if PHOTO.search(f):
                full = os.path.join(root, f)
                found[os.path.relpath(full, folder).replace(os.sep, "/")] = full
    return found


def flat_names(paths):
    """ODX wants one folder and no spaces: {relative path: name}. DJI starts again at 0001 in each folder."""
    count = {}
    for p in paths:
        n = p.rsplit("/", 1)[-1].lower()
        count[n] = count.get(n, 0) + 1
    out, used = {}, set()
    for p in sorted(paths):
        n = p.rsplit("/", 1)[-1]
        name = re.sub(r"[^A-Za-z0-9_.-]+", "_", p if count[n.lower()] > 1 else n)
        base, ext = os.path.splitext(name)
        k = 1
        while name.lower() in used:
            k += 1
            name = f"{base}_{k}{ext}"
        used.add(name.lower())
        out[p] = name
    return out


def check_links(work):
    """Working in parts needs second names for files, which a USB drive in exFAT format can't have."""
    a, b = os.path.join(work, "link-a"), os.path.join(work, "link-b")
    for f in (a, b):
        if os.path.exists(f):
            os.remove(f)
    with open(a, "w"):
        pass
    try:
        os.link(a, b)
        os.remove(b)
    except OSError:
        raise Stop("A job this big can't run on this drive (it isn't in NTFS format). Copy the photo folder to the PC's own drive, such as C:.")
    finally:
        os.remove(a)


def link_photos(photos, names, images):
    """A second name for each photo, not a copy, so it takes no disk space."""
    os.makedirs(images, exist_ok=True)
    keep = set(names.values())
    for f in os.listdir(images):
        if f not in keep:
            os.remove(os.path.join(images, f))
    for rel, full in photos.items():
        to = os.path.join(images, names[rel])
        if os.path.exists(to):
            continue
        try:
            os.link(full, to)
        except OSError:
            shutil.copy2(full, to)


def disk_gb(count, part, megapixels=20):
    busy = min(count, part * 1.5) if part else count
    return (count * DISK_MB_REST + busy * DISK_MB_BUSY) * max(1, megapixels / 20) / 1024


# ---------- running ODX

STAGES = {
    "dataset": "Reading the photos", "split": "Working in parts", "merge": "Joining the parts",
    "opensfm": "Matching photos and working out where each was taken (long)", "openmvs": "Building the 3D points (the longest step)",
    "odm_filterpoints": "Cleaning up the points", "odm_meshing": "Building the surface", "mvs_texturing": "Draping the photos",
    "odm_georeferencing": "Placing it on the map", "odm_dem": "Making the elevation model",
    "odm_orthophoto": "Making the orthomosaic", "odm_report": "Checking the accuracy", "odm_postprocess": "Finishing",
}
NO_MEMORY = re.compile(r"out of memory|MemoryError|bad_alloc|Cannot allocate|paging file is too small|3221226505|3221225477|signal 9|returned 137", re.I)


def odx_args(job, work, threads, part, has_control):
    args = ["--project-path", work, "odx", "--dsm", "--skip-3dmodel", "--optimize-disk-space",
            "--max-concurrency", str(threads), "--orthophoto-resolution", "1", "--dem-resolution", str(job.get("demCm") or 5),
            "--orthophoto-compression", "JPEG"]
    if job.get("quality") == "quick":
        args += ["--feature-quality", "medium", "--pc-quality", "low"]
    if part:
        args += ["--split", str(part), "--split-overlap", str(job.get("overlapM") or 100)]
    elif has_control:
        args += ["--gcp", os.path.join(work, "gcp_list.txt")]
    return args


def run_odx(odx, args, log_path, part, points_file):
    env = dict(os.environ, TOPFLIGHT_ODX=odx, PYTHONUNBUFFERED="1")
    if part:
        env["TOPFLIGHT_POINTS"] = points_file
    cmd = [sys.executable, "-X", "utf8", os.path.join(HERE, "split.py")] + args
    start = time.time()
    memory = False
    last = inside = None  # inside: a part's own run, which also names a split and a merge stage
    with open(log_path, "a", encoding="utf-8", errors="replace") as log:
        log.write(f"\n===== {datetime.datetime.now():%Y-%m-%d %H:%M} {' '.join(cmd)}\n")
        p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, env=env)
        for raw in p.stdout:
            line = raw.decode("utf-8", "replace")
            log.write(line)
            log.flush()
            memory = memory or bool(NO_MEMORY.search(line))
            m = re.search(r"Running (\w+) stage", line)
            sub = re.search(r"Processing (submodel_(\d+))", line)
            if sub:
                last, inside = None, True
                say(f"  {clock(start)}  --- Part {int(sub.group(2)) + 1} ---")
            elif m and m.group(1) != last:
                last = m.group(1)
                if last in ("split", "merge") and (not part or inside):
                    inside = inside and last != "merge"
                elif last in STAGES:
                    say(f"  {clock(start)}  {STAGES[last]}")
        code = p.wait()
    return code, memory or code in (137, -9)


def clock(start):
    s = int(time.time() - start)
    return f"{s // 3600}:{s // 60 % 60:02d}"


# ---------- the results, in the site's system

def finish(job, work, out, horizontal, vertical, h_unit, v_unit, points):
    from osgeo import gdal
    gdal.UseExceptions()
    gdal.SetConfigOption("GDAL_NUM_THREADS", "ALL_CPUS")
    project = os.path.join(work, "odx")
    ortho = os.path.join(project, "odm_orthophoto", "odm_orthophoto.tif")
    dsm = os.path.join(project, "odm_dem", "dsm.tif")
    cloud = os.path.join(project, "odm_georeferencing", "odm_georeferenced_model.laz")
    for f, what in ((ortho, "orthomosaic"), (dsm, "elevation model")):
        if not os.path.isfile(f):
            raise Stop(f"The engine finished without making the {what}. Send Claude the file {os.path.join(work, 'log.txt')}.")
    os.makedirs(out, exist_ok=True)
    stem = re.sub(r"[^A-Za-z0-9_-]+", "_", f"{(job.get('date') or '').replace('-', '')}_{job['site']['name']}").strip("_")
    # ODX picks the UTM zone itself, which near a zone's edge need not be the one the points were given in.
    info = gdal.Open(ortho)
    src = working_crs(horizontal, info.GetSpatialRef().GetUTMZone() or zone_of(float(job["center"][0]))).to_wkt("WKT2_2019")
    progress = gdal.TermProgress_nocb

    # Orthomosaic: no finer than the portal takes.
    gt = info.GetGeoTransform()
    to_site = 1 / UNIT_M[h_unit]
    pixels = info.RasterXSize * info.RasterYSize
    res = gt[1] * to_site * max(1.0, math.sqrt(pixels / MAX_ORTHO_PIXELS))
    bands = info.RasterCount
    info = None
    ortho_out = os.path.join(out, f"{stem}_ortho.tif")
    say("  Orthomosaic")
    tmp = ortho_out + ".vrt"
    gdal.Warp(tmp, ortho, format="VRT", srcSRS=src, dstSRS=horizontal.to_wkt("WKT2_2019"), xRes=res, yRes=res,
              targetAlignedPixels=True, resampleAlg="bilinear", multithread=True, srcAlpha=bands == 4, dstAlpha=True).Close()
    gdal.SetConfigOption("GDAL_TIFF_INTERNAL_MASK", "YES")
    gdal.Translate(ortho_out, tmp, bandList=[1, 2, 3], maskBand=4, callback=progress,
                   creationOptions=["COMPRESS=JPEG", "PHOTOMETRIC=YCBCR", "JPEG_QUALITY=90", "TILED=YES", "BIGTIFF=IF_SAFER"]).Close()
    os.remove(tmp)

    # Elevation model, heights in the site's unit.
    say("  Elevation model (DSM)")
    dsm_out = os.path.join(out, f"{stem}_dsm.tif")
    info = gdal.Open(dsm)
    res = info.GetGeoTransform()[1] * to_site
    info = None
    tmp = dsm_out + ".vrt"
    gdal.Warp(tmp, dsm, format="VRT", srcSRS=src, dstSRS=horizontal.to_wkt("WKT2_2019"), xRes=res, yRes=res,
              targetAlignedPixels=True, resampleAlg="bilinear", dstNodata=-9999, outputType=gdal.GDT_Float32).Close()
    scale_dsm(gdal, tmp, dsm_out, 1 / UNIT_M[v_unit], vertical)
    os.remove(tmp)

    # Point cloud: a help, not a must.
    cloud_out = os.path.join(out, f"{stem}_pointcloud.laz")
    if os.path.isfile(cloud):
        say("  Point cloud")
        try:
            write_cloud(cloud, cloud_out, src, horizontal, vertical, 1 / UNIT_M[v_unit], work)
        except Exception as e:
            cloud_out = None
            say(f"  (The point cloud was left out: {e})")
    else:
        cloud_out = None
    files = [f for f in (ortho_out, dsm_out, cloud_out) if f]
    return files, accuracy(gdal, project, dsm_out, horizontal, zone_of(float(job["center"][0])), v_unit, points)


def scale_dsm(gdal, src_path, dst_path, factor, vertical):
    """The DSM with its heights times `factor`, a strip at a time."""
    import numpy as np
    src = gdal.Open(src_path)
    w, h = src.RasterXSize, src.RasterYSize
    dst = gdal.GetDriverByName("GTiff").Create(dst_path, w, h, 1, gdal.GDT_Float32,
                                               ["COMPRESS=DEFLATE", "PREDICTOR=3", "TILED=YES", "BIGTIFF=IF_SAFER"])
    dst.SetGeoTransform(src.GetGeoTransform())
    dst.SetProjection(vertical.to_wkt("WKT2_2019"))
    band = dst.GetRasterBand(1)
    band.SetNoDataValue(-9999)
    for y in range(0, h, 1024):
        a = src.GetRasterBand(1).ReadAsArray(0, y, w, min(1024, h - y)).astype("float32")
        good = np.isfinite(a) & (a != -9999)
        a[good] *= factor
        a[~good] = -9999
        band.WriteArray(a, 0, y)
    dst = None


def write_cloud(src_path, dst_path, src_wkt, horizontal, vertical, z_factor, work):
    spec = {"pipeline": [
        {"type": "readers.las", "filename": src_path, "override_srs": src_wkt},
        {"type": "filters.reprojection", "out_srs": horizontal.to_wkt("WKT2_2019")},
        {"type": "filters.assign", "value": f"Z = Z * {z_factor!r}"},
        {"type": "writers.las", "filename": dst_path, "a_srs": vertical.to_wkt("WKT1_GDAL"), "compression": "laszip",
         "minor_version": 4, "dataformat_id": 7, "scale_x": 0.001, "scale_y": 0.001, "scale_z": 0.001,
         "offset_x": "auto", "offset_y": "auto", "offset_z": "auto"}]}
    path = os.path.join(work, "cloud.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(spec, f)
    odx = os.environ["TOPFLIGHT_ODX"]
    exe = os.path.join(odx, "SuperBuild", "install", "bin", "pdal.exe" if sys.platform == "win32" else "pdal")
    p = subprocess.run([exe if os.path.isfile(exe) else "pdal", "pipeline", path], capture_output=True, text=True)
    if p.returncode or not os.path.isfile(dst_path):
        if os.path.exists(dst_path):
            os.remove(dst_path)
        raise RuntimeError((p.stderr or "pdal failed").strip().splitlines()[-1][:200])


# ---------- how well it fits

def accuracy(gdal, project, dsm_path, horizontal, zone, v_unit, points):
    """Per point: the engine's own error (meters), and the finished DSM's height against the survey's."""
    from pyproj import Transformer
    errors = {}
    ours = os.path.join(project, "topflight_fit.json")
    theirs = os.path.join(project, "opensfm", "stats", "stats.json")
    if os.path.isfile(ours):
        with open(ours) as f:
            errors = {k: v for k, v in json.load(f).items()}
    elif os.path.isfile(theirs):
        with open(theirs) as f:
            for d in ((json.load(f).get("gcp_errors") or {}).get("details") or []):
                name = re.sub(r"^CHK-", "", str(d.get("id") or d.get("name")))
                e = d.get("error")
                errors[name] = [e.get(k) for k in "xyz"] if isinstance(e, dict) else e
    back = Transformer.from_crs(working_crs(horizontal, zone), horizontal, always_xy=True)
    ds = gdal.Open(dsm_path)
    gt = ds.GetGeoTransform()
    rows = []
    for p in points:
        safe = re.sub(r"[^A-Za-z0-9_.-]+", "_", p["name"])
        x, y = back.transform(p["x"], p["y"])
        c, r = int((x - gt[0]) / gt[1]), int((y - gt[3]) / gt[5])
        dz = None
        if 1 <= c < ds.RasterXSize - 1 and 1 <= r < ds.RasterYSize - 1:
            a = ds.GetRasterBand(1).ReadAsArray(c - 1, r - 1, 3, 3)
            good = a[a != -9999]
            if good.size:
                dz = float(sorted(good)[good.size // 2]) - p["z"] / UNIT_M[v_unit]
        rows.append({"name": p["name"], "role": p["role"], "photos": len(p["marks"]), "error": errors.get(safe), "dsm": dz})
    return rows


def report(job, rows, files, count, part, horizontal, h_unit, v_unit, took):
    u = "ft" if v_unit != "m" else "m"
    k = 1 / UNIT_M[h_unit]
    lines = [f"{job['site']['name']} - {job.get('date') or ''}", "=" * 50,
             f"{count} photos, {'in parts of about ' + str(part) if part else 'all at once'}, {took}",
             f"Coordinate system: {horizontal.name}, heights in {v_unit}", ""]
    if rows:
        lines += [f"Difference from the survey, in {u}:", "",
                  f"{'Point':<16}{'Used as':<12}{'Photos':>7}{'East':>9}{'North':>9}{'Up':>9}{'DSM height':>12}"]
        f = lambda v: "-" if v is None else f"{v:+.2f}"
        for r in sorted(rows, key=lambda r: r["role"] != "check"):
            e = r["error"] or [None] * 3
            lines.append(f"{r['name'][:15]:<16}{'checkpoint' if r['role'] == 'check' else 'GCP':<12}{r['photos']:>7}"
                         + "".join(f"{f(None if v is None else v * k):>9}" for v in e[:3]) + f"{f(r['dsm']):>12}")
        checks = [r["dsm"] for r in rows if r["role"] == "check" and r["dsm"] is not None]
        lines += ["", "Checkpoints were not used to fit the map, so they show its real accuracy."]
        if checks:
            lines.append(f"Worst checkpoint height in the DSM: {max(checks, key=abs):+.2f} {u}")
        else:
            lines.append("No checkpoint was marked. Hold one or two points back as checkpoints to prove the accuracy.")
    else:
        lines += ["No control points were used. Positions and heights come from the drone's GPS alone, and the heights",
                  "are usually heights above the GPS ellipsoid, not sea level. Don't compare them with a surveyed flight."]
    return "\n".join(lines + ["", "Files:"] + [f"  {os.path.basename(f)}  ({os.path.getsize(f) / 2 ** 20:,.0f} MB)" for f in files]) + "\n"


# ---------- all of it

def main(argv=None):
    a = argparse.ArgumentParser()
    a.add_argument("folder")
    a.add_argument("--odx", default=os.environ.get("TOPFLIGHT_ODX") or r"C:\ODX")
    a.add_argument("--split", type=int, help="photos in each part")
    a.add_argument("--keep", action="store_true", help="keep the working files")
    a = a.parse_args(argv)
    os.environ["TOPFLIGHT_ODX"] = a.odx
    folder = os.path.abspath(a.folder.strip('"'))
    began = time.time()
    job = load_job(folder)
    horizontal, vertical, h_unit, v_unit = site_crs(job)
    photos = find_photos(folder)
    if len(photos) < 5:
        raise Stop("There are fewer than 5 JPG photos in this folder and the folders in it.")
    names = flat_names(photos)
    missing = {m["photo"] for g in job.get("gcps", []) for m in g.get("marks", [])} - set(names)
    if missing:
        raise Stop(f"{len(missing)} photos with marked points aren't in this folder, for example {sorted(missing)[0]}. "
                   f"{JOB} must be in the same folder you picked on the portal.")
    gb = memory_gb()
    how = plan(len(photos), gb, a.split, job.get("megapixels") or 20)
    need = disk_gb(len(photos), how["part"], job.get("megapixels") or 20)
    free = shutil.disk_usage(folder).free / 2 ** 30
    say(f"{job['site']['name']}: {len(photos):,} photos, {sum(1 for g in job.get('gcps', []) if g.get('marks'))} control points")
    say(f"This PC has {gb:.0f} GB of memory and {free:,.0f} GB free on this drive.")
    if free < need:
        raise Stop(f"This needs about {need:,.0f} GB free while it works, and there is {free:,.0f} GB. Free up space or move the folder to a bigger drive.")
    say(f"Working in parts of about {how['part']} photos, to fit in memory." if how["part"] else "Working on all the photos at once.")
    say("Keep the PC awake. You can use it meanwhile, but it will be slow. If it is interrupted, run it again: it carries on.\n")

    work = os.path.join(folder, WORK)
    images = os.path.join(work, "odx", "images")
    os.makedirs(images, exist_ok=True)
    if how["part"]:
        check_links(work)
    link_photos(photos, names, images)
    lines, points = control_lines(job, horizontal, v_unit, names)
    if lines:
        with open(os.path.join(work, "gcp_list.txt"), "w", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n")
    points_file = os.path.join(work, "points.json")
    with open(points_file, "w", encoding="utf-8") as f:
        json.dump({"zone": zone_of(float(job["center"][0])), "points": points}, f)
    log_path = os.path.join(work, "log.txt")

    def attempt(part):
        return run_odx(a.odx, odx_args(job, work, how["threads"], part, bool(lines)), log_path, part, points_file)

    # The engine has already finished for these photos and marks: only the results are left to write.
    done = os.path.join(work, "engine-done.json")
    with open(os.path.join(folder, JOB), encoding="utf-8-sig") as f:
        same = [f.read(), sorted(names)]
    try:
        with open(done, encoding="utf-8") as f:
            saved = json.load(f)
        finished = saved["same"] == same
        how["part"] = saved["part"] if finished else how["part"]
    except (OSError, ValueError, KeyError):
        finished = False
    code, memory = (0, False) if finished else attempt(how["part"])
    if code and memory and not how["part"]:
        how["part"] = max(60, int(min(how["fits"], len(photos)) * PART * 0.7))
        say(f"\n  Memory ran out. Starting again in parts of about {how['part']} photos.")
        shutil.rmtree(os.path.join(work, "odx"))
        link_photos(photos, names, images)
        code, memory = attempt(how["part"])
    if code and memory:
        raise Stop("Memory ran out. Close other programs, or restart the PC, and run it again: it carries on from the parts it has finished. "
                   f"If it stops in the same place twice, send Claude the end of this file: {log_path}")
    if code:
        raise Stop(f"The engine stopped with an error. Send Claude the end of this file: {log_path}")
    with open(done, "w", encoding="utf-8") as f:
        json.dump({"same": same, "part": how["part"]}, f)
    say("\nWriting the results in the site's coordinate system")
    out = os.path.join(folder, RESULTS)
    files, rows = finish(job, work, out, horizontal, vertical, h_unit, v_unit, points)
    took = f"{int((time.time() - began) // 3600)} h {int((time.time() - began) // 60 % 60)} min"
    text = report(job, rows, files, len(photos), how["part"], horizontal, h_unit, v_unit, took)
    with open(os.path.join(out, "Accuracy report.txt"), "w", encoding="utf-8") as f:
        f.write(text)
    if not a.keep:
        shutil.rmtree(work, ignore_errors=True)  # the photos in it were second names for the originals
    say("\n" + text)
    say(f"Done. Upload the .tif files and the .laz in this folder on the site's Manage page:\n  {out}")


if __name__ == "__main__":
    try:
        main()
    except Stop as e:
        say(f"\nSTOPPED: {e}")
        sys.exit(1)
    except Exception:
        import traceback
        traceback.print_exc()
        say("\nSTOPPED by a fault in the kit. Send Claude the lines above. What is done so far is kept, so running it again is quick.")
        sys.exit(1)
