import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { apiErrorMessage, useApi } from '@installment/mobile-kit';
import { openDocument, PopupBlockedError, type DocumentRequest } from '../lib/document-export';
import { Text } from './Text';
import { space } from '../theme/tokens';

/**
 * A link that fetches a receipt or statement and opens it (see
 * `lib/document-export`): a printable page in a new tab or the print dialog, or
 * a CSV to download or share. It carries its own busy and error state, so a
 * list of them needs no bookkeeping in the screen.
 */
export function DocumentLink({
  label,
  request,
  accessibilityLabel,
}: {
  label: string;
  request: DocumentRequest;
  accessibilityLabel?: string;
}): React.ReactElement {
  const api = useApi();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function open(): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await openDocument(api, request);
    } catch (err) {
      setError(
        err instanceof PopupBlockedError
          ? err.message
          : apiErrorMessage(err, 'We could not open that just now. Try again.'),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.wrap}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={accessibilityLabel ?? label}
        accessibilityState={{ busy }}
        onPress={() => void open()}
        hitSlop={8}
      >
        <Text variant="smallMedium" tone={busy ? 'muted' : 'accent'}>
          {busy ? 'Opening…' : label}
        </Text>
      </Pressable>
      {error ? (
        <Text variant="tiny" tone="accent" style={styles.error}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'flex-start' },
  error: { marginTop: space.xs },
});
