/* Waveform trim editor: drag the two handles to pick the start and end of a sound */
class TrimEditor {
  constructor(root, decode) {
    this.root = root;
    this.decode = decode; // (url) => Promise<AudioBuffer>
    this.canvas = root.querySelector('canvas');
    this.g = this.canvas.getContext('2d');
    this.lblStart = root.querySelector('[data-t=start]');
    this.lblEnd = root.querySelector('[data-t=end]');
    this.lblLen = root.querySelector('[data-t=len]');
    this.loading = root.querySelector('.trim-loading');
    this.peaks = null; this.dur = 0; this.start = 0; this.end = 0; this.playhead = -1; this.drag = null;
    this.cache = new Map();
    this.color = '#8b7bff';
    this.canvas.addEventListener('pointerdown', (e) => this.down(e));
    this.canvas.addEventListener('pointermove', (e) => this.move(e));
    this.canvas.addEventListener('pointerup', (e) => this.up(e));
    this.canvas.addEventListener('pointercancel', (e) => this.up(e));
    new ResizeObserver(() => this.draw()).observe(this.canvas);
  }

  async load(url, key, start, end, color) {
    this.color = color || this.color;
    this.peaks = null; this.playhead = -1;
    this.loading.textContent = 'Loading waveform…';
    this.loading.classList.remove('hidden');
    this.draw();
    const token = (this.token = Symbol());
    try {
      let entry = this.cache.get(key);
      if (!entry) {
        const buf = await this.decode(url);
        entry = { peaks: TrimEditor.computePeaks(buf, 600), dur: buf.duration };
        this.cache.set(key, entry);
      }
      if (token !== this.token) return;
      this.peaks = entry.peaks; this.dur = entry.dur;
      this.start = Math.min(Math.max(0, start || 0), this.dur);
      this.end = end && end > this.start ? Math.min(end, this.dur) : this.dur;
      this.loading.classList.add('hidden');
    } catch (e) {
      if (token !== this.token) return;
      this.loading.textContent = "Couldn't read this file's waveform";
      this.dur = 0;
    }
    this.labels(); this.draw();
  }

  static computePeaks(buf, n) {
    const ch = [];
    for (let c = 0; c < buf.numberOfChannels; c++) ch.push(buf.getChannelData(c));
    const len = ch[0].length, step = Math.max(1, Math.floor(len / n)), out = new Float32Array(n);
    let max = 0;
    for (let i = 0; i < n; i++) {
      let peak = 0;
      const from = i * step, to = Math.min(len, from + step);
      for (let j = from; j < to; j += 4) for (const d of ch) { const v = Math.abs(d[j]); if (v > peak) peak = v; }
      out[i] = peak; if (peak > max) max = peak;
    }
    if (max > 0) for (let i = 0; i < n; i++) out[i] /= max;
    return out;
  }

  values() {
    if (!this.dur) return null;
    const start = this.start < 0.01 ? 0 : +this.start.toFixed(3);
    const end = this.end > this.dur - 0.01 ? 0 : +this.end.toFixed(3);
    return { start, end };
  }
  reset() { this.start = 0; this.end = this.dur; this.labels(); this.draw(); }
  setPlayhead(t) { this.playhead = t; this.draw(); }

  // --- interaction ---
  xToTime(clientX) {
    const r = this.canvas.getBoundingClientRect();
    return Math.min(this.dur, Math.max(0, ((clientX - r.left) / r.width) * this.dur));
  }
  timeToX(t, w) { return (t / this.dur) * w; }
  down(e) {
    if (!this.dur) return;
    const t = this.xToTime(e.clientX);
    const r = this.canvas.getBoundingClientRect();
    const px = (x) => (x / this.dur) * r.width;
    const dS = Math.abs(px(t) - px(this.start)), dE = Math.abs(px(t) - px(this.end));
    this.drag = dS <= dE ? 'start' : 'end';
    this.canvas.setPointerCapture(e.pointerId);
    this.move(e);
  }
  move(e) {
    if (!this.dur) return;
    const t = this.xToTime(e.clientX);
    if (!this.drag) {
      const r = this.canvas.getBoundingClientRect();
      const near = [this.start, this.end].some((h) => Math.abs(((t - h) / this.dur) * r.width) < 10);
      this.canvas.style.cursor = near ? 'ew-resize' : 'pointer';
      return;
    }
    const min = Math.min(0.1, this.dur / 2);
    if (this.drag === 'start') this.start = Math.min(t, this.end - min);
    else this.end = Math.max(t, this.start + min);
    this.labels(); this.draw();
  }
  up(e) { this.drag = null; try { this.canvas.releasePointerCapture(e.pointerId); } catch {} }

  // --- drawing ---
  labels() {
    const f = (t) => { const m = Math.floor(t / 60); return `${m}:${(t % 60).toFixed(2).padStart(5, '0')}`; };
    this.lblStart.textContent = f(this.start);
    this.lblEnd.textContent = f(this.end);
    this.lblLen.textContent = `${(this.end - this.start).toFixed(2)}s clip`;
  }
  draw() {
    const c = this.canvas, dpr = devicePixelRatio || 1;
    const w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) return;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const g = this.g;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    if (!this.peaks || !this.dur) return;

    const bars = Math.floor(w / 3), mid = h / 2;
    const sx = this.timeToX(this.start, w), ex = this.timeToX(this.end, w);
    for (let i = 0; i < bars; i++) {
      const p = this.peaks[Math.floor((i / bars) * this.peaks.length)];
      const x = i * 3, bh = Math.max(2, p * (h - 10));
      const inside = x + 1 >= sx && x + 1 <= ex;
      g.fillStyle = inside ? this.color : 'rgba(255,255,255,0.16)';
      g.fillRect(x, mid - bh / 2, 2, bh);
    }
    // dim outside region
    g.fillStyle = 'rgba(5,5,15,0.45)';
    g.fillRect(0, 0, sx, h); g.fillRect(ex, 0, w - ex, h);
    // handles
    for (const x of [sx, ex]) {
      g.fillStyle = '#fff';
      g.fillRect(Math.round(x) - 1, 0, 2, h);
      g.beginPath(); g.roundRect(Math.round(x) - 5, mid - 12, 10, 24, 4); g.fill();
      g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(Math.round(x) - 1, mid - 5, 2, 10);
    }
    if (this.playhead >= 0) {
      const px = this.timeToX(this.playhead, w);
      g.fillStyle = '#4fd6ff'; g.fillRect(px - 1, 0, 2, h);
    }
  }
}
