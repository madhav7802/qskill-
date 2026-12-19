import crypto from 'node:crypto';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

export function encodeFrame(opcode, payloadBuf = Buffer.alloc(0)) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

export function sendWsJson(socket, payload) {
  if (!socket || socket.destroyed || !socket.writable) return;
  const buf = Buffer.from(JSON.stringify(payload), 'utf8');
  socket.write(encodeFrame(0x1, buf));
}

export function attachWebSocketServer(server, { authenticate, onConnect, onMessage, onClose }) {
  server.on('upgrade', (req, socket) => {
    const upgrade = (req.headers.upgrade || '').toLowerCase();
    const key = req.headers['sec-websocket-key'];
    if (upgrade !== 'websocket' || !key) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    const url = new URL(req.url || '/', 'http://localhost');
    const token = url.searchParams.get('token') || '';
    const user = authenticate(token);
    if (!user) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    const accept = crypto
      .createHash('sha1')
      .update(key + WS_GUID)
      .digest('base64');

    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '\r\n',
      ].join('\r\n')
    );

    let buffer = Buffer.alloc(0);
    let closed = false;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      onClose(user, socket);
    };

    onConnect(user, socket);

    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 2) {
        const firstByte = buffer[0];
        const secondByte = buffer[1];
        const opcode = firstByte & 0x0f;
        const masked = (secondByte & 0x80) !== 0;
        let payloadLen = secondByte & 0x7f;
        let offset = 2;

        if (payloadLen === 126) {
          if (buffer.length < 4) return;
          payloadLen = buffer.readUInt16BE(2);
          offset = 4;
        } else if (payloadLen === 127) {
          if (buffer.length < 10) return;
          const bigLen = buffer.readBigUInt64BE(2);
          if (bigLen > 1024n * 1024n) {
            socket.destroy();
            return;
          }
          payloadLen = Number(bigLen);
          offset = 10;
        }

        const maskSize = masked ? 4 : 0;
        if (buffer.length < offset + maskSize + payloadLen) return;

        let payload = buffer.subarray(offset + maskSize, offset + maskSize + payloadLen);
        if (masked) {
          const maskKey = buffer.subarray(offset, offset + 4);
          const unmasked = Buffer.allocUnsafe(payloadLen);
          for (let i = 0; i < payloadLen; i++) {
            unmasked[i] = payload[i] ^ maskKey[i % 4];
          }
          payload = unmasked;
        }

        buffer = buffer.subarray(offset + maskSize + payloadLen);

        if (opcode === 0x8) {
          socket.write(encodeFrame(0x8));
          socket.end();
          cleanup();
          return;
        }
        if (opcode === 0x9) {
          socket.write(encodeFrame(0xA, payload));
          continue;
        }
        if (opcode === 0x1) {
          try {
            const parsed = JSON.parse(payload.toString('utf8'));
            onMessage(user, socket, parsed);
          } catch {
            sendWsJson(socket, { type: 'error', error: 'Invalid JSON WebSocket message.' });
          }
        }
      }
    });

    socket.on('close', cleanup);
    socket.on('error', cleanup);
  });
}
