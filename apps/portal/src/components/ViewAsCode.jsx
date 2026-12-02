import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { exportPath, FORMATS } from '../lib/configcode.js';
import { Braces, Download, X } from './icons.jsx';
import { CodeBlock, ErrorText, Loading, Segmented, Tip } from './ui.jsx';

/**
 * "View as code": one resource (kind and id) as the YAML or JSON document
 * that /config-as-code and the API apply (docs/config-as-code.md).
 */
export default function ViewAsCode({ kind, id, label = 'View as code', className = 'btn' }) {
  const [open, setOpen] = useState(false);
  if (!id) return null;
  return (
    <>
      <button type="button" className={className} title="This resource as a YAML or JSON document" onClick={() => setOpen(true)}><Braces />{label}</button>
      {open && <CodeDialog kind={kind} id={id} onClose={() => setOpen(false)} />}
    </>
  );
}

function CodeDialog({ kind, id, onClose }) {
  const [format, setFormat] = useState('yaml');
  const [text, setText] = useState('');
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    api.configExport(exportPath({ format, kind, id }))
      .then((t) => live && setText(t))
      .catch((e) => live && setError(e))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [format, kind, id]);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="palette-backdrop" onClick={onClose} role="presentation">
      <div className="card cac-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={`${kind} as code`}>
        <div className="card-header">
          <div className="row" style={{ gap: 10 }}>
            <h2>{kind} as code</h2>
            <Tip label="About configuration as code">
              Keep this document in Git and apply it from Settings, Configuration as code, or from CI. Secrets show as {'${secret:...}'} placeholders, which keep the stored value when applied.
            </Tip>
          </div>
          <div className="row">
            <Segmented options={FORMATS} value={format} onChange={setFormat} />
            <a className="btn sm" href={exportPath({ format, kind, id, download: true })} download><Download />Download</a>
            <button type="button" className="btn ghost icon" onClick={onClose} aria-label="Close"><X /></button>
          </div>
        </div>
        <div className="card-body">
          <ErrorText error={error} />
          {loading && !text ? <Loading rows={6} /> : !error && <div className="cac-code"><CodeBlock>{text}</CodeBlock></div>}
        </div>
      </div>
    </div>
  );
}
