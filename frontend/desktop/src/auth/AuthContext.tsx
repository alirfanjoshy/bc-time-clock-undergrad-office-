import { createContext, PropsWithChildren, useContext, useMemo, useState, useEffect } from 'react';
import * as authApi from '../api/auth';
import { AuthResponse, User } from '../types/api';

type AuthContextValue = {
  user: User | null;
  accessToken: string | null;
  isSigningIn: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  register: (input: Parameters<typeof authApi.register>[0]) => Promise<void>;
  signOut: () => void;
};

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: PropsWithChildren) {
  // Keep the short-lived access session across same-tab QR navigation. Never persist refresh tokens.
  const [session, setSession] = useState<AuthResponse | null>(() => {
    try {
      const stored = JSON.parse(sessionStorage.getItem('bc-access-session') ?? 'null');
      if (!stored?.accessToken || !stored?.user) return null;
      const encoded = stored.accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const payload = JSON.parse(atob(encoded));
      return payload.exp * 1000 > Date.now() ? { ...stored, refreshToken: '' } : null;
    } catch { return null; }
  });
  useEffect(() => {
    if (session) sessionStorage.setItem('bc-access-session', JSON.stringify({ accessToken: session.accessToken, user: session.user }));
    else sessionStorage.removeItem('bc-access-session');
  }, [session]);
  const [isSigningIn, setIsSigningIn] = useState(false);

  const value = useMemo<AuthContextValue>(
    () => ({
      user: session?.user ?? null,
      accessToken: session?.accessToken ?? null,
      isSigningIn,
      async signIn(email, password) {
        setIsSigningIn(true);
        try {
          setSession(await authApi.login(email, password));
        } finally {
          setIsSigningIn(false);
        }
      },
      async register(input) {
        setIsSigningIn(true);
        try {
          setSession(await authApi.register(input));
        } finally {
          setIsSigningIn(false);
        }
      },
      signOut() {
        setSession(null);
      },
    }),
    [isSigningIn, session],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error('useAuth must be used inside AuthProvider');
  }

  return context;
}
