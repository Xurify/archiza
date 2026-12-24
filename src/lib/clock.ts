let skewMs = 0;

export const syncClock = (serverMs: number) => {
  skewMs = serverMs - Date.now();
};

export const serverNow = () => Date.now() + skewMs;

export function everySecond(tick: (ms: number) => void) {
  let timer: ReturnType<typeof setTimeout>;
  const schedule = () => {
    timer = setTimeout(() => {
      tick(serverNow());
      schedule();
    }, 1000 - (serverNow() % 1000));
  };
  schedule();
  return () => clearTimeout(timer);
}
