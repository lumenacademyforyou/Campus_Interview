import { Component, type ErrorInfo, type ReactNode } from 'react';
import { isChunkLoadError } from '../lib/chunkLoadError.ts';
import { Button, Card, Icon } from './kit.tsx';

/**
 * A page that throws while drawing, or whose file could not be downloaded, shows this in its place, and the header and
 * navigation around it keep working. With no boundary anywhere, React unmounted the whole app to a blank page, on the
 * test-day screen too. Keyed by the address where it wraps a page, so moving to another page starts afresh.
 */
export class PageError extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Page failed to render', error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    // Try again cannot fetch a file that failed to download; only a reload does.
    const download = isChunkLoadError(error);
    return (
      <div role="alert" className="mx-auto max-w-lg py-10">
        <Card>
          <div className="flex flex-col items-center gap-3 text-center">
            <Icon name={download ? 'cloud_off' : 'error'} className="text-[40px] text-status-red" />
            <h2 className="text-lg font-semibold">{download ? 'This page couldn’t be downloaded' : 'This page hit a problem'}</h2>
            <p className="text-sm text-muted">
              {download
                ? 'The connection dropped, or Campus was updated while this tab was open. Reloading fetches the latest version.'
                : 'Nothing you saved is affected. Reload the page, or open another one from the menu.'}
            </p>
            <div className="mt-2 flex flex-wrap justify-center gap-2">
              <Button icon="refresh" onClick={() => window.location.reload()}>Reload page</Button>
              {!download && <Button variant="secondary" onClick={() => this.setState({ error: null })}>Try again</Button>}
            </div>
          </div>
        </Card>
      </div>
    );
  }
}
