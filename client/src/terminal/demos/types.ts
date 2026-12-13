import type { Pane } from "../pane";

/** A live demo drawn into a Pane. The host owns the animation loop. */
export interface Demo {
  rows: number;
  /** character size in px; 3D demos use a finer grid */
  fontSize?: number;
  /** advance by dt seconds and draw into the pane */
  frame(p: Pane, dt: number): void;
  /** status line shown under the pane */
  status(): string;
  keys: string;
  onKey?(key: string): boolean;
  onDrag?(dx: number, dy: number, x: number, y: number, p: Pane): void;
  onDown?(x: number, y: number, p: Pane, button: number): void;
  onUp?(): void;
  onWheel?(dy: number): void;
  /** finished demos stop animating and keep their last frame */
  done?(): boolean;
  /** a small HTML readout beside the canvas, for demos drawn with tiny glyphs */
  side?(): [string, string?][];
  /** printed once the demo is stopped */
  summary?(): string;
  /** free what the demo holds outside the page (a worker); it keeps drawing its last frame */
  dispose?(): void;
}

export const C = {
  ink: "#ece7dc",
  dim: "#8b857a",
  faint: "#4a4740",
  acc: "#ff6b2c",
  accSoft: "#ffb08a",
  blue: "#8fb0ff",
  green: "#a6d99b",
};

export const PALETTE: [number, number, number][] = [
  [143, 176, 255],
  [233, 196, 122],
  [160, 214, 152],
  [214, 163, 232],
  [126, 214, 214],
  [240, 160, 160],
  [205, 198, 128],
  [170, 182, 204],
];
