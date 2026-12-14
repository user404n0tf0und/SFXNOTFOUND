/* Encodes decoded audio to MP3 off the main thread (uses LAME via lamejs, LGPL) */
importScripts('vendor/lame.min.js');

self.onmessage = (e) => {
  const { channels, sampleRate, kbps } = e.data;
  try {
    const nch = Math.min(2, channels.length);
    const enc = new lamejs.Mp3Encoder(nch, sampleRate, kbps || 192);
    const toInt16 = (f) => {
      const out = new Int16Array(f.length);
      for (let i = 0; i < f.length; i++) { const v = Math.max(-1, Math.min(1, f[i])); out[i] = v < 0 ? v * 0x8000 : v * 0x7fff; }
      return out;
    };
    const L = toInt16(channels[0]);
    const R = nch > 1 ? toInt16(channels[1]) : null;
    const block = 1152 * 64;
    const parts = [];
    let size = 0;
    for (let i = 0; i < L.length; i += block) {
      const l = L.subarray(i, i + block);
      const buf = R ? enc.encodeBuffer(l, R.subarray(i, i + block)) : enc.encodeBuffer(l);
      if (buf.length) { parts.push(new Uint8Array(buf)); size += buf.length; }
      self.postMessage({ progress: Math.min(99, Math.round((i / L.length) * 100)) });
    }
    const end = enc.flush();
    if (end.length) { parts.push(new Uint8Array(end)); size += end.length; }
    const out = new Uint8Array(size);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    self.postMessage({ done: out }, [out.buffer]);
  } catch (err) {
    self.postMessage({ error: String(err && err.message || err) });
  }
};
