// Lightweight deterministic visual matrix / QR-style SVG badge for join links
window.GoldenQR = {
  renderSvg(text, size = 140) {
    const cells = 21;
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }

    const isFinder = (r, c) =>
      (r < 7 && c < 7) || (r < 7 && c >= cells - 7) || (r >= cells - 7 && c < 7);

    const finderPixel = (r, c) => {
      const lr = r >= cells - 7 ? r - (cells - 7) : r;
      const lc = c >= cells - 7 ? c - (cells - 7) : c;
      if (lr === 0 || lr === 6 || lc === 0 || lc === 6) return true;
      if (lr >= 2 && lr <= 4 && lc >= 2 && lc <= 4) return true;
      return false;
    };

    const rects = [];
    const cellSize = size / cells;
    for (let r = 0; r < cells; r++) {
      for (let c = 0; c < cells; c++) {
        let on = false;
        if (isFinder(r, c)) {
          on = finderPixel(r, c);
        } else {
          const seed = (hash ^ (r * 31 + c * 17)) >>> 0;
          on = (seed % 3) === 0 || ((r + c) % 5 === 0 && (seed & 1) === 1);
        }
        if (on) {
          rects.push(
            `<rect x="${(c * cellSize).toFixed(2)}" y="${(r * cellSize).toFixed(2)}" width="${cellSize.toFixed(2)}" height="${cellSize.toFixed(2)}" fill="#25076b"/>`
          );
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="background:#fff;padding:8px;border-radius:8px;">${rects.join('')}</svg>`;
  },
};
