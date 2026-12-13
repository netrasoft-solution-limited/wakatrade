import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError } from '../lib/api';

export type Role = 'CUSTOMER' | 'MERCHANT' | 'ADMIN' | 'SUPPORT';

export type MerchantStatus = 'PENDING_VERIFICATION' | 'APPROVED' | 'SUSPENDED' | 'REJECTED';

export type User = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  phoneVerified: boolean;
  emailVerified: boolean;
  roles: Role[];
  merchants: {id: string;slug: string;name: string;role: 'OWNER' | 'STAFF';status: MerchantStatus;suspensionReason?: string | null;}[];
  /** How this session started. Seller Centre and admin need `password` (staff sign-in). */
  sessionMethod?: 'whatsapp_link' | 'sms_otp' | 'email_code' | 'password';
};

type Auth = {
  /** undefined while the first check is in flight; null when signed out. */
  user: User | null | undefined;
  refresh: () => Promise<User | null>;
  /** Called after a sign-in endpoint set the session cookie. */
  signedIn: (user: User) => void;
  logout: () => Promise<void>;
  hasRole: (role: Role) => boolean;
};

const Ctx = createContext<Auth | null>(null);

/** The session lives in an httpOnly cookie set by the API; this only mirrors who it belongs to. */
export function AuthProvider({ children }: {children: ReactNode;}) {
  const [user, setUser] = useState<User | null | undefined>(undefined);

  const refresh = useCallback(async () => {
    try {
      // /auth/me returns the profile itself (sign-in endpoints wrap it as { user }).
      const me = await api<User>('/auth/me');
      setUser(me);
      return me;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setUser(null);
        return null;
      }
      // Network or server trouble: treat as signed out but keep trying on the next action.
      setUser(null);
      return null;
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const value = useMemo<Auth>(
    () => ({
      user,
      refresh,
      signedIn: setUser,
      logout: async () => {
        await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
        setUser(null);
      },
      hasRole: (role) => !!user?.roles.includes(role)
    }),
    [user, refresh]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): Auth {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth must be used inside AuthProvider');
  return c;
}
