import { Component, type ErrorInfo, type ReactNode } from 'react';
import { ShieldAlert } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  crashed: boolean;
}

// If a page fails to render, show one plain message instead of a blank page or code.
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { crashed: false };

  static getDerivedStateFromError(): State {
    return { crashed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Page error:', error.message, info.componentStack);
  }

  render() {
    if (!this.state.crashed) return this.props.children;
    return (
      <div className="container page-narrow not-found" role="alert">
        <ShieldAlert size={40} />
        <span className="section-kicker">Stage pause</span>
        <h1 className="display">SOMETHING WENT WRONG ON THIS PAGE</h1>
        <p>The page hit a problem. Nothing was lost. Reload the page to get back to the stage.</p>
        <button type="button" className="btn btn-gold" onClick={() => window.location.reload()}>
          Reload page
        </button>
      </div>
    );
  }
}
