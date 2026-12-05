export function executeThemeToggle(
  targetDark?: boolean,
  callback?: (isDark: boolean) => void,
): boolean {
  const currentDark = document.documentElement.classList.contains("dark");
  const nextDark = targetDark !== undefined ? targetDark : !currentDark;

  const applyChanges = () => {
    if (nextDark) {
      document.documentElement.classList.add("dark");
      localStorage.setItem("tester_theme", "dark");
    } else {
      document.documentElement.classList.remove("dark");
      localStorage.setItem("tester_theme", "light");
    }
    callback?.(nextDark);
  };

  // Add theme-transition class to animate custom properties and surfaces
  document.documentElement.classList.add("theme-transition");

  // Use native View Transitions API if supported for fluid cross-fading
  if ("startViewTransition" in document) {
    type ViewTransition = { finished: Promise<void> };
    const vt = (
      document as unknown as { startViewTransition: (fn: () => void) => ViewTransition }
    ).startViewTransition(applyChanges);
    vt.finished.finally(() => {
      document.documentElement.classList.remove("theme-transition");
    });
  } else {
    applyChanges();
    setTimeout(() => {
      document.documentElement.classList.remove("theme-transition");
    }, 280);
  }

  return nextDark;
}
