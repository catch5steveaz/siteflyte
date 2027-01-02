"""Starts ODX, and when a big job is cut into parts, fits all the parts to the control points together.

ODX lines its parts up on the drone's GPS, which for an RTK drone overrules the control points, and its
heights are ellipsoid heights. So parts are built on GPS alone, and where ODX joins them this works out
where each control point really fell (from the clicks in the photos), and moves the whole model, every
part by the same amount, onto the surveyed coordinates.
"""
import json
import os
import runpy
import sys

ODX = os.environ["TOPFLIGHT_ODX"]
RUN = os.path.join(ODX, "run.py")


def similarity(a, b, move_only):
    """s, R, t with b = s R a + t, by least squares."""
    import numpy as np
    a, b = np.asarray(a, float), np.asarray(b, float)
    ma, mb = a.mean(0), b.mean(0)
    if move_only:
        return 1.0, np.eye(3), mb - ma
    u, d, vt = np.linalg.svd((b - mb).T @ (a - ma))
    fix = np.diag([1, 1, np.sign(np.linalg.det(u @ vt))])
    r = u @ fix @ vt
    s = (d * np.diag(fix)).sum() / ((a - ma) ** 2).sum()
    return s, r, mb - s * r @ ma


def spread(points):
    """How far the points reach across their narrow direction, in meters (flat map)."""
    import numpy as np
    p = np.asarray(points, float)[:, :2]
    return float(np.linalg.svd(p - p.mean(0), compute_uv=False)[-1] / max(1, len(p)) ** 0.5)


def install():
    import numpy as np
    from opensfm import multiview, pymap
    from opensfm.dataset import DataSet
    from opensfm.large import tools
    from modules import log
    from pyproj import Transformer

    with open(os.environ["TOPFLIGHT_POINTS"], encoding="utf-8") as f:
        spec = json.load(f)
    if not spec["points"]:
        return
    original = tools.align_reconstructions

    def align(reconstruction_shots, name, *rest, **kw):
        moves = original(reconstruction_shots, name, *rest, **kw)
        ref = DataSet(next(iter(reconstruction_shots)).submodel_path).load_reference()
        lla = Transformer.from_crs(f"+proj=utm +zone={spec['zone']} +datum=WGS84 +units=m +no_defs", "EPSG:4326", always_xy=True)
        fit, found, rtk = {}, {"gcp": [], "check": []}, []
        for shots in reconstruction_shots.values():
            rtk += [float(np.mean(s.metadata.gps_accuracy.value)) for s in shots.values()]
        for p in spec["points"]:
            lon, lat = lla.transform(p["x"], p["y"])
            want = np.array(ref.to_topocentric(lat, lon, p["z"]))
            origins, rays = [], []
            for key, shots in reconstruction_shots.items():
                s, A, b = moves[key]
                here = set(shots.keys())
                for m in p["marks"]:
                    if m["photo"] not in here:
                        continue  # each photo is only in the part, or parts, around it
                    shot = shots[m["photo"]]
                    w, h = shot.camera.width, shot.camera.height
                    size = max(w, h)
                    xy = np.array([(m["px"] + 0.5 - w / 2) / size, (m["py"] + 0.5 - h / 2) / size])
                    origins.append(s * A.dot(shot.pose.get_origin()) + b)
                    rays.append(A.dot(shot.pose.get_rotation_matrix().T.dot(shot.camera.pixel_bearing(xy))))
            at = nearest(origins, rays)
            if at is None:
                log.WARNING(f"Control point {p['name']} could not be placed: too few photos in the finished model")
                continue
            found[p["role"]].append((p["name"], at, want))
        use = found["gcp"]
        if not use:
            log.WARNING("No control point could be placed, so the parts stay on the drone's GPS")
            return moves
        a, b = [x[1] for x in use], [x[2] for x in use]
        # An RTK drone is already true to scale and level: only a move. Otherwise scale and turn too.
        exact = float(np.median(rtk)) < 0.2
        S, R, T = similarity(a, b, exact or len(use) < 3 or spread(a) < 10)
        log.INFO(f"Moved the model {np.round(T, 3).tolist()} m onto {len(use)} control points")
        out = {}
        for role, rows in found.items():
            for n, at, want in rows:
                out["".join(c if c.isalnum() or c in "_.-" else "_" for c in n)] = (S * R.dot(at) + T - want).tolist()
        with open(os.path.join(os.path.dirname(os.environ["TOPFLIGHT_POINTS"]), "odx", "topflight_fit.json"), "w") as f:
            json.dump(out, f)
        return {k: (S * s, R.dot(A), S * R.dot(t) + T) for k, (s, A, t) in moves.items()}

    def nearest(origins, rays, limit=0.02):
        """The point closest to all the lines of sight, without the lines that miss it (radians)."""
        o, d = np.asarray(origins, float), np.asarray(rays, float)
        while len(o) >= 2:
            d = d / np.linalg.norm(d, axis=1)[:, None]
            m = np.eye(3)[None] - d[:, :, None] * d[:, None, :]
            # Weighted by distance, since a click is an angle.
            x = np.linalg.solve(m.sum(0), np.einsum("nij,nj->i", m, o))
            v = x - o
            off = np.linalg.norm(np.einsum("nij,nj->ni", m, v), axis=1) / np.linalg.norm(v, axis=1)
            if off.max() <= limit:
                return x
            keep = np.arange(len(o)) != off.argmax()
            o, d = o[keep], d[keep]
        return None

    tools.align_reconstructions = align


if __name__ == "__main__":
    sys.path.insert(0, ODX)
    sys.argv[0] = RUN
    os.chdir(ODX)
    if os.environ.pop("TOPFLIGHT_PARTS", None) or os.environ.get("TOPFLIGHT_POINTS"):
        import modules.context  # noqa: F401  puts ODX's own packages on the path
        install()
    runpy.run_path(RUN, run_name="__main__")
