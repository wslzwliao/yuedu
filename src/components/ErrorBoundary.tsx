import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || '页面渲染出现未知错误',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ErrorBoundary]', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleReset = () => {
    this.setState({ hasError: false, message: '' });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-6 space-y-4">
          <div className="space-y-1.5">
            <h1 className="font-serif-editorial text-xl font-semibold">页面遇到了一点问题</h1>
            <p className="text-sm text-[var(--text-secondary)]">
              本地书库与配置数据仍保存在浏览器中，可以尝试恢复当前视图或刷新页面。
            </p>
          </div>
          {this.state.message && (
            <pre className="text-xs font-mono-tabular text-[var(--danger)] bg-[var(--bg-subtle)] rounded-lg p-3 overflow-x-auto whitespace-pre-wrap break-words">
              {this.state.message}
            </pre>
          )}
          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              onClick={this.handleReset}
              className="flex-1 h-10 rounded-lg border border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)] text-sm font-medium transition-colors"
            >
              重试渲染
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="flex-1 h-10 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-sm font-medium transition-colors"
            >
              刷新页面
            </button>
          </div>
        </div>
      </div>
    );
  }
}
