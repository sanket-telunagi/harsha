import { AlertCircle, Check, ChevronDown, ChevronRight, Copy, Home, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { ApiError } from "../api/client";

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
  isPage?: boolean;
  onReset?: () => void;
}

interface State {
  hasError: boolean;
  error: Error | null;
  showDetails: boolean;
  copied: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  public override state: State = {
    hasError: false,
    error: null,
    showDetails: false,
    copied: false,
  };

  public static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error };
  }

  public override componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("ErrorBoundary caught an unhandled error:", error, errorInfo);
  }

  public reset = () => {
    this.props.onReset?.();
    this.setState({ hasError: false, error: null, showDetails: false, copied: false });
  };

  public copyError = async () => {
    const err = this.state.error;
    const text = [err?.message, err?.stack].filter(Boolean).join("\n\n");
    if (!text) return;
    await navigator.clipboard.writeText(text);
    this.setState({ copied: true });
    toast.success("Error details copied to clipboard");
    window.setTimeout(() => this.setState({ copied: false }), 1500);
  };

  toggleDetails = () => {
    this.setState((prev) => ({ showDetails: !prev.showDetails }));
  };

  public override render() {
    if (this.state.hasError) {
      const error = this.state.error;
      const isApi = error instanceof ApiError;
      const containerClass = this.props.isPage
        ? "flex min-h-screen w-full flex-col items-center justify-center p-24 bg-canvas text-center"
        : "flex h-full min-h-[260px] w-full flex-col items-center justify-center p-24 text-center";

      return (
        <div className={containerClass}>
          <div className="flex h-52 w-52 items-center justify-center rounded-full bg-danger/10 text-danger mb-16 shadow-sm">
            <AlertCircle className="h-26 w-26" />
          </div>

          {isApi && (
            <div className="mb-8 inline-flex items-center rounded-md border border-line bg-field px-10 py-3 font-mono text-12 text-secondary">
              {error.status} · {error.code}
            </div>
          )}

          <h3 className="text-18 font-semibold text-primary">
            {this.props.fallbackTitle || "Something went wrong"}
          </h3>
          <p className="mt-8 max-w-520 text-13 text-secondary leading-relaxed">
            {error?.message || "An unexpected error occurred while rendering this component."}
          </p>

          <div className="mt-20 flex flex-wrap items-center justify-center gap-10">
            <button
              type="button"
              onClick={this.reset}
              className="inline-flex h-34 items-center gap-6 rounded-input bg-primary px-16 text-13 font-medium text-on-primary hover:opacity-90 transition active:scale-95 cursor-pointer"
            >
              <RefreshCw className="h-14 w-14" />
              Try again
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex h-34 items-center gap-6 rounded-input border border-line bg-field px-14 text-13 text-primary hover:bg-canvas transition active:scale-95 cursor-pointer"
            >
              <RefreshCw className="h-14 w-14" />
              Reload page
            </button>
            <a
              href="/"
              className="inline-flex h-34 items-center gap-6 rounded-input border border-line bg-field px-14 text-13 text-primary hover:bg-canvas transition active:scale-95 cursor-pointer"
            >
              <Home className="h-14 w-14" />
              Return to home
            </a>
          </div>

          {error?.stack && (
            <div className="mt-24 w-full max-w-600 text-left">
              <button
                type="button"
                onClick={this.toggleDetails}
                className="inline-flex items-center gap-4 text-12 text-secondary hover:text-primary transition cursor-pointer"
              >
                {this.state.showDetails ? (
                  <ChevronDown className="h-14 w-14" />
                ) : (
                  <ChevronRight className="h-14 w-14" />
                )}
                <span>Technical details</span>
              </button>
              {this.state.showDetails && (
                <div className="relative mt-8">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => void this.copyError()}
                    className="absolute right-8 top-8 h-24 gap-4 bg-canvas px-8 text-[11px]"
                    title="Copy error details"
                  >
                    {this.state.copied ? (
                      <>
                        <Check className="size-12 text-emerald-500" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="size-12" />
                        <span>Copy error</span>
                      </>
                    )}
                  </Button>
                  <pre className="overflow-x-auto rounded-lg border border-line bg-field p-12 pt-36 font-mono text-11 text-secondary leading-normal whitespace-pre-wrap">
                    {error.stack}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
      );
    }

    return this.props.children;
  }
}
