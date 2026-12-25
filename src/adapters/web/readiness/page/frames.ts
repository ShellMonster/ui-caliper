export function waitAnimationFramesInBrowser(args: {
  readonly frames: number;
  readonly settleTransitionsMs?: number;
}): Promise<void> {
  const waitFrames = (count: number): Promise<void> =>
    new Promise((resolveFrame) => {
      let remaining = Math.max(1, count);
      const step = () => {
        remaining--;
        if (remaining <= 0) resolveFrame();
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });

  const capMs =
    typeof args.settleTransitionsMs === 'number' && Number.isFinite(args.settleTransitionsMs)
      ? Math.max(0, Math.min(1000, Math.floor(args.settleTransitionsMs)))
      : 0;

  return waitFrames(args.frames).then(() => {
    if (capMs <= 0 || typeof document === 'undefined' || typeof document.getAnimations !== 'function') {
      return;
    }
    const pending: Promise<unknown>[] = [];
    const MAX_ANIMATIONS_INSPECTED = 128;
    try {
      const anims = document.getAnimations();
      const limit = Math.min(anims.length, MAX_ANIMATIONS_INSPECTED);
      for (let i = 0; i < limit && pending.length < 32; i++) {
        const anim = anims[i];
        if (!anim || anim.playState !== 'running') continue;
        const timing = anim.effect?.getComputedTiming?.();
        if (!timing) continue;
        const iterations = timing.iterations;
        const activeDuration =
          typeof timing.activeDuration === 'number' ? timing.activeDuration : Number.NaN;
        const localTime = typeof timing.localTime === 'number' ? timing.localTime : 0;
        const endTime = typeof timing.endTime === 'number' ? timing.endTime : activeDuration;
        if (!Number.isFinite(iterations) || !Number.isFinite(endTime)) continue;
        const remaining = endTime - localTime;
        if (remaining > 0 && remaining <= 500) {
          pending.push(anim.finished.catch(() => {}));
        }
      }
    } catch {
      return;
    }
    if (pending.length === 0) return;
    return new Promise<void>((resolveSettle) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolveSettle();
      };
      const timer = setTimeout(finish, capMs);
      Promise.all(pending).then(finish, finish);
    }).then(() => waitFrames(2));
  });
}
