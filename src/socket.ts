import { io, type Socket } from 'socket.io-client';

export const socket: Socket = io({
  autoConnect: false,
  transports: ['websocket', 'polling'],
});

let currentToken: string | null | undefined = undefined;

export function syncSocket(token: string | null): void {
  if (currentToken === token && socket.connected) return;
  currentToken = token;
  socket.auth = { token: token || '' };
  if (socket.connected) socket.disconnect();
  socket.connect();
}

export function reconnectSocketWithToken(token: string | null): void {
  currentToken = token;
  socket.auth = { token: token || '' };
  if (socket.connected) {
    socket.disconnect();
  }
  socket.connect();
}
