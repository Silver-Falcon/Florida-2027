import { CATEGORIES, PLACES } from './places.js';
import { PHOTOS } from './photos.js';
import { createMap, Marker, STATE_BOUNDS, cameraHeightFeet, milesBetween, nearestRoadPoint } from './map.js';
import { createTour, sleep } from './tour.js';
import { createVoice } from './voice.js';
import { setUpSearch } from './search.js';
import { prepareStreet, revealStreet, closeStreet, isStreetOpen } from './street.js';

const $ = (id) => document.getElementById(id);
const calmMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const narrow = matchMedia('(max-width: 820px)');
const touch = matchMedia('(pointer: coarse)').matches;
const PICKS_KEY = 'falcon-florida.my-tour';

const GLYPHS = {
  wild: '<path d="M10 17V9M10 11C6 11 4 8.500 4 5c3.500 0 6 2 6 6zM10 9c0-3 2-5 6-5 0 3.500-2 5-6 5z"/>',
  forts: '<path d="M4 17V5h3v2.500h1.700V5h2.600v2.500H13V5h3v12zM8.500 17v-4h3v4"/>',
  art: '<path d="M3 8l7-4.500L17 8zM5 8v7M8.300 8v7M11.700 8v7M15 8v7M3 16.500h14"/>',
  big: '<path d="M10 2.500c2.500 2 3 5 3 8v3H7v-3c0-3 .5-6 3-8zM7 10l-3 3.500V16l3-1.500M13 10l3 3.500V16l-3-1.500M10 16v2"/>',
};
const glyph = (cat) => `<svg viewBox="0 0 20 20" aria-hidden="true">${GLYPHS[cat]}</svg>`;

const outline = await (await fetch('florida-outline.json')).json();
const map = createMap('map', outline);
const pins = new Map();
const shownCategories = new Set(Object.keys(CATEGORIES));
const myTour = new Set(readPicks());
let selected = null;
let foundPin = null;
let orbitFrame = 0;
let picking = false;
let toastTimer = 0;
let voiceOn = true;
let welcomeDue = false;

// ---------- Camera ----------

function applyPanelPadding() {
  const panel = $('panel');
  const open = !panel.classList.contains('closed');
  map.setPadding(narrow.matches
    ? { left: 0, right: 0, top: 120, bottom: open ? panel.offsetHeight + 24 : 90 }
    : { left: open ? panel.offsetWidth + 16 : 0, right: 130, top: 0, bottom: 60 });
}

function showWholeState() {
  stopOrbit();
  const camera = map.cameraForBounds(STATE_BOUNDS, { padding: narrow.matches ? 24 : { top: 40, bottom: 40, left: 40, right: 130 } });
  map.flyTo({ ...camera, pitch: 0, bearing: 0, duration: 3500 });
}

function flyToPlace(place, duration = 6000) {
  stopOrbit();
  map.flyTo({ center: place.at, zoom: place.zoom - (narrow.matches ? 0.8 : 0), pitch: 58, bearing: place.bearing, duration });
}

