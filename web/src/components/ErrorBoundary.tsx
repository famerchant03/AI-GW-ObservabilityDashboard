import { Component, type ReactNode } from "react";

export class ErrorBoundary extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) { return { err }; }
  render() {
    if (this.state.err) return <div className="banner bad">⚠ This page failed to render: {this.state.err.message}<pre className="code">{this.state.err.stack?.slice(0, 600)}</pre></div>;
    return this.props.children;
  }
}
