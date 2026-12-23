import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError, getToken, setToken } from './api';
import { reconnectSocketWithToken, syncSocket } from './socket';
import type { User } from './types';

interface AuthContextValue {
  user: User | null;
  token: string | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<{ twoFactor: boolean; user?: User }>;
  verifyLogin: (email: string, code: string) => Promise<User>;
  register: (data: { email: string; password: string; name: string; role: 'fan' | 'creator'; birthdate: string; handle?: string; website?: string }) => Promise<User>;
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
    // Only a real "token is bad" answer logs the person out. A short network
    // blip or a server restart keeps the token for the next try.
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await api<{ user: User }>('/api/auth/me');
        setUser(res.user);
        setTokenState(t);
        return;
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          setToken(null);
          setUser(null);
          setTokenState(null);
          return;
        }
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 1200));
      }
    }
    // The server still did not answer. Keep the token, so the next load logs in again.
    setTokenState(t);
    setUser(null);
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
    const res = await api<{ token?: string; user?: User; twoFactor?: boolean }>('/api/auth/login', { body: { email, password } });
    // Owner accounts get a second step: a 6-digit code by e-mail.
    if (res.twoFactor || !res.token || !res.user) return { twoFactor: true };
    setToken(res.token);
    setTokenState(res.token);
    setUser(res.user);
    reconnectSocketWithToken(res.token);
    return { twoFactor: false, user: res.user };
  }, []);

  const verifyLogin = useCallback(async (email: string, code: string) => {
    const res = await api<{ token: string; user: User }>('/api/auth/login/verify', { body: { email, code } });
    setToken(res.token);
    setTokenState(res.token);
    setUser(res.user);
    reconnectSocketWithToken(res.token);
    return res.user;
  }, []);

  const register = useCallback(
    async (data: { email: string; password: string; name: string; role: 'fan' | 'creator'; birthdate: string; handle?: string; website?: string }) => {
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
    () => ({ user, token, loading, login, verifyLogin, register, logout, refresh, setUser }),
    [user, token, loading, login, verifyLogin, register, logout, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
