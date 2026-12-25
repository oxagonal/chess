/**
 * A page (or the whole app) that throws while drawing shows what went wrong instead of a blank screen,
 * with a way out: reload, go Home, or copy the details to send. The tab bar stays usable when only a
 * page broke (that page's boundary is reset by going to another page).
 */
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { isStaleChunkError, reloadForNewVersion } from '../lib/staleChunk';
import { Button } from './ui';

interface Props {
  children: ReactNode;
  /** The whole app (no tab bar to fall back on) or one page. */
  whole?: boolean;
}

interface State {
  error?: Error;
  stack?: string;
  /** Reloading into a new version (a file of the old one is gone since a deploy). */
  updating?: boolean;
}

export function errorText(error: unknown, stack?: string): string {
  const e = error instanceof Error ? error : new Error(String(error));
  const commit = typeof __BUILD_COMMIT__ === 'string' ? __BUILD_COMMIT__ : '';
  return [`${e.name}: ${e.message}`, commit && `Version ${commit}`, `Page ${window.location.hash || '#/'}`, e.stack, stack].filter(Boolean).join('\n');
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = {};

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (isStaleChunkError(error) && reloadForNewVersion()) {
      this.setState({ updating: true });
      return;
    }
    this.setState({ stack: info.componentStack ?? undefined });
    console.error('Tabiya error', error, info.componentStack);
  }

  render() {
    const { error, stack, updating } = this.state;
    if (!error) return this.props.children;
    if (updating) return <div className="muted" style={{ padding: 16 }}>Tabiya was updated: loading the new version…</div>;
    const details = errorText(error, stack);
    return (
      <div className="panel col crash" style={{ gap: 10, margin: this.props.whole ? 16 : 0 }}>
        <h2 style={{ margin: 0 }}>{this.props.whole ? 'Tabiya hit an error' : 'This page hit an error'}</h2>
        <p className="muted" style={{ margin: 0 }}>
          Your data is safe on this device.{' '}
          {isStaleChunkError(error)
            ? 'Tabiya was updated while this tab was open: reload to get the new version.'
            : this.props.whole
              ? 'Try reloading.'
              : 'The other tabs still work; try reloading or going Home.'}
        </p>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <Button kind="primary" onClick={() => window.location.reload()}>
            Reload
          </Button>
          <button
            onClick={() => {
              window.location.hash = '#/';
              this.setState({ error: undefined, stack: undefined });
            }}
          >
            Go Home
          </button>
          <button onClick={() => void navigator.clipboard?.writeText(details).catch(() => undefined)}>Copy the details</button>
        </div>
        <pre className="small" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 320, overflow: 'auto', margin: 0, opacity: 0.85 }}>
          {details}
        </pre>
      </div>
    );
  }
}
