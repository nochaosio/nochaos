// Owns the rrweb Replayer and the NDJSON event stream of one session.
//
// The bare Replayer rather than rrweb-player: the stock player ships its own
// control bar over the canvas; the portal paints its own controls, timeline
// and inspector outside it. Events are buffered only until a viable prefix
// exists (meta + full snapshot, the first chunk), then the player is built
// and every later event is pushed with addEvent: playback starts long
// before the download ends.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Replayer } from 'rrweb';
import 'rrweb/dist/style.css';
import { NdjsonSplitter, appendAll, findViewport, hasFullSnapshot, isEvent, rebuildableSnapshot, withoutScripts } from './rum.js';

export const SPEEDS = [0.5, 1, 2, 4, 8];
const MIN_EVENTS = 2;
// The clock feeds the chrome only (rrweb drives the replay DOM itself);
// 100 ms is invisible on a scrubber and keeps the inspector from re-rendering 60 times a second.
const CLOCK_MS = 100;

const initial = (durationMs) => ({ phase: 'buffering', playing: false, time: 0, duration: durationMs || 0, speed: 1, skipInactive: false, eventCount: 0, complete: false, error: null });

/**
 * @param session the session document (null while loading)
 * @param eventsUrl the NDJSON endpoint of its events
 * @param mountRef the element the replay canvas is built in
 */
