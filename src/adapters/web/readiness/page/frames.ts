export function waitAnimationFramesInBrowser(args: { readonly frames: number }): Promise<void> {
  return new Promise((resolveFrame) => {
    let remaining = Math.max(1, args.frames);
    const step = () => {
      remaining--;
      if (remaining <= 0) resolveFrame();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}
