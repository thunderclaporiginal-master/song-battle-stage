import type { Server, Socket } from 'socket.io';
import { verifyToken } from './auth.ts';
import { db, nowIso } from './db.ts';
import { getUserById, isFanPass } from './engine.ts';
import { sendChatMessage } from './chat.ts';
import { battleRoom, chatRoom, userRoom } from './bus.ts';

const REACTION_EMOJI = ['🔥', '💀', '❤️', '😱', '👏', '🤯', '😂', '🎤'];
const ALLOWED_ROOMS = ['battle', 'profile', 'fan_lounge', 'room'];

interface SocketData {
  userId?: number;
}

export function attachSocket(io: Server): void {
  io.on('connection', (socket: Socket) => {
    const data = socket.data as SocketData;
    const token = String(socket.handshake.auth?.token || '');
    if (token) {
      const userId = verifyToken(token);
      if (userId) {
        const user = getUserById(userId);
        if (user && !user.suspended) {
          data.userId = userId;
          socket.join(userRoom(userId));
        }
      }
    }
    let lastReactionAt = 0;

    socket.on('battle:join', (payload: { battleId?: number }) => {
      const id = Number(payload?.battleId);
      if (Number.isFinite(id)) {
        // Leave other battle rooms to avoid leaked score events.
        for (const room of socket.rooms) {
          if (room.startsWith('battle:') && room !== battleRoom(id)) socket.leave(room);
        }
        socket.join(battleRoom(id));
      }
    });

    socket.on('battle:leave', (payload: { battleId?: number }) => {
      const id = Number(payload?.battleId);
      if (Number.isFinite(id)) socket.leave(battleRoom(id));
    });

    socket.on('chat:join', (payload: { roomType?: string; roomId?: number }) => {
      const roomType = String(payload?.roomType || '');
      const roomId = Number(payload?.roomId);
      if (ALLOWED_ROOMS.includes(roomType) && Number.isFinite(roomId)) {
        let allowed = true;
        if (roomType === 'fan_lounge') {
          const user = data.userId ? getUserById(data.userId) : null;
          allowed = !!user && isFanPass(user);
        } else if (roomType === 'room') {
          allowed = !!db.prepare("SELECT 1 FROM rooms WHERE id = ? AND status = 'active' AND expires_at > ?").get(roomId, nowIso());
        }
        if (allowed) socket.join(chatRoom(roomType, roomId));
      }
    });

    socket.on('chat:leave', (payload: { roomType?: string; roomId?: number }) => {
      const roomType = String(payload?.roomType || '');
      const roomId = Number(payload?.roomId);
      socket.leave(chatRoom(roomType, roomId));
    });

    socket.on('chat:send', (payload: { roomType?: string; roomId?: number; body?: string }, ack?: (res: any) => void) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        if (!data.userId) {
          reply({ ok: false, status: 401, error: 'Log in to chat.' });
          return;
        }
        const message = sendChatMessage({
          roomType: String(payload?.roomType || ''),
          roomId: Number(payload?.roomId),
          userId: data.userId,
          body: String(payload?.body || ''),
        });
        reply({ ok: true, message });
      } catch (err: any) {
        reply({ ok: false, status: err?.status || 500, error: err?.message || 'Could not send message.' });
      }
    });

    socket.on('chat:react', (payload: { battleId?: number; emoji?: string }) => {
      if (!data.userId) return;
      const now = Date.now();
      if (now - lastReactionAt < 400) return;
      lastReactionAt = now;
      const battleId = Number(payload?.battleId);
      const emoji = String(payload?.emoji || '');
      if (!Number.isFinite(battleId) || !REACTION_EMOJI.includes(emoji)) return;
      const battle = db.prepare('SELECT id FROM battles WHERE id = ?').get(battleId);
      if (!battle) return;
      const user = getUserById(data.userId);
      if (!user) return;
      io.to(battleRoom(battleId)).emit('chat:reaction', {
        battleId,
        emoji,
        user: { id: user.id, name: user.name },
        id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
      });
    });
  });
}
