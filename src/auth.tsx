import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, getToken, setToken } from './api';
import { reconnectSocketWithToken, syncSocket } from './socket';
import type { User } from './types';

interface AuthContextValue {
  user: User | null;
  token: string | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<User>;
  register: (data: { email: string; password: string; name: string; role: 'fan' | 'creator'; handle?: string; website?: string }) => Promise<User>;
  logout: () => void;
  refresh: () => Promise<void>;
  setUser: (user: User | null) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setTokenState] = useState<string | null>(() => getToken());
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    const t = getToken();
    if (!t) {
      setUser(null);
      setTokenState(null);
      return;
    }
    try {
      const res = await api<{ user: User }>('/api/auth/me');
      setUser(res.user);
      setTokenState(t);
    } catch {
      setToken(null);
      setUser(null);
      setTokenState(null);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      await refresh();
      if (active) setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [refresh]);

  useEffect(() => {
    // Connect even when logged out so guests still get live battle updates and chat.
    if (token) reconnectSocketWithToken(token);
    else syncSocket(null);
  }, [token]);

  const login = useCallback(async (email: string, password: string) => {
    const res = await api<{ token: string; user: User }>('/api/auth/login', { body: { email, password } });
    setToken(res.token);
    setTokenState(res.token);
    setUser(res.user);
    reconnectSocketWithToken(res.token);
    return res.user;
  }, []);

  const register = useCallback(
    async (data: { email: string; password: string; name: string; role: 'fan' | 'creator'; handle?: string; website?: string }) => {
      const res = await api<{ token: string; user: User }>('/api/auth/register', { body: data });
      setToken(res.token);
      setTokenState(res.token);
      setUser(res.user);
      reconnectSocketWithToken(res.token);
      return res.user;
    },
    [],
  );

  const logout = useCallback(() => {
    setToken(null);
    setTokenState(null);
    setUser(null);
    reconnectSocketWithToken(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ user, token, loading, login, register, logout, refresh, setUser }),
    [user, token, loading, login, register, logout, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
