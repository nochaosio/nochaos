import { useEffect, useState } from 'react';

/**
 * A thin bar at the top of the page while the portal waits for the API:
 * shown only after 150 ms (fast answers do not flash it), it creeps towards
 * the end and finishes with a short sweep when everything has arrived.
 */
export default function NetProgress() {
  const [phase, setPhase] = useState('idle'); // idle | busy | done
  useEffect(() => {
    let show = 0;
    let hide = 0;
    const on = (e) => {
      const n = e.detail;
      if (n > 0) {
        clearTimeout(hide);
        if (!show) show = setTimeout(() => setPhase('busy'), 150);
      } else {
        clearTimeout(show);
        show = 0;
        setPhase((p) => (p === 'busy' ? 'done' : p));
        hide = setTimeout(() => setPhase('idle'), 450);
      }
    };
    window.addEventListener('oop-net', on);
    return () => { window.removeEventListener('oop-net', on); clearTimeout(show); clearTimeout(hide); };
  }, []);
  return <div className={`net-progress ${phase}`} role="progressbar" aria-hidden={phase === 'idle'} aria-label="Loading data" />;
}
