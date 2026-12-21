// Window animations. Only `transform` and `opacity` are animated.
export interface WindowAnimation {
  keyframes: Record<string, number | number[]>;
  options: { duration: number; ease: [number, number, number, number] | "easeIn" };
}

export const windowAnimations = {
  open: {
    keyframes: { opacity: [0, 1], scale: [0.96, 1] },
    options: { duration: 0.22, ease: [0.2, 0.9, 0.3, 1] },
  },
  close: {
    keyframes: { opacity: 0, scale: 0.94 },
    options: { duration: 0.18, ease: "easeIn" },
  },
  minimize: {
    keyframes: { opacity: 0, scaleX: 0.3, scaleY: 0.05, y: 320 },
    options: { duration: 0.35, ease: [0.4, 0, 0.2, 1] },
  },
  restore: {
    keyframes: { opacity: 1, scaleX: 1, scaleY: 1, y: 0, scale: 1 },
    options: { duration: 0.35, ease: [0.4, 0, 0.2, 1] },
  },
  // Every animation collapses to a plain fade.
  reducedMotion: {
    open: {
      keyframes: { opacity: [0, 1] },
      options: { duration: 0.15, ease: "easeIn" },
    },
    close: { keyframes: { opacity: 0 }, options: { duration: 0.15, ease: "easeIn" } },
    minimize: { keyframes: { opacity: 0 }, options: { duration: 0.15, ease: "easeIn" } },
    restore: {
      keyframes: { opacity: 1, scaleX: 1, scaleY: 1, y: 0, scale: 1 },
      options: { duration: 0.15, ease: "easeIn" },
    },
  },
} satisfies Record<string, WindowAnimation | Record<string, WindowAnimation>>;
