import React from "react";

export interface WidgetErrorFallbackProps {
  widgetId: string;
  error?: string;
  className?: string;
}

/**
 * Standard fallback component displayed when a widget fails to resolve,
 * is uninstalled, or encounters an unhandled runtime error.
 */
export function WidgetErrorFallback({ widgetId, error, className = "" }: WidgetErrorFallbackProps) {
  return (
    <div
      data-testid="widget-error-fallback"
      className={`widget-error-fallback border border-red-500 bg-red-50 p-4 rounded ${className}`.trim()}
    >
      <span className="text-red-700 font-semibold">Widget Unavailable: {widgetId}</span>
      {error && <p className="text-red-600 text-xs mt-1">{error}</p>}
    </div>
  );
}

export interface WidgetErrorBoundaryProps {
  widgetId: string;
  fallback?: React.ReactNode;
  children: React.ReactNode;
}

interface WidgetErrorBoundaryState {
  hasError: boolean;
  error?: Error;
}

/**
 * Error boundary wrapping each mounted widget component to isolate
 * render errors and prevent them from halting sibling or parent nodes.
 */
export class WidgetErrorBoundary extends React.Component<
  WidgetErrorBoundaryProps,
  WidgetErrorBoundaryState
> {
  constructor(props: WidgetErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(error: Error): WidgetErrorBoundaryState {
    return { hasError: true, error };
  }

  override componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    console.error(`Widget "${this.props.widgetId}" crashed during render:`, error, errorInfo);
  }

  override render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }
      return (
        <WidgetErrorFallback
          widgetId={this.props.widgetId}
          error={this.state.error?.message || "Render error in widget"}
        />
      );
    }
    return this.props.children;
  }
}
