import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import type { AxiosInstance } from 'axios';
import {
  isTotpChallenge,
  type AuthResult,
  type ChangePasswordInput,
  type LoginInput,
  type OtpStartResult,
  type PasswordLoginResult,
  type Permission,
  type MerchantSignupCompleteInput,
  type SignupCompleteInput,
  type TotpConfirmResult,
  type UserType,
} from '@installment/api-types';
import { createApiClient } from './api-client';
import { createSessionStore, type Session } from './token-store';

export interface AuthContextValue {
  api: AxiosInstance;
  session: Session | null;
  isAuthenticated: boolean;
  userType: UserType | null;
  permissions: Permission[];
  hasPermission: (permission: Permission) => boolean;
  hasAnyPermission: (permissions: Permission[]) => boolean;
  /**
   * Signs in with a password. For an account with two-step sign-in on, answers
   * the challenge instead and stores nothing: finish with `completeTotpLogin`.
   */
  loginWithPassword: (input: LoginInput) => Promise<PasswordLoginResult>;
  /** Two-step sign-in's second step: the challenge ticket and a code. Stores the session. */
  completeTotpLogin: (challengeToken: string, code: string) => Promise<AuthResult>;
  /**
   * Finishes setting up two-step sign-in. The answer carries the recovery
   * codes, and a fresh session — stored here — since every other one has ended.
   */
  confirmTotpSetup: (code: string) => Promise<TotpConfirmResult>;
  /** Drops the "you signed in with a recovery code" notice from the session. */
  acknowledgeRecoveryCodes: () => void;
  /**
   * Replaces the signed-in user's password. The answer is a fresh session for
   * this device, stored here; every other session for the account ends.
   */
  changePassword: (input: ChangePasswordInput) => Promise<AuthResult>;
  startOtp: (phone: string) => Promise<OtpStartResult>;
  verifyOtp: (phone: string, code: string) => Promise<AuthResult>;
  /** Self-signup step 1: sends a code without creating anything. */
  startSignup: (phone: string) => Promise<OtpStartResult>;
  /**
   * Self-signup step 2: proves the code and returns a short-lived ticket. Still
   * creates nothing — this is what lets the app confirm the phone before asking
   * anyone to fill in a registration form.
   */
  verifySignupCode: (phone: string, code: string) => Promise<{ signupToken: string }>;
  /** Self-signup step 3: ticket + profile creates the account and signs in. */
  completeSignup: (input: SignupCompleteInput) => Promise<AuthResult>;
  // Merchant self-signup: the same three steps against the merchant routes.
  // Separate methods rather than a parameter, because the two flows have
  // separate OTP keyspaces and separately scoped tickets on the server — a
  // shared method taking a "which kind" flag would invite crossing them.
  startMerchantSignup: (phone: string) => Promise<OtpStartResult>;
  verifyMerchantSignupCode: (phone: string, code: string) => Promise<{ signupToken: string }>;
  /** Creates the merchant, its login and its shopfront, and signs them in. */
  completeMerchantSignup: (input: MerchantSignupCompleteInput) => Promise<AuthResult>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function toSession(result: AuthResult): Session {
  return {
    accessToken: result.tokens.accessToken,
    refreshToken: result.tokens.refreshToken,
    userId: result.userId,
    userType: result.userType,
    permissions: result.permissions,
    mustChangePassword: result.mustChangePassword,
    mustEnrollTotp: result.mustEnrollTotp,
    ...(result.recoveryCodesLeft === undefined
      ? {}
      : { recoveryCodesLeft: result.recoveryCodesLeft }),
  };
}

export interface AuthProviderProps {
  baseURL: string;
  storageKey: string;
  children: ReactNode;
}

export function AuthProvider({ baseURL, storageKey, children }: AuthProviderProps) {
  const store = useMemo(() => createSessionStore(storageKey), [storageKey]);
  const api = useMemo(
    () =>
      createApiClient({
        baseURL,
        store,
        onAuthError: () => store.clear(),
        onTotpEnrollmentRequired: () => {
          const current = store.get();
          if (current && !current.mustEnrollTotp) store.set({ ...current, mustEnrollTotp: true });
        },
      }),
    [baseURL, store],
  );

  const session = useSyncExternalStore(store.subscribe, store.get, store.get);

  const value = useMemo<AuthContextValue>(
    () => ({
      api,
      session,
      isAuthenticated: session !== null,
      userType: session?.userType ?? null,
      permissions: session?.permissions ?? [],
      hasPermission: (permission) => session?.permissions.includes(permission) ?? false,
      hasAnyPermission: (permissions) =>
        permissions.some((p) => session?.permissions.includes(p) ?? false),
      async loginWithPassword(input) {
        const { data } = await api.post<PasswordLoginResult>('/auth/login', input);
        if (!isTotpChallenge(data)) store.set(toSession(data));
        return data;
      },
      async completeTotpLogin(challengeToken, code) {
        const { data } = await api.post<AuthResult>('/auth/login/totp', { challengeToken, code });
        store.set(toSession(data));
        return data;
      },
      async confirmTotpSetup(code) {
        const { data } = await api.post<TotpConfirmResult>('/auth/totp/confirm', { code });
        store.set(toSession(data));
        return data;
      },
      acknowledgeRecoveryCodes() {
        const current = store.get();
        if (current?.recoveryCodesLeft === undefined) return;
        const { recoveryCodesLeft: _dropped, ...rest } = current;
        store.set(rest);
      },
      async changePassword(input) {
        const { data } = await api.post<AuthResult>('/auth/password', input);
        store.set(toSession(data));
        return data;
      },
      async startOtp(phone) {
        const { data } = await api.post<OtpStartResult>('/auth/customer/otp/start', { phone });
        return data;
      },
      async verifyOtp(phone, code) {
        const { data } = await api.post<AuthResult>('/auth/customer/otp/verify', { phone, code });
        store.set(toSession(data));
        return data;
      },
      async startSignup(phone) {
        const { data } = await api.post<OtpStartResult>('/auth/customer/signup/start', { phone });
        return data;
      },
      async verifySignupCode(phone, code) {
        const { data } = await api.post<{ signupToken: string }>(
          '/auth/customer/signup/verify-code',
          { phone, code },
        );
        return data;
      },
      async completeSignup(input) {
        const { data } = await api.post<AuthResult>('/auth/customer/signup/complete', input);
        store.set(toSession(data));
        return data;
      },
      async startMerchantSignup(phone) {
        const { data } = await api.post<OtpStartResult>('/auth/merchant/signup/start', { phone });
        return data;
      },
      async verifyMerchantSignupCode(phone, code) {
        const { data } = await api.post<{ signupToken: string }>(
          '/auth/merchant/signup/verify-code',
          { phone, code },
        );
        return data;
      },
      async completeMerchantSignup(input) {
        const { data } = await api.post<AuthResult>('/auth/merchant/signup/complete', input);
        store.set(toSession(data));
        return data;
      },
      logout() {
        store.clear();
      },
    }),
    [api, session, store],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within <AuthProvider>');
  return ctx;
}

export function useApi(): AxiosInstance {
  return useAuth().api;
}
