// Even frame pacing on any display (60, 120, 144, 165, 240 Hz). A loop that wants ~30 fps
// on a 165 Hz screen must draw every 5th or 6th refresh; choosing by elapsed time mixes the
// two and the motion judders. Choosing by frame count keeps the cadence constant.
export class Pacer {
  private disp = 1000 / 60; // measured refresh interval, ms
  private lastT = 0;
  private n = 0;
  /** call once per requestAnimationFrame; true when this refresh should draw */
  tick(t: number, targetMs: number): boolean {
    if (this.lastT) {
      const d = t - this.lastT;
      // ignore stalls (tab switches, long tasks) when learning the refresh rate
      if (d > 2 && d < 50) this.disp = this.disp * 0.95 + d * 0.05;
    }
    this.lastT = t;
    const k = Math.max(1, Math.round(targetMs / this.disp));
    if (++this.n >= k) {
      this.n = 0;
      return true;
    }
    return false;
  }
}
