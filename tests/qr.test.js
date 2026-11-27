'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { encode, renderSvg } = require('../public/js/qr');

describe('ISO/IEC 18004 QR Code Generator', () => {
  it('encodes URLs into valid QR matrices with finder patterns', () => {
    const qr = encode('https://golden-kahoot.onrender.com/?pin=123456');
    assert.equal(qr.version, 4);
    assert.equal(qr.size, 33);

    // Top-left finder pattern outer border & center
    assert.equal(qr.matrix[0][0], 1);
    assert.equal(qr.matrix[0][6], 1);
    assert.equal(qr.matrix[6][0], 1);
    assert.equal(qr.matrix[1][1], 0);
    assert.equal(qr.matrix[3][3], 1);

    // Top-right finder pattern
    assert.equal(qr.matrix[0][qr.size - 1], 1);
    assert.equal(qr.matrix[3][qr.size - 4], 1);

    // Bottom-left finder pattern
    assert.equal(qr.matrix[qr.size - 1][0], 1);
    assert.equal(qr.matrix[qr.size - 4][3], 1);

    // Dark module at (size - 8, 8)
    assert.equal(qr.matrix[qr.size - 8][8], 1);
  });

  it('renders crisp SVG with 4-module quiet zone', () => {
    const svg = renderSvg('https://golden-kahoot.onrender.com/?pin=654321', 150);
    assert.match(svg, /^<svg[^>]*viewBox="0 0 41 41"/);
    assert.match(svg, /fill="#000000"/);
    assert.match(svg, /fill="#ffffff"/);
  });
});
