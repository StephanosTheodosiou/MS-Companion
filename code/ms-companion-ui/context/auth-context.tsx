import { createContext, use, useCallback, useEffect, useState, type ReactNode } from 'react';

import type { LoginRequest, RegisterRequest, Session, User } from '@/types/auth';
import {
  api,
  ApiError,
  canRefresh,
  isExpired,
  refreshSession,
  setUnauthorizedHandler,
} from '@/utils/apiClient';
import { authApi } from '@/utils/authApi';
import { clearSession, getSession, saveSession } from '@/utils/authStorage';
import { closeUserDatabase, openUserDatabase } from '@/utils/localDatabase';

export type AuthStatus = 'loading' | 'signedIn' | 'signedOut';

type AuthContextValue = {
  /** `loading` only while the stored session is read at launch (the splash screen is still up). */
  status: AuthStatus;
  user: User | null;
  /** Throws `ApiError` (401 = wrong email or password). */
  signIn: (request: LoginRequest) => Promise<void>;
  /** Throws `ApiError` (409 = email already registered, 400 = field errors). */
  signUp: (request: RegisterRequest) => Promise<void>;
  signOut: () => Promise<void>;
};

type AuthState = Pick<AuthContextValue, 'status' | 'user'>;

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading', user: null });

  const endSession = useCallback(async () => {
    await clearSession();
    const closing = closeUserDatabase();
    setState({ status: 'signedOut', user: null });
    await closing;
  }, []);

  const signOut = useCallback(async () => {
    const session = await getSession();
    if (session && !isExpired(session.expiresAt)) {
      api
        .post('/api/auth/logout', undefined, {
          auth: false,
          headers: { Authorization: `Bearer ${session.token}` },
        })
        .catch(() => {});
    }
    await endSession();
  }, [endSession]);

  useEffect(() => {
    let active = true;

    async function restore() {
      let session = await getSession();
      if (!active) return;

      if (session && isExpired(session.expiresAt) && canRefresh(session)) {
        session = await refreshSession().catch(() => session);
        if (!active) return;
      }

      if (!session || (isExpired(session.expiresAt) && !canRefresh(session))) {
        if (session) await clearSession();
        setState({ status: 'signedOut', user: null });
        return;
      }

      openUserDatabase(session.user.id);
      setState({ status: 'signedIn', user: session.user });

      try {
        const user = await authApi.me();
        const current = await getSession();
        if (!active || current?.user.id !== session.user.id) return; // signed out meanwhile
        await saveSession({ ...current, user });
        setState({ status: 'signedIn', user });
      } catch (error) {
        // 401 is handled by the unauthorized handler below. 404 = the account no longer exists.
        // Anything else (offline, server down) keeps the stored session.
        if (active && error instanceof ApiError && error.status === 404) {
          await endSession();
        }
      }
    }

    void restore();
    return () => {
      active = false;
    };
  }, [endSession]);

  useEffect(() => {
    setUnauthorizedHandler(() => void endSession());
    return () => setUnauthorizedHandler(undefined);
  }, [endSession]);

  async function startSession(session: Session) {
    await saveSession(session);
    openUserDatabase(session.user.id);
    setState({ status: 'signedIn', user: session.user });
  }

  const value: AuthContextValue = {
    ...state,
    signIn: async (request) => startSession(await authApi.login(request)),
    signUp: async (request) => startSession(await authApi.register(request)),
    signOut,
  };

  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthContextValue {
  const context = use(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used inside <AuthProvider> (see app/_layout.tsx).');
  }
  return context;
}
