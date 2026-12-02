import { Fragment } from 'react';
import { markdownBlocks, markdownInline } from '../lib/gaps.js';

function Inline({ text }) {
  return markdownInline(text).map((p, i) => {
    if (p.t === 'b') return <strong key={i}>{p.v}</strong>;
    if (p.t === 'i') return <em key={i}>{p.v}</em>;
    if (p.t === 'code') return <code key={i}>{p.v}</code>;
    if (p.t === 'a') return <a key={i} href={p.href} target="_blank" rel="noreferrer noopener">{p.v}</a>;
    return <Fragment key={i}>{p.v}</Fragment>;
  });
}

/** Markdown of a text cell, as React elements (never HTML). */
export default function Markdown({ text }) {
  return (
    <div className="nb-md">
      {markdownBlocks(text).map((b, i) => {
        switch (b.type) {
          case 'h': { const H = `h${b.level}`; return <H key={i}><Inline text={b.text} /></H>; }
          case 'ul': return <ul key={i}>{b.items.map((x, j) => <li key={j}><Inline text={x} /></li>)}</ul>;
          case 'ol': return <ol key={i}>{b.items.map((x, j) => <li key={j}><Inline text={x} /></li>)}</ol>;
          case 'quote': return <blockquote key={i}><Inline text={b.text} /></blockquote>;
          case 'code': return <pre key={i}>{b.text}</pre>;
          default: return <p key={i}><Inline text={b.text} /></p>;
        }
      })}
    </div>
  );
}

