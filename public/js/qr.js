// Real ISO/IEC 18004 QR Code generator (Byte mode, EC Level M, Versions 1-9)
// Zero external dependencies; works in browser and Node.js.
(function (root) {
  'use strict';

  // GF(256) with primitive polynomial 0x11d (285)
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    EXP[i] = EXP[i - 255];
  }

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return EXP[LOG[a] + LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsComputeEC(data, ecCount) {
    const gen = rsGeneratorPoly(ecCount);
    const res = new Uint8Array(data.length + ecCount);
    res.set(data);
    for (let i = 0; i < data.length; i++) {
      const coef = res[i];
      if (coef !== 0) {
        for (let j = 0; j < gen.length; j++) {
          res[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return res.subarray(data.length);
  }

  // Version specs for EC Level M (Versions 1..9)
  // [version, totalDataBytes, ecPerBlock, blocks: [[count, dataBytes], ...], alignCoords]
  const VERSIONS_M = [
    null,
    { ver: 1, dataBytes: 16, ecPerBlock: 10, blocks: [[1, 16]], align: [] },
    { ver: 2, dataBytes: 28, ecPerBlock: 16, blocks: [[1, 28]], align: [6, 18] },
    { ver: 3, dataBytes: 44, ecPerBlock: 26, blocks: [[1, 44]], align: [6, 22] },
    { ver: 4, dataBytes: 64, ecPerBlock: 18, blocks: [[2, 32]], align: [6, 26] },
    { ver: 5, dataBytes: 86, ecPerBlock: 24, blocks: [[2, 43]], align: [6, 30] },
    { ver: 6, dataBytes: 108, ecPerBlock: 16, blocks: [[4, 27]], align: [6, 34] },
    { ver: 7, dataBytes: 124, ecPerBlock: 18, blocks: [[4, 31]], align: [6, 22, 38] },
    { ver: 8, dataBytes: 154, ecPerBlock: 22, blocks: [[2, 38], [2, 39]], align: [6, 24, 42] },
    { ver: 9, dataBytes: 182, ecPerBlock: 22, blocks: [[3, 36], [2, 37]], align: [6, 26, 46] },
  ];

  function utf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') {
      return Array.from(new TextEncoder().encode(str));
    }
    return Array.from(Buffer.from(str, 'utf8'));
  }

  function encodeDataCodewords(bytes, spec) {
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) {
        bits.push((val >> i) & 1);
      }
    };

    // Byte mode indicator (0100) + 8-bit length (for versions 1-9)
    pushBits(0b0100, 4);
    pushBits(bytes.length, 8);
    for (const b of bytes) pushBits(b, 8);

    const maxBits = spec.dataBytes * 8;
    const termLen = Math.min(4, maxBits - bits.length);
    pushBits(0, termLen);
    while (bits.length % 8 !== 0) bits.push(0);

    const out = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
      out.push(byte);
    }

    const padBytes = [0xec, 0x11];
    let pIdx = 0;
    while (out.length < spec.dataBytes) {
      out.push(padBytes[pIdx & 1]);
      pIdx++;
    }
    return new Uint8Array(out);
  }

  function interleaveBlocks(codewords, spec) {
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (const [count, size] of spec.blocks) {
      for (let i = 0; i < count; i++) {
        const slice = codewords.subarray(offset, offset + size);
        offset += size;
        dataBlocks.push(slice);
        ecBlocks.push(rsComputeEC(slice, spec.ecPerBlock));
      }
    }

    const result = [];
    const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
    for (let i = 0; i < maxDataLen; i++) {
      for (const b of dataBlocks) {
        if (i < b.length) result.push(b[i]);
      }
    }
    for (let i = 0; i < spec.ecPerBlock; i++) {
      for (const b of ecBlocks) {
        if (i < b.length) result.push(b[i]);
      }
    }
    return result;
  }

  function buildMatrix(spec, finalBytes) {
    const n = spec.ver * 4 + 17;
    // matrix: 0 = white, 1 = black, -1 = unset
    const mat = Array.from({ length: n }, () => new Int8Array(n).fill(-1));
    const isFunc = Array.from({ length: n }, () => new Uint8Array(n));

    const setFunc = (r, c, val) => {
      if (r >= 0 && r < n && c >= 0 && c < n) {
        mat[r][c] = val ? 1 : 0;
        isFunc[r][c] = 1;
      }
    };

    const drawFinder = (top, left) => {
      for (let r = -1; r <= 7; r++) {
        for (let c = -1; c <= 7; c++) {
          const rr = top + r;
          const cc = left + c;
          if (rr < 0 || rr >= n || cc < 0 || cc >= n) continue;
          const inBox = r >= 0 && r <= 6 && c >= 0 && c <= 6;
          const border = r === 0 || r === 6 || c === 0 || c === 6;
          const center = r >= 2 && r <= 4 && c >= 2 && c <= 4;
          setFunc(rr, cc, inBox && (border || center));
        }
      }
    };

    drawFinder(0, 0);
    drawFinder(0, n - 7);
    drawFinder(n - 7, 0);

    // Alignment patterns
    for (const r of spec.align) {
      for (const c of spec.align) {
        if (isFunc[r][c]) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const on = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
            setFunc(r + dr, c + dc, on);
          }
        }
      }
    }

    // Timing patterns
    for (let i = 8; i < n - 8; i++) {
      if (!isFunc[6][i]) setFunc(6, i, i % 2 === 0);
      if (!isFunc[i][6]) setFunc(i, 6, i % 2 === 0);
    }

    // Dark module
    setFunc(n - 8, 8, 1);

    // Reserve format info areas
    for (let i = 0; i < 9; i++) {
      if (i !== 6) {
        isFunc[8][i] = 1;
        isFunc[i][8] = 1;
      }
    }
    for (let i = 0; i < 8; i++) {
      isFunc[8][n - 1 - i] = 1;
      if (i < 7) isFunc[n - 1 - i][8] = 1;
    }

    // Place data bits in zig-zag
    let bitIdx = 0;
    const totalBits = finalBytes.length * 8;
    let dir = -1; // -1 = up, +1 = down
    for (let col = n - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (let step = 0; step < n; step++) {
        const r = dir === -1 ? n - 1 - step : step;
        for (let dx = 0; dx < 2; dx++) {
          const c = col - dx;
          if (isFunc[r][c]) continue;
          let bit = 0;
          if (bitIdx < totalBits) {
            bit = (finalBytes[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
          mat[r][c] = bit;
        }
      }
      dir = -dir;
    }

    // Evaluate masks 0..7 and pick lowest penalty
    const maskFns = [
      (r, c) => (r + c) % 2 === 0,
      (r) => r % 2 === 0,
      (_r, c) => c % 3 === 0,
      (r, c) => (r + c) % 3 === 0,
      (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
      (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
      (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
      (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
    ];

    let bestMask = 0;
    let bestPenalty = Infinity;
    let bestMat = null;

    for (let m = 0; m < 8; m++) {
      const candidate = mat.map((row) => Int8Array.from(row));
      const fn = maskFns[m];
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          if (!isFunc[r][c] && fn(r, c)) {
            candidate[r][c] ^= 1;
          }
        }
      }
      applyFormatInfo(candidate, n, m);
      const pen = computePenalty(candidate, n);
      if (pen < bestPenalty) {
        bestPenalty = pen;
        bestMask = m;
        bestMat = candidate;
      }
    }

    return { matrix: bestMat, size: n, mask: bestMask, version: spec.ver };
  }

  function applyFormatInfo(mat, n, maskId) {
    // EC Level M = 0b00
    const data = (0b00 << 3) | maskId;
    let rem = data << 10;
    const gen = 0x537;
    for (let i = 14; i >= 10; i--) {
      if ((rem >> i) & 1) rem ^= gen << (i - 10);
    }
    const format = ((data << 10) | rem) ^ 0x5412;

    for (let i = 0; i < 6; i++) mat[8][i] = (format >> (14 - i)) & 1;
    mat[8][7] = (format >> 8) & 1;
    mat[8][8] = (format >> 7) & 1;
    mat[7][8] = (format >> 6) & 1;
    for (let i = 0; i < 6; i++) mat[5 - i][8] = (format >> (5 - i)) & 1;

    for (let i = 0; i < 8; i++) mat[8][n - 1 - i] = (format >> i) & 1;
    for (let i = 0; i < 7; i++) mat[n - 1 - i][8] = (format >> (14 - i)) & 1;
  }

  function computePenalty(mat, n) {
    let penalty = 0;
    // Rule 1: 5+ consecutive same color
    for (let r = 0; r < n; r++) {
      let run = 1;
      for (let c = 1; c < n; c++) {
        if (mat[r][c] === mat[r][c - 1]) {
          run++;
          if (run === 5) penalty += 3;
          else if (run > 5) penalty += 1;
        } else {
          run = 1;
        }
      }
    }
    for (let c = 0; c < n; c++) {
      let run = 1;
      for (let r = 1; r < n; r++) {
        if (mat[r][c] === mat[r - 1][c]) {
          run++;
          if (run === 5) penalty += 3;
          else if (run > 5) penalty += 1;
        } else {
          run = 1;
        }
      }
    }
    // Rule 2: 2x2 blocks
    for (let r = 0; r < n - 1; r++) {
      for (let c = 0; c < n - 1; c++) {
        const v = mat[r][c];
        if (v === mat[r][c + 1] && v === mat[r + 1][c] && v === mat[r + 1][c + 1]) {
          penalty += 3;
        }
      }
    }
    return penalty;
  }

  function encode(text) {
    const bytes = utf8Bytes(String(text));
    // Need 4 bits mode + 8 bits length + 8*bytes.length <= dataBytes*8
    const neededDataBytes = Math.ceil((12 + bytes.length * 8) / 8);
    let spec = null;
    for (let v = 1; v < VERSIONS_M.length; v++) {
      if (VERSIONS_M[v].dataBytes >= neededDataBytes) {
        spec = VERSIONS_M[v];
        break;
      }
    }
    if (!spec) {
      throw new Error('Texto demasiado longo para QR Code (máx. 180 bytes).');
    }

    const codewords = encodeDataCodewords(bytes, spec);
    const finalBytes = interleaveBlocks(codewords, spec);
    return buildMatrix(spec, finalBytes);
  }

  function renderSvg(text, size = 160) {
    const { matrix, size: n } = encode(text);
    const quiet = 4;
    const total = n + quiet * 2;
    const paths = [];
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (matrix[r][c] === 1) {
          paths.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" style="background:#ffffff;border-radius:10px;display:block;"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${paths.join('')}" fill="#000000"/></svg>`;
  }

  const api = { encode, renderSvg };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.GoldenQR = api;
})(typeof window !== 'undefined' ? window : globalThis);
