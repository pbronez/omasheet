/** Times frames while the grid scrolls, to put numbers on "is it smooth". */
export class ScrollTimer {
  private gaps: number[] = [];
  private last = 0;
  private until = 0;
  blanks = 0;
  constructor(private done: (summary: string) => void) {}

  moved() {
    const now = performance.now();
    if (now > this.until) { this.last = 0; this.gaps = []; this.blanks = 0; requestAnimationFrame(this.frame); }
    this.until = now + 150;
  }
  private frame = (now: number) => {
    if (this.last) this.gaps.push(now - this.last);
    this.last = now;
    if (now < this.until) return void requestAnimationFrame(this.frame);
    // The last 150 ms are only the wait for more movement.
    const gaps = this.gaps.slice(0, -Math.ceil(150 / 17));
    if (gaps.length < 10) return;
    const sorted = [...gaps].sort((a, b) => a - b), at = (q: number) => sorted[Math.floor((sorted.length - 1) * q)];
    const slow = gaps.filter(g => g > at(0.5) * 1.5).length;
    this.done(`Scroll: ${Math.round(1000 / at(0.5))} fps, ${slow} of ${gaps.length} frames late, worst ${Math.round(at(1))} ms, ${this.blanks} blank`);
  };
}
