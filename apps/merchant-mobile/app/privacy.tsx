import React from 'react';
import { LegalDocumentScreen } from '../src/components';

/**
 * Ejua's privacy policy, the same one the shop app shows. Public, and on the
 * web at the seller site's `/privacy`.
 */
export default function PrivacyScreen(): React.ReactElement {
  return (
    <LegalDocumentScreen
      document="privacy"
      title="Privacy policy"
      related={{ label: 'Seller terms', href: '/terms' }}
    />
  );
}
