import { AppLayout } from "@/shell/app-layout";
import { EmailBuilderWorkspace } from "./components/email-builder-workspace";

export function EmailBuilderScreen() {
  return (
    <AppLayout wide flush>
      <div className="flex min-h-0 w-full flex-1 flex-col overflow-hidden">
        <EmailBuilderWorkspace />
      </div>
    </AppLayout>
  );
}
