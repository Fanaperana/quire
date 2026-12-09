import { CircleAlert } from 'lucide-react';
import { Component, type ReactNode } from 'react';
import { Button } from './ui';

/** One broken screen must not blank the whole window: show the error and a way back. */
export class ErrorBoundary extends Component<{ children: ReactNode; onHome(): void; resetKey: string; homeLabel?: string }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <CircleAlert className="size-8 text-red" strokeWidth={1.5} />
        <div className="text-[14px] font-medium">This screen hit an error</div>
        <pre className="max-w-xl whitespace-pre-wrap rounded-md bg-muted p-3 text-left font-mono text-[11.5px] text-muted-foreground">{this.state.error.message}</pre>
        <Button onClick={this.props.onHome}>{this.props.homeLabel ?? 'Go home'}</Button>
      </div>
    );
  }
}
