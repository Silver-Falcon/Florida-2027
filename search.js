import { createDeviceStore, createFileStore } from './history-store.js';
import { PLACES } from './places.js';
import { STATE_BOUNDS } from './map.js';

// Photon is a free search over OpenStreetMap; it asks for no key, only modest use.
const SEARCH_URL = 'https://photon.komoot.io/api/';
const MIN_LETTERS = 3;
const TYPING_PAUSE_MS = 350;
const STAR = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2.500l2.300 4.800 5.200.7-3.800 3.600.9 5.200L10 14.300l-4.600 2.500.9-5.200L2.500 8l5.200-.7z"/></svg>';

const $ = (id) => document.getElementById(id);
const input = $('search-input');
const results = $('search-results');
let store = null;
let history = [];
let lookup = null;
let typingTimer = 0;

export async function setUpSearch({ onChoose }) {
  const choose = (place) => {
    clearResults();
    input.value = '';
    input.blur();
    onChoose(place);
    update((saved) => saved.record(place));
  };

  input.addEventListener('input', () => {
    clearTimeout(typingTimer);
    lookup?.abort();
    if (input.value.trim().length < MIN_LETTERS) return showResults([]);
    typingTimer = setTimeout(() => search(choose), TYPING_PAUSE_MS);
  });
  $('search-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    clearTimeout(typingTimer);
    const found = await search(choose);
    if (found?.length) choose(found[0]);
  });
  $('search-form').addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || (!input.value && !results.childElementCount)) return;
    event.stopPropagation();
    input.value = '';
    clearResults();
  });
  $('history-toggle').addEventListener('click', () => {
    const open = $('history-toggle').getAttribute('aria-expanded') !== 'true';
    $('history-toggle').setAttribute('aria-expanded', open);
    $('history-list').hidden = !open;
  });
  $('history-list').addEventListener('click', (event) => {
    const row = event.target.closest('li[data-id]');
    const entry = history.find(({ id }) => id === row?.dataset.id);
    if (!entry) return;
    if (event.target.closest('.star')) update((saved) => saved.setFavorite(entry.id, !entry.favorite));
    else if (event.target.closest('.choice')) choose(entry);
  });
  await update((saved) => saved.load());
}

// ---------- Looking places up ----------

async function search(choose) {
  const query = input.value.trim();
  if (!query) return [];
  lookup?.abort();
  lookup = new AbortController();
  const { signal } = lookup;
  const marked = markedPlaces(query);
  const named = marked.filter(({ name }) => matches(query, name));
  const nearby = marked.filter((place) => !named.includes(place));
  try {
    const found = exactNameFirst([...named, ...(await photonPlaces(query, signal)).slice(0, 6), ...nearby], query).slice(0, 8);
    showResults(found, choose, found.length ? '' : `Nothing in Florida matches “${query}”.`);
    return found;
  } catch (error) {
    if (error.name === 'AbortError') return null;
    showResults(marked, choose, 'The search service isn’t answering. Check your connection and try again.');
    return marked;
  }
}

function markedPlaces(query) {
  return PLACES.filter(({ name, town }) => matches(query, `${name} ${town}`))
    .map(({ id, name, town, at }) => ({ id: `place:${id}`, name, detail: town, kind: 'marked', at, extent: null }));
}

const matches = (query, text) => plain(query).split(/\s+/).every((word) => plain(text).includes(word));
const exactNameFirst = (places, query) => places.toSorted((a, b) => (plain(b.name) === plain(query)) - (plain(a.name) === plain(query)));
const plain = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/’/g, "'").toLowerCase();

async function photonPlaces(query, signal) {
  const [[west, south], [east, north]] = STATE_BOUNDS;
  const params = new URLSearchParams({ q: query, limit: 12, lang: 'en', bbox: [west, south, east, north] });
  const response = await fetch(`${SEARCH_URL}?${params}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) });
  if (!response.ok) throw new Error(`search answered ${response.status}`);
  const { features } = await response.json();
  return withoutRepeats(features.filter(({ properties }) => properties.state === 'Florida').map(fromPhoton));
}

function fromPhoton({ properties: p, geometry }) {
  const address = [p.housenumber, p.street].filter(Boolean).join(' ');
  const name = p.name || address || p.city || 'Unnamed place';
  const area = p.city && p.city !== name ? p.city : countyName(p.county);
  const detail = [...new Set([p.name ? address : '', area])].filter(Boolean).join(', ');
  const [west, north, east, south] = p.extent ?? [];
  return {
    id: `${p.osm_type}${p.osm_id}`, name: name.slice(0, 200), detail: detail.slice(0, 200), kind: p.type ?? '',
    at: geometry.coordinates, extent: p.extent ? [west, south, east, north] : null,
  };
}

function countyName(county) {
  if (!county) return '';
  return /county$/i.test(county) ? county : `${county} County`;
}

function withoutRepeats(places) {
  const seen = new Set();
  return places.filter(({ name, detail }) => !seen.has(`${name}|${detail}`) && seen.add(`${name}|${detail}`));
}

function showResults(places, choose, message) {
  results.replaceChildren(...places.map((place) => {
    const row = document.createElement('li');
    row.append(choiceButton(place));
    row.firstChild.addEventListener('click', () => choose(place));
    return row;
  }));
  if (!message) return;
  const note = document.createElement('li');
  note.className = 'empty';
  note.textContent = message;
  results.append(note);
}

function clearResults() {
  clearTimeout(typingTimer);
  lookup?.abort();
  showResults([]);
}

// ---------- History and favorites ----------

async function openStore() {
  const home = document.querySelector('meta[name=history-home]').content;
  if (home === 'file') return createFileStore();
  return createDeviceStore(localStorage, await (await fetch('first-favorite.json')).json());
}

async function update(action) {
  try {
    store ??= await openStore();
    history = await action(store);
    $('history-problem').hidden = true;
  } catch (error) {
    $('history-problem').textContent = `Saved searches aren’t working: ${error.message}.`;
    $('history-problem').hidden = false;
  }
  renderHistory();
}

function renderHistory() {
  const focused = document.activeElement?.closest('#history-list li')?.dataset.id;
  // Favorites keep the order they were starred in; recent searches come newest first.
  const favorites = history.filter(({ favorite }) => favorite).sort((a, b) => a.favoritedAt - b.favoritedAt);
  const recent = history.filter(({ favorite }) => !favorite);
  $('history-count').textContent = history.length;
  $('history-list').replaceChildren(...[...favorites, ...recent].map(historyRow));
  if (focused) [...$('history-list').children].find((row) => row.dataset.id === focused)?.querySelector('.star').focus();
}

function historyRow(entry) {
  const row = document.createElement('li');
  row.dataset.id = entry.id;
  const star = document.createElement('button');
  star.className = 'star';
  star.innerHTML = STAR;
  star.setAttribute('aria-pressed', entry.favorite);
  star.setAttribute('aria-label', `Favorite ${entry.name}`);
  star.title = entry.favorite ? 'Remove from favorites' : 'Save as a favorite';
  row.append(choiceButton(entry), star);
  return row;
}

// Names come from outside, so they go in as text, never as HTML.
function choiceButton({ name, detail }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'choice';
  const title = document.createElement('strong');
  title.textContent = name;
  const small = document.createElement('small');
  small.textContent = detail;
  button.append(title, small);
  return button;
}