function arrival(signal) {
  return new Promise((resolve, reject) => {
    if (!map.isMoving()) return resolve();
    const onEnd = () => { signal?.removeEventListener('abort', onAbort); resolve(); };
    const onAbort = () => { map.off('moveend', onEnd); map.stop(); reject(signal.reason); };
    map.once('moveend', onEnd);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function startOrbit() {
  stopOrbit();
  if (calmMotion) return;
  let last = performance.now();
  const turn = (now) => {
    map.setBearing(map.getBearing() + Math.min(now - last, 60) * 0.006);
    last = now;
    orbitFrame = requestAnimationFrame(turn);
  };
  orbitFrame = requestAnimationFrame(turn);
  $('detail-view').querySelector('[data-act=orbit]')?.setAttribute('aria-pressed', 'true');
}

function stopOrbit() {
  cancelAnimationFrame(orbitFrame);
  orbitFrame = 0;
  $('detail-view').querySelector('[data-act=orbit]')?.setAttribute('aria-pressed', 'false');
}

// ---------- Street level ----------

async function goToStreet(spot, name, signal) {
  stopOrbit();
  const ticket = prepareStreet(spot);
  map.easeTo({ center: spot.at, zoom: 19.6, pitch: 74, bearing: spot.heading ?? map.getBearing(), duration: 2200 });
  await arrival(signal);
  revealStreet(name, ticket);
}

function backToSky() {
  if (!closeStreet()) return;
  map.easeTo({ zoom: Math.min(map.getZoom(), 17), pitch: 55, duration: 1800 });
}

function setPicking(on) {
  picking = on;
  $('street-pick').setAttribute('aria-pressed', on);
  document.body.classList.toggle('picking', on);
  if (!on) return hideToast();
  const press = touch ? 'tap' : 'click';
  toast(map.getZoom() < 13 ? `Pick an area to zoom in, then ${press} a road to stand on it.` : `Now ${press} a road to stand on it.`, 0);
}

async function pickStreetSpot(lngLat) {
  if (map.getZoom() < 13) {
    map.flyTo({ center: lngLat, zoom: 16, pitch: 30, duration: 4000 });
    return toast(`Now ${touch ? 'tap' : 'click'} a road to stand on it.`, 0);
  }
  const road = nearestRoadPoint(map, lngLat);
  if (!road || road.miles > 0.15) return toast(touch ? 'No road there. Tap closer to a road, or tap Street again to cancel.' : 'No road there. Click closer to a road, or press Esc to cancel.', 0);
  setPicking(false);
  await goToStreet({ at: road.at, heading: Math.round((map.getBearing() + 360) % 360) }, 'Street level');
}

// ---------- Places ----------

function renderFilters() {
  $('filters').innerHTML = Object.entries(CATEGORIES).map(([key, { label, color }]) =>
    `<button data-cat="${key}" aria-pressed="${shownCategories.has(key)}" style="--cat:${color}"><i class="diamond">${glyph(key)}</i>${label}</button>`).join('');
}

function renderList() {
  $('place-list').innerHTML = PLACES.filter((place) => shownCategories.has(place.cat)).map((place) => `
    <li><button data-id="${place.id}" style="--cat:${CATEGORIES[place.cat].color}">
      <i class="diamond">${glyph(place.cat)}</i>
      <span><strong>${place.name}</strong><small>${place.town}</small></span>
    </button></li>`).join('') || '<li class="empty">Every kind of place is switched off. Turn one on above.</li>';
}

function renderDetail(place) {
  const { label, color } = CATEGORIES[place.cat];
  const photo = PHOTOS[place.id];
  const view = $('detail-view');
  view.style.setProperty('--cat', color);
  view.innerHTML = `
    <button class="quiet back" data-act="back">← All places</button>
    <figure>
      <img src="${photo.src}" alt="${place.name}" width="960" height="600">
      <figcaption><a href="${photo.page}" target="_blank" rel="noopener">Photo: ${photo.by}, ${photo.license}</a></figcaption>
    </figure>
    <p class="kind"><i class="diamond">${glyph(place.cat)}</i>${label}</p>
    <h2>${place.name}</h2>
    <p class="town">${place.town}</p>
    <p class="hook">${place.hook}</p>
    <div class="actions">
      <button class="go" data-act="street">See it from the street</button>
      <button class="outlined" data-act="orbit" aria-pressed="false">Circle it</button>
    </div>
    <button class="more" data-act="more" aria-expanded="false" aria-controls="more-body">More about this place</button>
    <div id="more-body"><div>
      ${place.story.map((text) => `<p>${text}</p>`).join('')}
      <dl>${place.facts.map(([term, value]) => `<div><dt>${term}</dt><dd>${value}</dd></div>`).join('')}</dl>
      <button class="outlined" data-act="pick" aria-pressed="${myTour.has(place.id)}">${pickLabel(place)}</button>
      <p class="source"><a href="https://en.wikipedia.org/wiki/${encodeURIComponent(place.wiki)}" target="_blank" rel="noopener">Read more on Wikipedia</a></p>
    </div></div>`;
  view.querySelector('img').onerror = () => view.querySelector('figure').remove();
}

const pickLabel = (place) => (myTour.has(place.id) ? 'Remove from my tour' : 'Add to my tour');

function select(place) {
  selected = place;
  for (const [id, { element }] of pins) element.classList.toggle('selected', id === place?.id);
  $('list-view').hidden = Boolean(place);
  $('detail-view').hidden = !place;
  if (place) {
    renderDetail(place);
    $('panel-body').scrollTop = 0;
  }
  arrangeLabels();
}

function visitPlace(place) {
  clearFoundPin();
  tour.stop();
  setPicking(false);
  openPanel(true);
  select(place);
  flyToPlace(place);
}

// ---------- Search ----------

function goToFound(found) {
  const marked = PLACES.find((place) => `place:${place.id}` === found.id);
  if (marked) return visitPlace(marked);
  tour.stop();
  stopOrbit();
  setPicking(false);
  select(null);
  dropFoundPin(found);
  if (narrow.matches) openPanel(false);
  const [west, south, east, north] = found.extent ?? [];
  const fit = found.extent && map.cameraForBounds([[west, south], [east, north]], { padding: 30, maxZoom: 17.5 });
  map.flyTo({ ...(fit || { center: found.at, zoom: 17 }), pitch: 40, bearing: 0, duration: 5000 });
}

function dropFoundPin({ name, at }) {
  clearFoundPin();
  const element = document.createElement('div');
  element.className = 'pin selected named';
  element.innerHTML = '<i class="diamond"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="9" cy="9" r="5"/><path d="M13 13l4 4"/></svg></i><span class="tag"></span>';
  element.querySelector('.tag').textContent = name;
  foundPin = new Marker({ element, anchor: 'bottom' }).setLngLat(at).addTo(map);
}

function clearFoundPin() {
  foundPin?.remove();
  foundPin = null;
}

const DETAIL_ACTIONS = {
  back: () => { tour.stop(); stopOrbit(); select(null); },
  street: () => { tour.pause(); goToStreet(selected.street, selected.name); },
  orbit: () => { tour.pause(); orbitFrame ? stopOrbit() : startOrbit(); },
  more: (button) => {
    const open = button.getAttribute('aria-expanded') !== 'true';
    button.setAttribute('aria-expanded', open);
    button.textContent = open ? 'Show less' : 'More about this place';
  },
  pick: (button) => {
    myTour.has(selected.id) ? myTour.delete(selected.id) : myTour.add(selected.id);
    savePicks();
    button.textContent = pickLabel(selected);
    button.setAttribute('aria-pressed', myTour.has(selected.id));
    renderRoutes();
  },
};

function readPicks() {
  try { return JSON.parse(localStorage.getItem(PICKS_KEY)) ?? []; } catch { return []; }
}

function savePicks() {
  try { localStorage.setItem(PICKS_KEY, JSON.stringify([...myTour])); } catch { /* private window: keep it for this visit only */ }
}

// ---------- Pins ----------

function addPins() {
  for (const place of PLACES) {
    const element = document.createElement('button');
    element.className = 'pin';
    element.style.setProperty('--cat', CATEGORIES[place.cat].color);
    element.setAttribute('aria-label', place.name);
    element.innerHTML = `<i class="diamond">${glyph(place.cat)}</i><span class="tag">${place.name}</span>`;
    element.addEventListener('click', (event) => { event.stopPropagation(); visitPlace(place); });
    const marker = new Marker({ element, anchor: 'bottom' }).setLngLat(place.at).addTo(map);
    pins.set(place.id, { marker, element, place, width: 0 });
  }
  for (const pin of pins.values()) pin.width = pin.element.querySelector('.tag').offsetWidth;
}

// Shows as many names as fit without overlapping; the selected place always wins, then the highlights.
function arrangeLabels() {
  const rank = ({ place }) => (place === selected ? 0 : place.highlight ? 1 : 2);
  const taken = [];
  for (const pin of [...pins.values()].sort((a, b) => rank(a) - rank(b))) {
    const visible = shownCategories.has(pin.place.cat);
    pin.element.hidden = !visible;
    const { x, y } = map.project(pin.place.at);
    const box = [x - 16, y - 62, x + 24 + pin.width, y - 14];
    const clear = taken.every((other) => box[2] < other[0] || box[0] > other[2] || box[3] < other[1] || box[1] > other[3]);
    pin.element.classList.toggle('named', visible && clear);
    if (visible && clear) taken.push(box);
  }
}

// ---------- Zoom ladder ----------

const ZOOM_STOPS = [
  { label: 'State', zoom: 6.4, go: showWholeState },
  { label: 'Region', zoom: 9 },
  { label: 'City', zoom: 12 },
  { label: 'Blocks', zoom: 15 },
  { label: 'Rooftops', zoom: 18 },
];

function renderZoomStops() {
  const { min, max } = $('zoom-range');
  $('zoom-stops').innerHTML = ZOOM_STOPS.map(({ label, zoom }, i) =>
    `<button data-stop="${i}" style="bottom:${((zoom - min) / (max - min)) * 100}%">${label}</button>`).join('');
}

function goToZoomStop({ zoom, go }) {
  stopOrbit();
  go ? go() : map.easeTo({ zoom, duration: 2200 });
}

function updateReadout() {
  const feet = cameraHeightFeet(map);
  $('altitude').textContent = feet > 10560 ? `${Math.round(feet / 5280).toLocaleString('en-US')} mi up` : `${(Math.round(feet / 10) * 10).toLocaleString('en-US')} ft up`;
  if (document.activeElement !== $('zoom-range') || !$('zoom-range').matches(':active')) $('zoom-range').value = map.getZoom();
  $('tilt').setAttribute('aria-pressed', map.getPitch() > 25);
  $('north').style.setProperty('--turn', `${-map.getBearing()}deg`);
}

// ---------- Tour ----------

const ROUTES = {
  highlights: { label: 'Highlights', stops: () => PLACES.filter((place) => place.highlight) },
  all: { label: 'Everything', stops: () => PLACES },
  ...Object.fromEntries(Object.entries(CATEGORIES).map(([key, { label }]) => [key, { label, stops: () => PLACES.filter((place) => place.cat === key) }])),
  mine: { label: 'My tour', stops: () => PLACES.filter((place) => myTour.has(place.id)) },
};

function renderRoutes() {
  const current = $('tour-route').value || 'highlights';
  $('tour-route').innerHTML = Object.entries(ROUTES).map(([key, { label, stops }]) => {
    const count = stops().length;
    return `<option value="${key}" ${count ? '' : 'disabled'}>${label} (${count || 'add places first'})</option>`;
  }).join('');
  $('tour-route').value = ROUTES[current].stops().length ? current : 'highlights';
}

const tour = createTour({
  visit: {
    fly: async (place, ms, signal) => {
      select(place);
      flyToPlace(place, ms);
      if (voiceOn) voice.prepare(place.id);
      const welcome = welcomeDue && voiceOn ? voice.say('welcome', signal) : null;
      welcomeDue = false;
      await Promise.all([arrival(signal), welcome]);
    },
    lookTime: (place, ms) => (voiceOn ? Math.max(ms, voice.milliseconds(place.id)) : ms),
    look: async (place, ms, signal) => {
      startOrbit();
      const next = tour.state.stops[tour.state.index + 1];
      if (voiceOn && next) voice.prepare(next.id);
      try { await Promise.all([sleep(ms, signal), voiceOn ? voice.say(place.id, signal) : null]); } finally { stopOrbit(); }
    },
    street: async (place, ms, signal) => { await goToStreet(place.street, place.name, signal); await sleep(ms, signal); },
    leaveStreet: closeStreet,
  },
  onChange: renderTour,
});

const voice = createVoice({ onProblem: (message) => toast(message), onInterrupted: () => tour.pause() });

function setVoice(on) {
  voiceOn = on;
  voice.setMuted(!on);
  $('tour-voice').setAttribute('aria-pressed', on);
  $('tour-voice-choice').checked = on;
}

function renderTour({ status, stops, index, phase, phaseMs, finished }) {
  const live = status !== 'idle';
  $('tour-idle').hidden = live;
  $('tour-live').hidden = !live;
  document.body.classList.toggle('touring', live);
  if (finished) { select(null); showWholeState(); toast('That was the last stop.'); if (voiceOn) voice.say('goodbye'); }
  if (!live) return;

  const next = stops[index + 1];
  $('tour-status').querySelector('strong').textContent = `${index + 1} of ${stops.length}: ${stops[index].name}`;
  $('tour-status').querySelector('span').textContent = next
    ? `Next: ${next.name}, ${Math.round(milesBetween(stops[index].at, next.at))} mi`
    : 'Last stop';
  $('tour-pause').setAttribute('aria-label', status === 'playing' ? 'Pause tour' : 'Resume tour');
  $('tour-pause').innerHTML = status === 'playing'
    ? '<svg viewBox="0 0 20 20"><path d="M7 4v12M13 4v12"/></svg>'
    : '<svg viewBox="0 0 20 20"><path d="M6 4l10 6-10 6z"/></svg>';
  $('tour-prev').disabled = index === 0;
  $('tour-next').disabled = !next;
  $('tour-progress').innerHTML = stops.map((_, i) =>
    `<li class="${i < index ? 'done' : i === index ? `now ${phase ?? 'paused'}` : ''}" style="--ms:${phaseMs}ms"></li>`).join('');
}

// ---------- Messages and panel ----------

function toast(message, ms = 4500) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').hidden = false;
  if (ms) toastTimer = setTimeout(hideToast, ms);
}

function hideToast() { $('toast').hidden = true; }

function openPanel(open) {
  $('panel').classList.toggle('closed', !open);
  $('panel-toggle').textContent = open ? 'Hide' : 'Places';
  $('panel-toggle').setAttribute('aria-expanded', open);
  applyPanelPadding();
}

// The credit stays one tap away behind its (i) button where there is no room to spell it out.
function foldCreditOnSmallScreens() {
  if (innerWidth > 1400) return;
  const credit = document.querySelector('.maplibregl-ctrl-attrib');
  credit.classList.remove('maplibregl-compact-show');
  credit.removeAttribute('open');
}

// ---------- Wiring ----------

function wireControls() {
  $('filters').addEventListener('click', (event) => {
    const cat = event.target.closest('button')?.dataset.cat;
    if (!cat) return;
    shownCategories.has(cat) ? shownCategories.delete(cat) : shownCategories.add(cat);
    renderFilters();
    renderList();
    arrangeLabels();
    $('filters').querySelector(`[data-cat=${cat}]`).focus();
  });
  $('place-list').addEventListener('click', (event) => {
    const id = event.target.closest('button')?.dataset.id;
    if (id) visitPlace(PLACES.find((place) => place.id === id));
  });
  $('detail-view').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-act]');
    if (button) DETAIL_ACTIONS[button.dataset.act](button);
  });
  $('panel-toggle').addEventListener('click', () => openPanel($('panel').classList.contains('closed')));

  $('zoom-in').addEventListener('click', () => userMoves(() => map.zoomIn()));
  $('zoom-out').addEventListener('click', () => userMoves(() => map.zoomOut()));
  $('zoom-range').addEventListener('input', (event) => userMoves(() => map.jumpTo({ zoom: Number(event.target.value) })));
  $('zoom-stops').addEventListener('click', (event) => {
    const stop = ZOOM_STOPS[event.target.dataset.stop];
    if (stop) userMoves(() => goToZoomStop(stop));
  });
  $('tilt').addEventListener('click', () => userMoves(() => map.easeTo({ pitch: map.getPitch() > 25 ? 0 : 60, duration: 900 })));
  $('north').addEventListener('click', () => userMoves(() => map.easeTo({ bearing: 0, duration: 900 })));
  $('street-pick').addEventListener('click', () => userMoves(() => setPicking(!picking)));
  $('street-close').addEventListener('click', () => { tour.pause(); backToSky(); });

  $('tour-start').addEventListener('click', () => {
    setPicking(false);
    clearFoundPin();
    openPanel(!narrow.matches || !$('panel').classList.contains('closed'));
    voice.unlock();
    welcomeDue = true;
    tour.start(ROUTES[$('tour-route').value].stops());
  });
  $('tour-pause').addEventListener('click', () => (tour.state.status === 'playing' ? tour.pause() : tour.resume()));
  $('tour-prev').addEventListener('click', () => { tour.jump(-1); voice.startFresh(); });
  $('tour-next').addEventListener('click', () => { tour.jump(1); voice.startFresh(); });
  $('tour-end').addEventListener('click', () => { tour.stop(); stopOrbit(); });
  $('tour-voice').addEventListener('click', () => setVoice(!voiceOn));
  $('tour-voice-choice').addEventListener('change', (event) => setVoice(event.target.checked));
  $('tour-pace').addEventListener('change', (event) => tour.set({ pace: event.target.value }));
  $('tour-street').addEventListener('change', (event) => tour.set({ street: event.target.checked }));
}

