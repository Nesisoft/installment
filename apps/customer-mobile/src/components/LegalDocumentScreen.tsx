import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useLegalDocument } from '../features/storefront';
import type { LegalBlock, LegalDocumentId } from '../features/types';
import { longDate } from '../lib/dates';
import { color, radius, space } from '../theme/tokens';
import { Card } from './Card';
import { ErrorState, Header, Loading, Screen } from './Screen';
import { Text } from './Text';

export interface LegalDocumentScreenProps {
  document: LegalDocumentId;
  /** The header, before the document has loaded. */
  title: string;
  /** The other document, linked at the foot: Terms ↔ Privacy. */
  related: { label: string; href: Href };
}

/**
 * One of Ejua's legal documents, as the API serves it.
 *
 * The wording is not in the app: `GET /storefront/legal/:document` serves it,
 * so a corrected clause reaches every installed app without a release. While a
 * lawyer has yet to check it, the API marks it a draft and this says so above
 * the text rather than presenting unchecked wording as final.
 */
export function LegalDocumentScreen({
  document,
  title,
  related,
}: LegalDocumentScreenProps): React.ReactElement {
  const doc = useLegalDocument(document);

  if (doc.isPending) {
    return (
      <Screen wide>
        <Header wide title={title} back />
        <Loading />
      </Screen>
    );
  }

  if (doc.isError) {
    return (
      <Screen wide>
        <Header wide title={title} back />
        <ErrorState
          message={`We couldn't load the ${title.toLowerCase()}.`}
          onRetry={() => void doc.refetch()}
        />
      </Screen>
    );
  }

  const d = doc.data;
  return (
    <Screen wide>
      <Header wide title={d.title} back />
      <View style={styles.body}>
        {d.status === 'draft' ? (
          <Card style={styles.draft}>
            <Text variant="smallMedium" tone="warn">
              Draft
            </Text>
            <Text variant="small" tone="soft" selectable>
              This wording is still being checked and may change before it is final. It describes
              how Ejua works today.
            </Text>
          </Card>
        ) : null}

        <Text variant="tiny" tone="faint">
          {d.status === 'in_force' && d.effective_date
            ? `In force from ${longDate(d.effective_date)}`
            : `Last updated ${longDate(d.updated)}`}
        </Text>

        <Text variant="body" tone="soft" selectable>
          {d.summary}
        </Text>

        {d.sections.map((section, i) => (
          <View key={section.heading} style={styles.section}>
            <Text variant="h3" accessibilityRole="header" selectable>
              {`${i + 1}. ${section.heading}`}
            </Text>
            {section.blocks.map((block, j) => (
              <Block key={j} block={block} />
            ))}
          </View>
        ))}

        <Pressable
          accessibilityRole="link"
          onPress={() => router.push(related.href)}
          hitSlop={8}
          style={styles.related}
        >
          <Text variant="smallMedium" tone="accent">
            {`${related.label} ›`}
          </Text>
        </Pressable>
      </View>
    </Screen>
  );
}

function Block({ block }: { block: LegalBlock }): React.ReactElement {
  if (block.kind === 'p') {
    return (
      <Text variant="body" selectable>
        {block.text}
      </Text>
    );
  }
  return (
    <View style={styles.list}>
      {block.items.map((item) => (
        <View key={item} style={styles.item}>
          <Text variant="body" tone="muted">
            •
          </Text>
          <Text variant="body" selectable style={styles.itemText}>
            {item}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { padding: space.lg, gap: space.md, maxWidth: 760 },
  draft: { backgroundColor: color.warnTint, borderColor: color.warnTint, gap: 4 },
  section: { gap: space.sm, marginTop: space.md },
  list: { gap: space.xs },
  item: { flexDirection: 'row', gap: space.sm },
  itemText: { flex: 1 },
  related: { marginTop: space.lg, paddingVertical: space.sm, borderRadius: radius.sm },
});
