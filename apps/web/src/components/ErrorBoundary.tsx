import { Component, type ReactNode } from 'react';
import { captureError } from '../lib/observability';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

/**
 * Last line of defence: an unexpected render error should never leave a blank
 * page in the middle of a duel.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message:
        error instanceof Error && error.message
          ? error.message
          : 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: unknown, info: unknown): void {
    captureError(error, { area: 'render', componentStack: String(info) });
  }

  render(): ReactNode {
    if (!this.state.hasError) return this.props.children;

    return (
      <main className="grid min-h-screen place-items-center px-5 py-10">
        <div className="sheet w-full max-w-md p-6 text-center">
          <p className="mono text-[10px] tracking-[0.12em] text-ink-soft">unexpected error</p>
          <h1 className="display mt-2 text-[1.7rem]">The arena hit a snag.</h1>
          <p className="mono mt-3 text-[11px] leading-relaxed break-words text-ink-soft">
            {this.state.message}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="btn btn-solid mt-5"
          >
            Reload Arena
          </button>
        </div>
      </main>
    );
  }
}
