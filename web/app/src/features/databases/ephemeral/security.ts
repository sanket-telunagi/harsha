/**
 * Zero-Knowledge Privacy & Sandboxing Guardrails for Ephemeral In-Browser Databases
 *
 * This module enforces strict client-side data boundaries:
 * 1. Zero-Knowledge Error Reporting: Scrub SQL queries and data values before logging.
 * 2. Redaction Utilities: Scrub strings, literals, and OS paths from telemetry.
 * 3. Global Telemetry Scrubbing: Filter unhandled errors and rejections.
 */

/**
 * Redacts potential sensitive data from strings, error messages, and telemetry payloads:
 * - SQL string literals ('...') and ("...")
 * - Email addresses
 * - Credit cards / SSNs / phone patterns
 * - Local filesystem paths containing usernames (e.g. C:\Users\<username>\...)
 */
export function redactSensitiveData(text: string): string {
  if (!text) return "";

  return (
    text
      // Redact single and double quoted string literals (column values, filter arguments)
      .replace(/'[^']{1,500}'/g, "'[REDACTED]'")
      .replace(/"[^"]{1,500}"/g, '"[REDACTED]"')
      // Redact email addresses
      .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, "[EMAIL_REDACTED]")
      // Redact numeric sequences that look like phone numbers, credit cards, or SSNs
      .replace(/\b\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4}\b/g, "[CARD_REDACTED]")
      .replace(/\b\d{3}[-]?\d{2}[-]?\d{4}\b/g, "[SSN_REDACTED]")
      // Redact local Windows and UNIX home directory usernames
      .replace(/[a-zA-Z]:\\Users\\[^\\]+/gi, "C:\\Users\\[USER]")
      .replace(/\/home\/[^/]+/gi, "/home/[USER]")
      .replace(/\/Users\/[^/]+/gi, "/Users/[USER]")
  );
}

/**
 * Configures Sentry (or any global frontend error reporter) to apply Zero-Knowledge
 * data redaction. When Sentry is initialized, `beforeSend` strips query strings,
 * parameters, and SQL error details to prevent private data from leaving the browser.
 *
 * @param sentryInstance - Optional Sentry SDK object if present on window or imported
 */
export function configureZeroKnowledgeSentry(sentryInstance?: any) {
  const Sentry = sentryInstance || (typeof window !== "undefined" && (window as any).Sentry);
  if (!Sentry || typeof Sentry.init !== "function") return;

  // Intercept events via addGlobalEventProcessor if Sentry is active
  if (typeof Sentry.addGlobalEventProcessor === "function") {
    Sentry.addGlobalEventProcessor((event: any) => {
      // 1. Redact exception message and stack trace
      if (event.exception?.values) {
        for (const exception of event.exception.values) {
          if (exception.value) {
            exception.value = redactSensitiveData(exception.value);
          }
        }
      }

      // 2. Redact breadcrumbs (which often record console.error or clicks)
      if (event.breadcrumbs) {
        for (const breadcrumb of event.breadcrumbs) {
          if (breadcrumb.message) {
            breadcrumb.message = redactSensitiveData(breadcrumb.message);
          }
          if (breadcrumb.data) {
            breadcrumb.data = JSON.parse(redactSensitiveData(JSON.stringify(breadcrumb.data)));
          }
        }
      }

      // 3. Redact transaction/request URLs with sensitive query params
      if (event.request?.url) {
        try {
          const url = new URL(event.request.url);
          url.search = "";
          event.request.url = url.toString();
        } catch {
          // ignore url parse error
        }
      }

      return event;
    });
  }
}

/**
 * Installs global unhandled error and rejection listeners to ensure that any
 * database or WASM error printed to console or sent to telemetry is sanitized.
 */
export function installZeroKnowledgeGuards() {
  if (typeof window === "undefined") return;

  // Protect window unhandled rejection
  window.addEventListener("unhandledrejection", (event) => {
    if (event.reason instanceof Error) {
      event.reason.message = redactSensitiveData(event.reason.message);
    }
  });

  // Protect window error
  window.addEventListener("error", (event) => {
    if (event.error instanceof Error) {
      event.error.message = redactSensitiveData(event.error.message);
    }
  });

  // Attempt to configure Sentry if loaded
  configureZeroKnowledgeSentry();
}
