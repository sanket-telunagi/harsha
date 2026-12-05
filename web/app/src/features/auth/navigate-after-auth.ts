import type { StageResponse } from "./api";
import { invalidateAuthStatus } from "./status";

type Navigate = (opts: { to: string; search?: Record<string, string> }) => Promise<void> | void;

export async function navigateAfterFullSession(
  navigate: Navigate,
  stage: StageResponse,
): Promise<void> {
  invalidateAuthStatus();
  if (stage.team?.id) {
    await navigate({ to: "/workspace", search: { team: stage.team.id } });
    return;
  }
  switch (stage.next) {
    case "create-team":
      await navigate({ to: "/teams/new" });
      break;
    case "pending":
      await navigate({ to: "/teams/pending" });
      break;
    case "choose-team":
      await navigate({ to: "/teams" });
      break;
    default:
      await navigate({ to: "/workspace" });
  }
}
