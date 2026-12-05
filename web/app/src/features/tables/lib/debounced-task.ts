export interface DebouncedTask {
  schedule: () => void;
  flush: () => void;
  cancel: () => void;
}

export function createDebouncedTask(task: () => void, delayMs: number): DebouncedTask {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  return {
    schedule: () => {
      cancel();
      timer = setTimeout(() => {
        timer = null;
        task();
      }, delayMs);
    },
    flush: () => {
      if (timer === null) return;
      cancel();
      task();
    },
    cancel,
  };
}
