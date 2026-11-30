import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useApi } from '@installment/web-kit';
import type { TotpSetup, TotpStatus } from '@installment/api-types';

const STATUS_KEY = ['account', 'totp'] as const;

/** Your own two-step sign-in: available, on, required, recovery codes left. */
export function useTotpStatus() {
  const api = useApi();
  return useQuery({
    queryKey: STATUS_KEY,
    queryFn: async () => (await api.get<TotpStatus>('/auth/totp')).data,
  });
}

/** Starts (or restarts) set-up: a new secret and its QR code. */
export function useStartTotpSetup() {
  const api = useApi();
  return useMutation({
    mutationFn: async () => (await api.post<TotpSetup>('/auth/totp/setup')).data,
  });
}

/** A fresh set of recovery codes, for a code from the app. */
export function useReplaceRecoveryCodes() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (code: string) =>
      (await api.post<{ recoveryCodes: string[] }>('/auth/totp/recovery-codes', { code })).data,
    onSuccess: () => void qc.invalidateQueries({ queryKey: STATUS_KEY }),
  });
}

/** After set-up finishes, the status on screen is stale. */
export function useInvalidateTotpStatus() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: STATUS_KEY });
}
