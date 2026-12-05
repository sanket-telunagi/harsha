import { CheckGlyph } from "./check-glyph";

export interface SetupStepsProps {
  steps: readonly string[];
  current: number;
}

export function SetupSteps({ steps, current }: SetupStepsProps) {
  return (
    <nav aria-label="Setup progress" className="w-full max-w-880">
      <ol className="flex">
        {steps.map((label, index) => {
          const state = index < current ? "complete" : index === current ? "current" : "upcoming";
          return (
            <li
              key={label}
              aria-current={state === "current" ? "step" : undefined}
              className={[
                "flex h-34 w-220 min-w-0 shrink items-center gap-8 pr-40 text-label-small transition-colors",
                state === "current"
                  ? "text-primary font-semibold"
                  : state === "complete"
                    ? "text-primary font-medium"
                    : "text-secondary opacity-70",
              ].join(" ")}
            >
              <span
                className={`flex size-20 items-center justify-center rounded-full text-xs font-semibold tabular-nums ${
                  state === "current"
                    ? "pastel-pill-cyan shadow-2xs"
                    : state === "complete"
                      ? "pastel-pill-sage shadow-2xs"
                      : "bg-subtle text-secondary border border-line"
                }`}
              >
                {index + 1}
              </span>
              <span className={state === "current" ? "truncate" : "truncate max-md:sr-only"}>
                {label}
              </span>
              {state === "complete" && (
                <span className="ml-auto shrink-0">
                  <CheckGlyph />
                  <span className="sr-only">(complete)</span>
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
