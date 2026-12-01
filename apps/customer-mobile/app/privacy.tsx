import React from 'react';
import { LegalDocumentScreen } from '../src/components';

/**
 * Ejua's privacy policy. Public, and on the web at the shop site's `/privacy`,
 * which is the address the app stores ask for.
 */
export default function PrivacyScreen(): React.ReactElement {
  return (
    <LegalDocumentScreen
      document="privacy"
      title="Privacy policy"
      related={{ label: 'Terms', href: '/terms' }}
    />
  );
}
