import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';

const port = Number(process.env.PORT ?? process.env.MULTIPLAYER_PORT ?? 5174);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT or MULTIPLAYER_PORT must be a valid TCP port');
}

const rooms = new Map();
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const httpServer = createServer((request, response) => {
  const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
  if (request.method === 'GET' && pathname === '/health') {
    response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end('ok');
    return;
  }
  response.writeHead(404).end();
});
const webSocketServer = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

const send = (socket, message) => {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
};

const getRoomCode = () => {
  let code;
  do {
    const bytes = randomBytes(5);
    code = Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('');
  } while (rooms.has(code));
  return code;
};

const getRoom = (socket) => {
  const code = socket.roomCode;
  return code ? rooms.get(code) : undefined;
};

const isValidInput = (input) =>
  input &&
  typeof input === 'object' &&
  ['throttle', 'steer', 'pitch', 'yaw', 'roll'].every(
    (key) => Number.isFinite(input[key]) && Math.abs(input[key]) <= 1
  ) &&
  ['jump', 'jumpJustPressed', 'boost', 'drift'].every(
    (key) => typeof input[key] === 'boolean'
  );

const isValidSnapshot = (state) =>
  state &&
  typeof state === 'object' &&
  state.ball &&
  typeof state.ball === 'object' &&
  ['translation', 'rotation', 'linearVelocity', 'angularVelocity'].every(
    (key) => Array.isArray(state.ball[key]) &&
      state.ball[key].length === (key === 'rotation' ? 4 : 3) &&
      state.ball[key].every((value) => typeof value === 'number' && Number.isFinite(value))
  );

webSocketServer.on('connection', (socket) => {
  socket.on('message', (data) => {
    let message;
    try {
      message = JSON.parse(data.toString());
    } catch {
      send(socket, { type: 'room-error', message: 'Invalid message format.' });
      return;
    }

    if (!message || typeof message.type !== 'string') {
      send(socket, { type: 'room-error', message: 'Invalid message format.' });
      return;
    }

    if (message.type === 'create') {
      if (socket.roomCode) {
        send(socket, { type: 'room-error', message: 'You are already in a room.' });
        return;
      }
      const code = getRoomCode();
      rooms.set(code, { host: socket, guest: null });
      socket.roomCode = code;
      socket.roomRole = 'host';
      send(socket, { type: 'room-created', code });
      return;
    }

    if (message.type === 'join') {
      const code =
        typeof message.code === 'string' && /^[A-Z0-9]{5}$/i.test(message.code)
          ? message.code.toUpperCase()
          : '';
      const room = rooms.get(code);
      if (!room || room.guest) {
        send(socket, { type: 'room-error', message: 'Room not found or already full.' });
        return;
      }
      room.guest = socket;
      socket.roomCode = code;
      socket.roomRole = 'guest';
      send(socket, { type: 'room-joined', code });
      send(room.host, { type: 'room-ready' });
      send(socket, { type: 'room-ready' });
      return;
    }

    const room = getRoom(socket);
    if (!room || !room.guest) return;
    if (message.type === 'input' && socket.roomRole === 'guest') {
      if (!isValidInput(message.input)) {
        send(socket, { type: 'room-error', message: 'Invalid player input.' });
        return;
      }
      send(room.host, { type: 'remote-input', input: message.input });
    } else if (message.type === 'snapshot' && socket.roomRole === 'host') {
      if (!isValidSnapshot(message.state)) {
        send(socket, { type: 'room-error', message: 'Invalid match snapshot.' });
        return;
      }
      send(room.guest, { type: 'snapshot', state: message.state });
    } else if (message.type === 'pause' || message.type === 'resume') {
      send(room.host, { type: message.type });
      send(room.guest, { type: message.type });
    }
  });

  socket.on('close', () => {
    const code = socket.roomCode;
    if (!code) return;
    const room = rooms.get(code);
    if (!room) return;
    const other = socket.roomRole === 'host' ? room.guest : room.host;
    if (other) send(other, { type: 'peer-left' });
    rooms.delete(code);
  });
});

httpServer.on('upgrade', (request, socket, head) => {
  const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
  if (pathname !== '/multiplayer') {
    socket.destroy();
    return;
  }
  webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
    webSocketServer.emit('connection', webSocket, request);
  });
});

httpServer.listen(port, '0.0.0.0', () => {
  console.log(`Multiplayer room server listening on port ${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    for (const socket of webSocketServer.clients) socket.close();
    httpServer.close();
  });
}
