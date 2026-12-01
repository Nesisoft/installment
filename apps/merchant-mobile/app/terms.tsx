import React from 'react';
import { LegalDocumentScreen } from '../src/components';

/** Ejua's terms for sellers. Public: sign-up links here before there is an account. */
export default function SellerTermsScreen(): React.ReactElement {
  return (
    <LegalDocumentScreen
      document="seller-terms"
      title="Seller terms"
      related={{ label: 'Privacy policy', href: '/privacy' }}
    />
  );
}