function userMoves(action) {
  stopOrbit();
  pauseTourForUser();
  action();
}

function pauseTourForUser() {
  if (tour.state.status !== 'playing') return;
  tour.pause();
  toast('Tour paused. Press play to carry on.');
}

function wireMap() {
  for (const type of ['dragstart', 'zoomstart', 'rotatestart', 'pitchstart']) {
    map.on(type, (event) => { if (event.originalEvent) { stopOrbit(); pauseTourForUser(); } });
  }
  map.on('click', (event) => { if (picking) pickStreetSpot(event.lngLat); });
  map.on('move', () => { updateReadout(); arrangeLabels(); });
  addEventListener('resize', applyPanelPadding);
  addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (picking) return setPicking(false);
      if (isStreetOpen()) { tour.pause(); return backToSky(); }
      if (tour.state.status !== 'idle') { tour.stop(); stopOrbit(); }
    }
    const typing = event.target.closest?.('button, select, input, a');
    if (event.code === 'Space' && !typing && tour.state.status !== 'idle') {
      event.preventDefault();
      tour.state.status === 'playing' ? tour.pause() : tour.resume();
    }
  });
}

renderFilters();
renderList();
renderRoutes();
renderZoomStops();
addPins();
wireControls();
wireMap();
setUpSearch({ onChoose: goToFound });
applyPanelPadding();
map.once('load', foldCreditOnSmallScreens);
updateReadout();
showWholeState();