export function useReplayer(session, eventsUrl, mountRef) {
  const replayer = useRef(null);
  const events = useRef([]);
  const pending = useRef([]);
  const startTs = useRef(0);
  const raf = useRef(0);
  const [, bump] = useState(0);
  const [state, setState] = useState(() => initial(0));
  const patch = useCallback((p) => setState((s) => ({ ...s, ...p })), []);
  const sessionId = session?.session_id;

  useEffect(() => {
    if (!sessionId || !eventsUrl) return undefined;
    const controller = new AbortController();
    let disposed = false;
    events.current = [];
    pending.current = [];
    replayer.current?.destroy();
    replayer.current = null;
    if (mountRef.current) mountRef.current.innerHTML = '';
    setState(initial(session.duration_ms));

    const build = () => {
      if (replayer.current || !mountRef.current) return;
      const buffered = pending.current;
      if (buffered.length < MIN_EVENTS || !hasFullSnapshot(buffered)) return;
      if (!rebuildableSnapshot(buffered)) {
        pending.current = [];
        patch({ phase: 'error', complete: true, error: 'This recording has no page to rebuild and cannot be replayed.' });
        return;
      }
      // rrweb takes the earliest event as zero: the baseline must be the minimum too.
      startTs.current = buffered.reduce((min, e) => (e.timestamp < min ? e.timestamp : min), buffered[0].timestamp);
      let r;
      try {
        r = new Replayer(buffered, {
          root: mountRef.current, speed: 1, skipInactive: false, showWarning: false, liveMode: false, UNSAFE_replayCanvas: false,
          mouseTail: { strokeStyle: 'rgba(91, 141, 239, 0.6)', lineWidth: 3, duration: 400 },
          // Seeking across a page navigation (a second full snapshot) crashes
          // rrweb's virtual-DOM fast path; without it the seek is correct.
          useVirtualDom: false,
        });
      } catch (err) {
        // A snapshot rrweb cannot rebuild (a truncated or hand-made recording)
        // must end in the "cannot be replayed" state, not an uncaught error.
        pending.current = [];
        patch({ phase: 'error', complete: true, error: `This recording cannot be rebuilt: ${err.message || err}` });
        return;
      }
      r.on('finish', () => !disposed && setState((s) => ({ ...s, playing: false, time: s.duration })));
      r.on('resize', () => bump((n) => n + 1));
      replayer.current = r;
      pending.current = [];
      patch({ phase: 'ready' });
      bump((n) => n + 1);
    };

    const onBatch = (batch) => {
      const valid = batch.filter(isEvent).map(withoutScripts);
      if (disposed || valid.length === 0) return;
      // In place: the arrays only grow, and the state carries just the count
      // (a concat per batch copied the whole session each time).
      appendAll(events.current, valid);
      if (replayer.current) for (const e of valid) replayer.current.addEvent(e);
      else {
        appendAll(pending.current, valid);
        build();
      }
      const t0 = startTs.current || events.current[0].timestamp;
      const end = Math.max(0, events.current[events.current.length - 1].timestamp - t0);
      const eventCount = events.current.length;
      setState((s) => ({ ...s, eventCount, duration: Math.max(s.duration, end) }));
    };

    (async () => {
      try {
        const res = await fetch(eventsUrl, { credentials: 'same-origin', headers: { Accept: 'application/x-ndjson' }, signal: controller.signal });
        if (!res.ok) {
          let msg = `HTTP ${res.status}`;
          try { msg = (await res.json()).error || msg; } catch { /* keep */ }
          throw new Error(msg);
        }
        const splitter = new NdjsonSplitter();
        if (res.body) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let batch = [];
          let last = Date.now();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            appendAll(batch, splitter.push(decoder.decode(value, { stream: true })));
            if (batch.length >= 200 || Date.now() - last > 120) {
              onBatch(batch);
              batch = [];
              last = Date.now();
              await Promise.resolve(); // let the Replayer paint
            }
          }
          onBatch(appendAll(appendAll(batch, splitter.push(decoder.decode())), splitter.end()));
        } else {
          onBatch(splitter.push(await res.text()).concat(splitter.end()));
        }
        if (disposed) return;
        build();
        if (!replayer.current) {
          patch({ phase: 'error', complete: true, error: hasFullSnapshot(events.current) ? 'This session has too few events to replay.' : 'This session has no full snapshot and cannot be replayed.' });
          return;
        }
        patch({ complete: true });
      } catch (err) {
        if (disposed || controller.signal.aborted) return;
        patch({ phase: 'error', error: err.message || 'Could not load the replay.' });
      }
    })();

    return () => {
      disposed = true;
      controller.abort();
      cancelAnimationFrame(raf.current);
      replayer.current?.destroy();
      replayer.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, eventsUrl]);

  // Playhead clock while playing; clamped because rrweb's timer keeps counting in a background tab.
  useEffect(() => {
    if (state.phase !== 'ready' || !state.playing) return undefined;
    const tick = () => {
      const r = replayer.current;
      if (r) {
        setState((s) => {
          const t = Math.min(r.getCurrentTime(), s.duration || Infinity);
          return Math.abs(t - s.time) < CLOCK_MS ? s : { ...s, time: t };
        });
      }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [state.phase, state.playing]);

  // Fit the recorded viewport into the host, keeping the aspect ratio.
  useEffect(() => {
    const host = mountRef.current;
    if (!host || state.phase !== 'ready') return undefined;
    const viewport = findViewport(events.current) || (session?.client?.screen?.width ? session.client.screen : null);
    const fit = () => {
      const wrapper = host.querySelector('.replayer-wrapper');
      if (!wrapper) return;
      const vw = viewport?.width || wrapper.offsetWidth;
      const vh = viewport?.height || wrapper.offsetHeight;
      if (!vw || !vh) return;
      const scale = Math.min(host.clientWidth / vw, host.clientHeight / vh, 1);
      Object.assign(wrapper.style, { transform: `scale(${scale})`, transformOrigin: 'top left', position: 'absolute', left: `${Math.max(0, (host.clientWidth - vw * scale) / 2)}px`, top: `${Math.max(0, (host.clientHeight - vh * scale) / 2)}px` });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(host);
    return () => ro.disconnect();
  }, [state.phase, session, mountRef]);

  const play = useCallback(() => { const r = replayer.current; if (!r) return; r.play(state.time); patch({ playing: true }); }, [state.time, patch]);
  const pause = useCallback(() => { const r = replayer.current; if (!r) return; r.pause(); patch({ playing: false, time: r.getCurrentTime() }); }, [patch]);
  const toggle = useCallback(() => (state.playing ? pause() : play()), [state.playing, play, pause]);
  const seek = useCallback((offset) => {
    const r = replayer.current;
    if (!r) return;
    const t = Math.max(0, Math.min(state.duration, offset));
    // play(offset) is the only way to reposition rrweb; pause(offset) seeks then pauses.
    if (state.playing) r.play(t); else r.pause(t);
    patch({ time: t });
  }, [state.duration, state.playing, patch]);
  const seekBy = useCallback((delta) => seek((replayer.current ? replayer.current.getCurrentTime() : state.time) + delta), [seek, state.time]);
  const setSpeed = useCallback((speed) => { replayer.current?.setConfig({ speed }); patch({ speed }); }, [patch]);
  const setSkipInactive = useCallback((skipInactive) => { replayer.current?.setConfig({ skipInactive }); patch({ skipInactive }); }, [patch]);

  // events: the received events, one array mutated in place for the
  // session; re-render on state.eventCount, which changes with it.
  return { state, events: events.current, startTs: startTs.current, controls: { play, pause, toggle, seek, seekBy, setSpeed, setSkipInactive } };
}
