// Plays the tour guide's recorded lines through one audio element, unlocked by the click that starts the tour (iPhones insist on that).
const SILENCE = 'data:audio/wav;base64,UklGRrQBAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YZABAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA';

export function createVoice({ onProblem, onInterrupted }) {
  const player = new Audio();
  const clips = new Map();
  let index = {};
  let halfSaid = null;
  let stopListening = () => {};

  fetch('narration/narration.json').then((response) => response.json()).then((lines) => { index = lines; }).catch(() => {});

  // Whole-file downloads, because Safari won't stream audio from a server without range support.
  function clip(name) {
    if (!clips.has(name)) {
      const download = fetch(`narration/${name}.mp3`).then(async (response) => {
        if (!response.ok) throw new Error(`clip answered ${response.status}`);
        return URL.createObjectURL(await response.blob());
      });
      download.catch(() => clips.delete(name));
      clips.set(name, download);
    }
    return clips.get(name);
  }

  // Resolves when the line has been said, or can't be: the tour goes on without a voice rather than stopping.
  async function say(name, signal) {
    signal?.throwIfAborted();
    try {
      const url = await clip(name);
      signal?.throwIfAborted();
      if (halfSaid !== name) player.src = url;
      halfSaid = null;
      await playToEnd(name, signal);
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      onProblem(error.name === 'NotAllowedError' ? 'Your browser blocked the guide’s voice. Pause and press play to try again.' : 'The guide’s voice couldn’t load, so the tour goes on without it.');
    }
  }

  function playToEnd(name, signal) {
    stopListening();
    return new Promise((resolve, reject) => {
      const listeners = new AbortController();
      const on = (target, type, action) => target?.addEventListener(type, action, { signal: listeners.signal });
      const finish = (settle, value) => { listeners.abort(); settle(value); };
      stopListening = () => finish(resolve);
      on(player, 'ended', () => finish(resolve));
      on(player, 'error', () => finish(reject, new Error('clip would not play')));
      on(player, 'pause', () => { if (!player.ended) onInterrupted(); });
      on(signal, 'abort', () => {
        halfSaid = name;
        finish(reject, signal.reason);
        player.pause();
      });
      player.play().catch((error) => { if (error.name !== 'AbortError') finish(reject, error); });
    });
  }

  return {
    say,
    prepare: (name) => { clip(name).catch(() => {}); },
    milliseconds: (name) => (index[name]?.seconds ?? 0) * 1000,
    startFresh: () => { halfSaid = null; },
    unlock: () => {
      stopListening();
      halfSaid = null;
      player.src = SILENCE;
      player.play().catch(() => {});
    },
    setMuted: (muted) => { player.muted = muted; },
  };
}
