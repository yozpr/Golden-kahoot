'use strict';

const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/**
 * Encode a payload Buffer into a single unmasked server-to-client WebSocket frame.
 * @param {number} opcode
 * @param {Buffer} payload
 * @returns {Buffer}
 */
function encodeFrame(opcode, payload = Buffer.alloc(0)) {
  const len = payload.length;
  let header;
  if (len <= 125) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len <= 0xffff) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

/**
 * Represents a connected WebSocket client over a Node net.Socket.
 */
class WebSocketClient extends EventEmitter {
  constructor(socket, req) {
    super();
    this.id = crypto.randomUUID();
    this.socket = socket;
    this.req = req;
    this.readyState = 1; // 1 = OPEN, 2 = CLOSING, 3 = CLOSED
    this._buffer = Buffer.alloc(0);
    this._fragments = [];
    this._fragmentOpcode = null;
    this.isAlive = true;

    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => this._cleanup());
    socket.on('error', (err) => {
      if (this.listenerCount('error') > 0) {
        this.emit('error', err);
      }
      this._cleanup();
    });
  }

  send(text) {
    if (this.readyState !== 1 || this.socket.destroyed) return false;
    const payload = Buffer.from(String(text), 'utf8');
    this.socket.write(encodeFrame(0x1, payload));
    return true;
  }

  sendJson(data) {
    return this.send(JSON.stringify(data));
  }

  ping() {
    if (this.readyState !== 1 || this.socket.destroyed) return;
    this.socket.write(encodeFrame(0x9, Buffer.alloc(0)));
  }

  close(code = 1000, reason = '') {
    if (this.readyState >= 2) return;
    this.readyState = 2;
    const reasonBuf = Buffer.from(reason, 'utf8');
    const payload = Buffer.alloc(2 + reasonBuf.length);
    payload.writeUInt16BE(code, 0);
    reasonBuf.copy(payload, 2);
    try {
      if (!this.socket.destroyed) {
        this.socket.write(encodeFrame(0x8, payload));
        this.socket.end();
      }
    } catch {
      // Ignore write errors during close
    }
    this._cleanup();
  }

  _cleanup() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit('close');
  }

  _onData(chunk) {
    this._buffer = Buffer.concat([this._buffer, chunk]);
    while (this._buffer.length >= 2) {
      const b0 = this._buffer[0];
      const b1 = this._buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this._buffer.length < 4) return;
        payloadLen = this._buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this._buffer.length < 10) return;
        const bigLen = this._buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(16 * 1024 * 1024)) {
          this.close(1009, 'Payload too large');
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      const maskLen = masked ? 4 : 0;
      const totalLen = offset + maskLen + payloadLen;
      if (this._buffer.length < totalLen) return;

      let payload = this._buffer.subarray(offset + maskLen, totalLen);
      if (masked) {
        const maskKey = this._buffer.subarray(offset, offset + 4);
        const unmasked = Buffer.allocUnsafe(payloadLen);
        for (let i = 0; i < payloadLen; i++) {
          unmasked[i] = payload[i] ^ maskKey[i & 3];
        }
        payload = unmasked;
      } else {
        payload = Buffer.from(payload);
      }

      this._buffer = this._buffer.subarray(totalLen);
      this._handleFrame(fin, opcode, payload);
    }
  }

  _handleFrame(fin, opcode, payload) {
    // Control frames
    if (opcode === 0x8) {
      // Close
      this.close(1000);
      return;
    }
    if (opcode === 0x9) {
      // Ping -> Pong
      if (this.readyState === 1 && !this.socket.destroyed) {
        this.socket.write(encodeFrame(0xa, payload));
      }
      return;
    }
    if (opcode === 0xa) {
      // Pong
      this.isAlive = true;
      return;
    }

    // Data frames (0x0 continuation, 0x1 text, 0x2 binary)
    if (opcode !== 0x0) {
      this._fragmentOpcode = opcode;
      this._fragments = [payload];
    } else {
      this._fragments.push(payload);
    }

    if (fin) {
      const fullPayload = Buffer.concat(this._fragments);
      const msgOpcode = this._fragmentOpcode;
      this._fragments = [];
      this._fragmentOpcode = null;
      if (msgOpcode === 0x1) {
        this.emit('message', fullPayload.toString('utf8'));
      } else if (msgOpcode === 0x2) {
        this.emit('message', fullPayload);
      }
    }
  }
}

/**
 * Attach WebSocket upgrade handling to an existing Node HTTP server.
 * @param {import('node:http').Server} httpServer
 * @param {{ path?: string, heartbeatMs?: number }} [options]
 */
function attachWebSocketServer(httpServer, options = {}) {
  const targetPath = options.path || '/ws';
  const heartbeatMs = options.heartbeatMs ?? 25000;
  const emitter = new EventEmitter();
  const clients = new Set();

  httpServer.on('upgrade', (req, socket, head) => {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    if (reqUrl.pathname !== targetPath) {
      socket.destroy();
      return;
    }

    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    const accept = crypto
      .createHash('sha1')
      .update(key + WS_GUID)
      .digest('base64');

    const headers = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '\r\n',
    ];
    socket.write(headers.join('\r\n'));

    const client = new WebSocketClient(socket, req);
    clients.add(client);
    client.on('close', () => clients.delete(client));

    if (head && head.length > 0) {
      client._onData(head);
    }
    emitter.emit('connection', client, req);
  });

  let timer = null;
  if (heartbeatMs > 0) {
    timer = setInterval(() => {
      for (const client of clients) {
        if (!client.isAlive) {
          client.close(1001, 'Heartbeat timeout');
          continue;
        }
        client.isAlive = false;
        client.ping();
      }
    }, heartbeatMs);
    timer.unref();
  }

  return {
    clients,
    on: (ev, fn) => emitter.on(ev, fn),
    close: () => {
      if (timer) clearInterval(timer);
      for (const client of clients) {
        client.close(1001, 'Server shutting down');
      }
      clients.clear();
    },
  };
}

module.exports = {
  attachWebSocketServer,
  WebSocketClient,
  encodeFrame,
};
