import { useRouter } from "@tanstack/react-router";
import { AuthLayout, PageIntro, PrimaryAction } from "ui";
import { invalidateAuthStatus } from "../status";

export function ConnectionErrorScreen() {
  const router = useRouter();

  return (
    <AuthLayout footer="Connection">
      <PageIntro
        eyebrow="Offline"
        title="Cannot reach tester"
        description="The server did not respond. Check that the API is running, then try again."
      />
      <PrimaryAction
        type="button"
        onPress={() => {
          invalidateAuthStatus();
          void router.navigate({ to: "/" });
        }}
      >
        Retry
      </PrimaryAction>
    </AuthLayout>
  );
}
