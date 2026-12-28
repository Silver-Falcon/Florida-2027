export const PACES = {
  slow: { fly: 10000, look: 14000, street: 14000 },
  normal: { fly: 7000, look: 9000, street: 10000 },
  fast: { fly: 4000, look: 5000, street: 7000 },
};

// `visit` is { fly, look, lookTime, street, leaveStreet }: the camera moves the tour plays; fly, look and street take an AbortSignal.
export function createTour({ visit, onChange }) {
  const state = { status: 'idle', stops: [], index: 0, phase: null, pace: 'normal', street: false };
  let run = null;

  const update = (changes) => {
    Object.assign(state, changes);
    onChange(state);
  };

  async function playFrom(index) {
    run?.abort();
    run = new AbortController();
    const { signal } = run;
    try {
      for (let i = index; i < state.stops.length; i++) {
        await playStop(i, signal);
      }
      stop({ finished: true });
    } catch (error) {
      if (error.name !== 'AbortError') throw error;
    }
  }

  async function playStop(index, signal) {
    const place = state.stops[index];
    const pace = PACES[state.pace];
    visit.leaveStreet();
    update({ status: 'playing', index, phase: 'fly', phaseMs: pace.fly });
    await visit.fly(place, pace.fly, signal);
    const lookMs = visit.lookTime(place, pace.look);
    update({ phase: 'look', phaseMs: lookMs });
    await visit.look(place, lookMs, signal);
    if (!state.street) return;
    update({ phase: 'street', phaseMs: pace.street });
    await visit.street(place, pace.street, signal);
    visit.leaveStreet();
  }

  function stop({ finished = false } = {}) {
    run?.abort();
    visit.leaveStreet();
    update({ status: 'idle', phase: null, finished });
  }

  return {
    state,
    start: (stops) => { state.stops = stops; playFrom(0); },
    pause: () => {
      if (state.status !== 'playing') return;
      run.abort();
      update({ status: 'paused', phase: null });
    },
    resume: () => { if (state.status === 'paused') playFrom(state.index); },
    jump: (step) => {
      const target = state.index + step;
      if (state.status !== 'idle' && target >= 0 && target < state.stops.length) playFrom(target);
    },
    stop,
    set: (options) => Object.assign(state, options),
  };
}

export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
  });
}
