import * as maplibregl from './vendor/maplibre/maplibre-gl.mjs';

export const { Marker } = maplibregl;
export const STATE_BOUNDS = [[-87.7, 24.4], [-79.95, 31.05]];

const OUTLINE_FADE = ['interpolate', ['linear'], ['zoom'], 7, 1, 9.5, 0];
const LABEL_PAINT = { 'text-color': '#fff', 'text-halo-color': 'rgba(10,22,30,.85)', 'text-halo-width': 1.4 };

export function createMap(container, outline) {
  const map = new maplibregl.Map({
    container,
    style: buildStyle(outline),
    center: [-83.4, 27.6],
    zoom: 4.8,
    minZoom: 4.6,
    maxZoom: 20,
    maxPitch: 78,
    maxBounds: [[-104, 14], [-62, 40]],
    attributionControl: false,
  });
  map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
  showBuildingsOnlyWhenTilted(map);
  return map;
}

function buildStyle(outline) {
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      satellite: {
        type: 'raster', tileSize: 256, maxzoom: 19,
        tiles: ['https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?blankTile=false'],
        attribution: 'Imagery: Esri, Maxar, Earthstar Geographics and the GIS User Community',
      },
      osm: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
      outside: { type: 'geojson', data: everythingExcept(outline) },
      outline: { type: 'geojson', data: outline },
    },
    sky: {
      'sky-color': '#5fa8d3', 'horizon-color': '#dcecf2', 'fog-color': '#dcecf2',
      'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.85,
    },
    layers: [
      { id: 'sea', type: 'background', paint: { 'background-color': '#0d2f45' } },
      { id: 'satellite', type: 'raster', source: 'satellite', paint: { 'raster-fade-duration': 200 } },
      { id: 'outside', type: 'fill', source: 'outside', paint: { 'fill-color': '#0a1c2b', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 7, 0.42, 9.5, 0], 'fill-antialias': false } },
      { id: 'outline', type: 'line', source: 'outline', paint: { 'line-color': '#ffc52e', 'line-width': 2, 'line-opacity': OUTLINE_FADE } },
      // Invisible, but keeps road shapes loaded so street level can snap to them.
      { id: 'roads', type: 'line', source: 'osm', 'source-layer': 'transportation', minzoom: 12, filter: ['!=', ['get', 'class'], 'rail'], paint: { 'line-opacity': 0, 'line-width': 1 } },
      { id: 'buildings', type: 'fill-extrusion', source: 'osm', 'source-layer': 'building', minzoom: 14.5, filter: ['!', ['has', 'hide_3d']], layout: { visibility: 'none' }, paint: { 'fill-extrusion-color': '#e9e4d8', 'fill-extrusion-height': ['get', 'render_height'], 'fill-extrusion-base': ['get', 'render_min_height'], 'fill-extrusion-opacity': 0.78 } },
      { id: 'road-names', type: 'symbol', source: 'osm', 'source-layer': 'transportation_name', minzoom: 14, layout: { 'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 12 }, paint: LABEL_PAINT },
      { id: 'towns', type: 'symbol', source: 'osm', 'source-layer': 'place', minzoom: 5, filter: ['match', ['get', 'class'], ['city', 'town'], true, false], layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': ['match', ['get', 'class'], 'city', 14, 12], 'symbol-sort-key': ['get', 'rank'], 'text-padding': 12 }, paint: { ...LABEL_PAINT, 'text-opacity': 0.9 } },
    ],
  };
}

function everythingExcept(outline) {
  const world = [[-179, -80], [179, -80], [179, 80], [-179, 80], [-179, -80]];
  const holes = outline.geometry.coordinates.map((polygon) => polygon[0]);
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [world, ...holes] } };
}

// Seen from straight above, 3D blocks would cover the real roofs in the photo.
function showBuildingsOnlyWhenTilted(map) {
  let shown = false;
  map.on('pitch', () => {
    const tilted = map.getPitch() > 25;
    if (tilted === shown || !map.getLayer('buildings')) return;
    shown = tilted;
    map.setLayoutProperty('buildings', 'visibility', tilted ? 'visible' : 'none');
  });
}

export function cameraHeightFeet(map) {
  const metersPerPixel = (40075016.7 * Math.cos((map.getCenter().lat * Math.PI) / 180)) / (512 * 2 ** map.getZoom());
  const halfFov = (map.getVerticalFieldOfView() * Math.PI) / 360;
  const pixelsToCenter = map.getContainer().clientHeight / 2 / Math.tan(halfFov);
  return pixelsToCenter * Math.cos((map.getPitch() * Math.PI) / 180) * metersPerPixel * 3.28084;
}

export function milesBetween([lonA, latA], [lonB, latB]) {
  const rad = Math.PI / 180;
  const h = Math.sin(((latB - latA) * rad) / 2) ** 2
    + Math.cos(latA * rad) * Math.cos(latB * rad) * Math.sin(((lonB - lonA) * rad) / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(h));
}

export function nearestRoadPoint(map, { lng, lat }) {
  const squash = Math.cos((lat * Math.PI) / 180);
  let best = null;
  for (const road of map.querySourceFeatures('osm', { sourceLayer: 'transportation', filter: ['!=', ['get', 'class'], 'rail'] })) {
    const { type, coordinates } = road.geometry;
    const lines = type === 'LineString' ? [coordinates] : type === 'MultiLineString' ? coordinates : [];
    for (const line of lines) {
      for (let i = 1; i < line.length; i++) {
        const hit = closestOnSegment([lng, lat], line[i - 1], line[i], squash);
        if (!best || hit.distance < best.distance) best = hit;
      }
    }
  }
  return best && { at: best.at, miles: milesBetween([lng, lat], best.at) };
}

function closestOnSegment(point, a, b, squash) {
  const dx = (b[0] - a[0]) * squash;
  const dy = b[1] - a[1];
  const px = (point[0] - a[0]) * squash;
  const py = point[1] - a[1];
  const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy || 1)));
  return {
    at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
    distance: Math.hypot(px - dx * t, py - dy * t),
  };
}
