const root = document.getElementById('street');
const frame = document.getElementById('street-frame');
const title = document.getElementById('street-title');
const SWEEP_MS = 700;
let current = null;

// Google's keyless embed address, the one its own share links redirect to (undocumented, checked 2026-12-28).
function embedUrl({ at: [lon, lat], heading = 0 }) {
  return `https://www.google.com/maps/embed?origin=mfe&pb=!6m7!1m6!2m2!1d${lat}!2d${lon}!3f${heading}!4f5!5f0.8`;
}

export const isStreetOpen = () => current !== null;

// Loads the photos right away, so they are ready when the camera reaches the ground.
// Returns a ticket for revealStreet, which goes stale if the visit is called off on the way down.
export function prepareStreet(spot) {
  const iframe = document.createElement('iframe');
  iframe.title = 'Google Street View';
  iframe.allow = 'fullscreen; gyroscope; accelerometer';
  iframe.src = embedUrl(spot);
  frame.replaceChildren(iframe);
  root.classList.add('loading');
  root.hidden = false;
  current = iframe;
  return iframe;
}

export function revealStreet(name, ticket) {
  if (ticket !== current) return;
  title.textContent = name;
  root.classList.remove('loading');
  document.body.classList.add('at-street');
}

export function closeStreet() {
  if (!current) return false;
  current = null;
  root.classList.add('loading');
  document.body.classList.remove('at-street');
  setTimeout(() => {
    if (current) return;
    root.hidden = true;
    frame.replaceChildren();
  }, SWEEP_MS);
  return true;
}
