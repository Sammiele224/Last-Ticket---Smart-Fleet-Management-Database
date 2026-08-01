import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { apiRequest } from './api';

interface User {
  user_id: number;
  username: string;
  email: string;
  role: string;
  scope: {
    driver_id?: number | null;
    mechanic_id?: number | null;
    depot_id?: number | null;
    workshop_id?: number | null;
  };
}

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  login: (identifier: string, password: string, rememberMe?: boolean) => Promise<User>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const bootstrap = async () => {
      const token = localStorage.getItem('access_token');
      if (!token) {
        setLoading(false);
        return;
      }
      try {
        const me = await apiRequest('/api/me');
        setUser(me);
      } catch {
        try {
          await apiRequest('/api/auth/refresh-token', { method: 'POST' });
          const me = await apiRequest('/api/me');
          setUser(me);
        } catch {
          localStorage.removeItem('access_token');
          setUser(null);
        }
      } finally {
        setLoading(false);
      }
    };

    bootstrap();
  }, []);

  const login = async (identifier: string, password: string, rememberMe = false) => {
    const response = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, password, remember_me: rememberMe }),
    });
    localStorage.setItem('access_token', response.access_token);
    setUser(response.user);
    return response.user;
  };

  const logout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    localStorage.removeItem('access_token');
    setUser(null);
  };

  const refresh = async () => {
    const response = await apiRequest('/api/auth/refresh-token', { method: 'POST' });
    localStorage.setItem('access_token', response.access_token);
    setUser(response.user);
  };

  const value = useMemo(() => ({ user, loading, login, logout, refresh }), [user, loading]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
