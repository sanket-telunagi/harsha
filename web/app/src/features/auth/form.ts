import { ApiError } from "@/api/client";

export function recordToValidationErrors(
  fields: Record<string, string>,
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [key, message] of Object.entries(fields)) {
    out[key] = message;
  }
  return out;
}

export function formDataRecord(form: HTMLFormElement): Record<string, string> {
  const data = new FormData(form);
  const out: Record<string, string> = {};
  for (const [key, value] of data.entries()) {
    if (typeof value === "string") out[key] = value;
  }
  return out;
}

export function apiErrorState(error: unknown): {
  formMessage: string | null;
  validationErrors: Record<string, string | string[]>;
} {
  if (error instanceof ApiError) {
    if (Object.keys(error.fields).length > 0) {
      return { formMessage: null, validationErrors: recordToValidationErrors(error.fields) };
    }
    return { formMessage: error.message, validationErrors: {} };
  }
  if (error instanceof Error) {
    return { formMessage: error.message, validationErrors: {} };
  }
  return { formMessage: "Something went wrong.", validationErrors: {} };
}
