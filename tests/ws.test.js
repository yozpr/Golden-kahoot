'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const crypto = require('node:crypto');
const { attachWebSocketServer, encodeFrame } = require('../src/ws');

function createMaskedClientFrame(opcode, payloadBuf) {
  const mask = crypto.randomBytes(4);
  const len = payloadBuf.length;
  let header;
  if (len <= 125) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | len;
  } else {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  }
  const masked = Buffer.alloc(len);
  for (let i = 0; i < len; i++) {
    masked[i] = payloadBuf[i] ^ mask[i & 3];
  }
  return Buffer.concat([header, mask, masked]);
}

describe('RFC 6455 WebSocket Server', () => {
  it('encodes short and medium frames properly', () => {
    const short = encodeFrame(0x1, Buffer.from('hello'));
    assert.equal(short[0], 0x81);
    assert.equal(short[1], 5);

    const medPayload = Buffer.alloc(300, 'a');
    const med = encodeFrame(0x1, medPayload);
    assert.equal(med[0], 0x81);
    assert.equal(med[1], 126);
    assert.equal(med.readUInt16BE(2), 300);
  });

  it('completes handshake and exchanges masked messages', async () => {
    const server = http.createServer();
    const wss = attachWebSocketServer(server, { path: '/ws', heartbeatMs: 0 });

    const receivedOnServer = [];
    wss.on('connection', (client) => {
      client.on('message', (msg) => {
        receivedOnServer.push(msg);
        client.sendJson({ echo: msg });
      });
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();

    const response = await new Promise((resolve, reject) => {
      const key = crypto.randomBytes(16).toString('base64');
      const socket = net.createConnection({ port, host: '127.0.0.1' }, () => {
        socket.write(
          [
            'GET /ws HTTP/1.1',
            `Host: 127.0.0.1:${port}`,
            'Upgrade: websocket',
            'Connection: Upgrade',
            `Sec-WebSocket-Key: ${key}`,
            'Sec-WebSocket-Version: 13',
            '\r\n',
          ].join('\r\n')
        );
      });

      let handshakeDone = false;
      let buf = Buffer.alloc(0);
      socket.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        if (!handshakeDone) {
          const idx = buf.indexOf('\r\n\r\n');
          if (idx >= 0) {
            const head = buf.subarray(0, idx).toString('utf8');
            assert.match(head, /101 Switching Protocols/);
            handshakeDone = true;
            buf = buf.subarray(idx + 4);
            socket.write(createMaskedClientFrame(0x1, Buffer.from('ping-golden')));
          }
        }
        if (handshakeDone && buf.length >= 2) {
          const len = buf[1] & 0x7f;
          if (buf.length >= 2 + len) {
            const text = buf.subarray(2, 2 + len).toString('utf8');
            socket.destroy();
            resolve(JSON.parse(text));
          }
        }
      });
      socket.on('error', reject);
    });

    assert.deepEqual(receivedOnServer, ['ping-golden']);
    assert.deepEqual(response, { echo: 'ping-golden' });

    wss.close();
    await new Promise((resolve) => server.close(resolve));
  });
});
