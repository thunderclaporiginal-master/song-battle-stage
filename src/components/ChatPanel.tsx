import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Flag, Lock, MessageCircle, Send } from 'lucide-react';
import { api, cleanErrorMessage, clockTime, errorMessage } from '../api';
import { useAuth } from '../auth';
import { socket } from '../socket';
import type { ChatMessage } from '../types';

interface Props {
  roomType: 'fan_lounge' | 'room';
  roomId: number;
  title: string;
  subtitle?: string;
  locked?: boolean;
  lockedMessage?: string;
}

// Reusable stage chat for the private Fan Lounge and white-label battle rooms.
export default function ChatPanel({ roomType, roomId, title, subtitle, locked = false, lockedMessage }: Props) {
  const { user } = useAuth();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState(socket.connected);
  const [flagged, setFlagged] = useState<Record<number, boolean>>({});
  const listRef = useRef<HTMLDivElement | null>(null);

  const loadChat = useCallback(async () => {
    if (locked) {
      setMessages([]);
      return;
    }
    try {
      const res = await api<{ messages: ChatMessage[] }>(`/api/chat/${roomType}/${roomId}/messages`);
      setMessages(res.messages);
    } catch {
      setMessages([]);
    }
  }, [roomType, roomId, locked]);

  useEffect(() => {
    loadChat();
  }, [loadChat]);

  useEffect(() => {
    const join = () => {
      setConnected(true);
      if (!locked) socket.emit('chat:join', { roomType, roomId });
    };
    const onDisconnect = () => setConnected(false);
    const onMessage = (m: ChatMessage) => {
      if (locked) return;
      if (m.roomType !== roomType || Number(m.roomId) !== Number(roomId)) return;
      setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
    };
    const onDeleted = (payload: { messageId: number; roomType?: string; roomId?: number }) => {
      if (payload?.roomType && (payload.roomType !== roomType || Number(payload.roomId) !== Number(roomId))) return;
      setMessages((prev) => prev.filter((m) => m.id !== payload.messageId));
    };
    if (socket.connected) join();
    socket.on('connect', join);
    socket.on('disconnect', onDisconnect);
    socket.on('chat:message', onMessage);
    socket.on('chat:deleted', onDeleted);
    return () => {
      socket.emit('chat:leave', { roomType, roomId });
      socket.off('connect', join);
      socket.off('disconnect', onDisconnect);
      socket.off('chat:message', onMessage);
      socket.off('chat:deleted', onDeleted);
    };
  }, [roomType, roomId, locked]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const body = input.trim();
    if (!body) return;
    if (!user) {
      setError('Log in to chat.');
      return;
    }
    setBusy(true);
    setError('');
    const finish = (ok: boolean, message?: string) => {
      setBusy(false);
      if (ok) setInput('');
      else setError(cleanErrorMessage(message, 'Could not send message.'));
    };
    if (socket.connected) {
      socket.emit('chat:send', { roomType, roomId, body }, (res: { ok: boolean; error?: string }) => finish(res.ok, res.error));
    } else {
      try {
        const res = await api<{ message: ChatMessage }>(`/api/chat/${roomType}/${roomId}/messages`, { body: { body } });
        setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
        finish(true);
      } catch (err) {
        finish(false, errorMessage(err));
      }
    }
  };

  const reportMessage = async (m: ChatMessage) => {
    if (!user || flagged[m.id]) return;
    try {
      await api('/api/reports', { body: { targetType: 'message', targetId: m.id, reason: 'Flagged chat', details: `Flagged in ${roomType} room ${roomId}.` } });
      setFlagged((prev) => ({ ...prev, [m.id]: true }));
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  if (locked) {
    return (
      <section className="card chat-panel chat-locked" aria-label={title}>
        <div className="chat-head">
          <div>
            <span className="section-kicker">
              <Lock size={14} /> Private room
            </span>
            <h3>{title}</h3>
          </div>
        </div>
        <div className="gate-card chat-gate">
          <Lock size={26} />
          <h4>Fan Pass needed</h4>
          <p>{lockedMessage || 'Fan Pass is required for the private Fan Lounge.'}</p>
          <Link to="/fan-pass" className="btn btn-gold">
            Get Fan Pass
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section className="card chat-panel" aria-label={title}>
      <div className="chat-head">
        <div>
          <span className="section-kicker">
            <MessageCircle size={14} /> {subtitle || 'Live chat'}
          </span>
          <h3>{title}</h3>
        </div>
        <span className={`socket-state ${connected ? 'on' : 'off'}`}>
          <span className="live-dot" /> {connected ? 'Live' : 'Connecting…'}
        </span>
      </div>
      <div className="chat-list" ref={listRef}>
        {messages.length === 0 ? (
          <div className="chat-empty">
            <MessageCircle size={26} />
            <p>No messages yet. Start the conversation.</p>
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={`chat-row ${m.user?.id === user?.id ? 'mine' : ''}`}>
              {m.user ? (
                <span className="chat-avatar" style={{ background: m.user.accentColor }} aria-label={m.user.name}>
                  {m.user.avatarUrl ? <img src={m.user.avatarUrl} alt="" /> : m.user.name.slice(0, 1).toUpperCase()}
                </span>
              ) : (
                <span className="chat-avatar">?</span>
              )}
              <div className="chat-bubble">
                <div className="chat-meta">
                  <span className="chat-name">{m.user?.name || 'Guest'}</span>
                  {(m.user?.publicBadges?.pro ?? m.user?.isPro) && <span className="mini-badge gold">PRO</span>}
                  {(m.user?.publicBadges?.pass ?? m.user?.hasFanPass) && <span className="mini-badge cyan">PASS</span>}
                  <span className="chat-time">{clockTime(m.createdAt)}</span>
                </div>
                <p className="chat-body">{m.body}</p>
                {m.masked && <span className="chat-filter-note">Filtered by the stage</span>}
                {user && m.user && m.user.id !== user.id && (
                  <div className="chat-actions">
                    <button type="button" className="chat-action-btn" disabled={!!flagged[m.id]} onClick={() => reportMessage(m)}>
                      <Flag size={12} /> {flagged[m.id] ? 'Flagged' : 'Report'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))
        )}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <form className="chat-form" onSubmit={send}>
        <input
          className="chat-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={user ? 'Write a message…' : 'Log in to chat'}
          maxLength={400}
          disabled={!user || busy}
          aria-label="Chat message"
        />
        <button type="submit" className="btn btn-gold btn-sm" disabled={!user || busy || !input.trim()}>
          <Send size={15} /> Send
        </button>
      </form>
      <p className="chat-rules">
        Chat rules: no links, no bad words. Mild words like damn, hell, crap, and sucks are OK. Bad words are masked for everyone, and a masked word does not
        cause a mute. Links are not allowed. 3 links in 10 minutes = a 15-minute mute. After the mute ends, more links can bring another mute. Our team
        reviews every report, and bad accounts can be suspended or banned.
      </p>
      {!user && (
        <p className="muted small chat-login-note">
          Joining to chat is free. <Link to="/login" className="text-link">Log in</Link> or <Link to="/register" className="text-link">join free</Link>.
        </p>
      )}
    </section>
  );
}
