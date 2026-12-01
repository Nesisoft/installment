import { type UseQueryResult, useQuery } from '@tanstack/react-query';
import { useApi } from '@installment/mobile-kit';
import type { LegalDocument, LegalDocumentId } from '@installment/api-types';

/**
 * The seller terms or the privacy policy. Served by the API so corrected
 * wording reaches the app without a release; public, so sign-up can link to
 * them before there is an account.
 */
export function useLegalDocument(document: LegalDocumentId): UseQueryResult<LegalDocument> {
  const api = useApi();
  return useQuery({
    queryKey: ['legal', document],
    queryFn: async () => (await api.get<LegalDocument>(`/storefront/legal/${document}`)).data,
    staleTime: 30 * 60_000,
  });
}
