import React from 'react';
import { LegalDocumentScreen } from '../src/components';

/** Ejua's terms for shoppers. Public: signup links here before there is an account. */
export default function TermsScreen(): React.ReactElement {
  return (
    <LegalDocumentScreen
      document="shopper-terms"
      title="Terms"
      related={{ label: 'Privacy policy', href: '/privacy' }}
    />
  );
}
