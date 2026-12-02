import { RotateCw, TriangleAlert } from './icons.jsx';
import { Component } from 'react';

/**
 * Keeps the shell usable when a page fails to render or its code chunk does
 * not load (typically after a deploy replaced the hashed files). The Shell
 * keys it by path, so navigating elsewhere clears the error.
 */
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('page crashed', error, info?.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const chunk = /dynamically imported module|Failed to fetch|Importing a module script failed/i.test(String(error?.message));
    return (
      <main id="main" className="content">
        <div className="empty" role="alert">
          <TriangleAlert />
          <h3>{chunk ? 'A new version of the portal is available' : 'This page failed to load'}</h3>
          <div className="muted" style={{ maxWidth: 440 }}>
            {chunk ? 'Reload to get the latest version. Your filters are kept in the address bar.' : 'The rest of the platform still works. Reload the page or pick another screen; if it keeps happening, the details are in the browser console.'}
          </div>
          <button type="button" className="btn primary" onClick={() => window.location.reload()}><RotateCw />Reload</button>
        </div>
      </main>
    );
  }
}
