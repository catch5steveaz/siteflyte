// The 3D surface: a flight's orthomosaic laid over its elevation model, as one solid ground you can
// look at from any side. It needs only the two files every 2D flight has, so a flight with no point
// cloud or mesh still has a 3D view. Both are the cloud-optimized GeoTIFFs the 2D map reads, loaded
// piece by piece as you come closer.
import { Box3 } from 'three';
import TerrainMap from '@giro3d/giro3d/entities/Map.js';
import ColorLayer from '@giro3d/giro3d/core/layer/ColorLayer.js';
import ElevationLayer from '@giro3d/giro3d/core/layer/ElevationLayer.js';
import CoordinateSystem from '@giro3d/giro3d/core/geographic/CoordinateSystem.js';
import GeoTIFFSource from '@giro3d/giro3d/sources/GeoTIFFSource.js';
import { flightToFt } from './crs.js';
import { fillHeights, wantsFiner } from './fillheights.js';
import { orthoBands, clearEmpty } from './orthobands.js';

// As in the 2D map (main.js COG_OPTS): room for whole tiles, so none comes back cut short.
const cacheOptions = { blockSize: 256 * 1024, cacheSize: 256 };
const TIMEOUT = 60_000; // a slow connection in the field

const scratch = new Box3();

/** Giro3D's subdivisionThreshold per detail level: lower draws finer tiles sooner. */
export const surfaceThreshold = (level) => (level === 'high' ? 0.8 : 1.4);

/**
 * A coordinate system like `crs` whose heights are in the elevation model's own unit: Giro3D scales
 * the surface by the ratio of the two. `k` is scene units per elevation unit; nearly always 1.
 */
const withHeightUnit = (crs, k) => (Math.abs(k - 1) < 1e-9 ? crs
  : Object.create(crs, { metersPerVerticalUnit: { value: crs.metersPerVerticalUnit * k } }));

/** The elevation model, with its heights carried on past its edges (fillheights.js says why). */
class HeightSource extends GeoTIFFSource {
  async createTexture(buffers) {
    const made = await super.createTexture(buffers);
    const { data, width, height } = made.texture.image ?? {};
    if (data && fillHeights(data, width, height, data.length / (width * height))) made.texture.needsUpdate = true;
    return made;
  }
}

/**
 * A map that picks its detail by how far off the ground is. Giro3D measures how big a piece looks on
 * screen, which fails for the piece you are standing on: it stayed as coarse as from far above.
 */
class GroundMap extends TerrainMap {
  shouldSubdivide(context, tile) {
    const box = tile.getWorldSpaceBoundingBox(scratch);
    const across = Math.max(box.max.x - box.min.x, box.max.y - box.min.y);
    if (across <= this.smallestTile) return false; // finer than the files are
    const { camera, height } = context.view;
    const { width: w, height: h } = tile.textureSize;
    return wantsFiner({ across, away: box.distanceToPoint(camera.position), fov: camera.fov, pixels: height, texture: Math.max(w, h), threshold: this.subdivisionThreshold });
  }
}

/**
 * The orthomosaic, whichever way it marks its empty parts: a fourth, see-through band, or (Virtual
 * Surveyor's) three bands with a color, black, that stands for empty.
 */
class PhotoSource extends GeoTIFFSource {
  async initializeOnce() {
    await super.initializeOnce();
    const { channels, empty } = orthoBands(this._sampleCount, this._nodata);
    this._channels = channels;
    this._empty = empty;
    this._nodata = null; // Giro3D would test each band by itself: any pure color would turn see-through
  }
  async createTexture(buffers) {
    const made = await super.createTexture(buffers);
    const data = made.texture.image?.data;
    if (this._empty !== null && data && clearEmpty(data, this._empty)) made.texture.needsUpdate = true;
    return made;
  }
}

/**
 * Adds a flight's surface to the scene. Resolves to { map, extent: [w, s, e, n], z: [low, high] or
 * null } in the site's own units, once its files are open.
 */
export async function addTerrain({ instance, crs, siteDef, flight, flightFile, detail, visible, clippingPlanes }) {
  const url = (name) => new URL(flightFile(flight, name), location.origin).href;
  const toFt = flightToFt(flight, siteDef);
  const elevation = new HeightSource({ url: url('dsm_native.cog.tif'), crs: withHeightUnit(crs, toFt / siteDef.vToFt), cacheOptions, httpTimeout: TIMEOUT });
  await elevation.initialize({ targetProjection: crs });
  const extent = elevation.getExtent();
  const range = flight.dsmRangeFt?.every(Number.isFinite) ? flight.dsmRangeFt : null;
  const map = new GroundMap({
    extent,
    discardNoData: true, // nothing where the elevation model has no heights, instead of a pit
    backgroundOpacity: 0,
    lighting: false, // the photo has its own light and shadow
    terrain: { segments: 64, stitching: true, skirts: { enabled: false, depth: 0 } }, // no walls hanging off the edge of the site
    subdivisionThreshold: surfaceThreshold(detail),
  });
  map.name = 'surface';
  map.smallestTile = 64 * Math.abs(elevation._images[0].resolution[0]);
  await instance.add(map);
  map.visible = visible;
  map.clippingPlanes = clippingPlanes;
  await map.addLayer(new ElevationLayer({
    name: 'elevation', source: elevation, extent,
    ...(range && { minmax: { min: range[0] / toFt, max: range[1] / toFt } }),
  }));
  await map.addLayer(new ColorLayer({
    name: 'orthomosaic',
    // Web Mercator; its bands are worked out when it opens.
    source: new PhotoSource({ url: url('ortho.cog.tif'), crs: CoordinateSystem.epsg3857, cacheOptions, httpTimeout: TIMEOUT }),
  }));
  return { map, extent: [extent.west, extent.south, extent.east, extent.north], z: range && range.map((v) => v / siteDef.vToFt) };
}
