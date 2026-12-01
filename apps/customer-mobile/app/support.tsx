import React, { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { Card, Header, Icon, Loading, Screen, SectionLabel, Text } from '../src/components';
import { useSupportInfo } from '../src/features/storefront';
import { contactOptions } from '../src/lib/support';
import { color, radius, space } from '../src/theme/tokens';

/**
 * The questions a shopper paying over weeks actually asks, answered from how
 * the app works rather than how it might: every figure here is one the code
 * enforces (the 7-day return window is the orders table's default; the
 * reminder goes out the evening before a debit; a late fee is part of what the
 * plan screen shows as due).
 */
const FAQ: { q: string; a: string }[] = [
  {
    q: 'How does paying in instalments work?',
    a:
      'You pay a deposit at checkout and the rest in instalments on set dates. Checkout shows ' +
      'every date and amount before you commit, and My instalments shows them after.',
  },
  {
    q: 'How do I pay an instalment?',
    a:
      'Turn on automatic payment for a plan and each instalment is charged to your Mobile Money ' +
      'wallet or card on its due date. We text you the day before, so you can keep the wallet ' +
      'funded. You can also pay the next one yourself from My instalments.',
  },
  {
    q: 'What happens if I miss a payment?',
    a:
      "A late fee may be added, as your plan's terms set out, and the amount due always includes " +
      'it. We will remind you. While a payment is overdue you may not be able to buy on ' +
      'instalments.',
  },
  {
    q: 'Can I return an order?',
    a:
      "An order paid in full, yes: from the order's page, while it is on its way or within 7 days " +
      'of delivery unless the order says otherwise. The seller decides. If they accept, you are ' +
      'refunded the way you paid. For an order paid in instalments, contact us.',
  },
  {
    q: 'Why do you ask for my Ghana Card?',
    a: 'Ejua checks it to confirm who you are before you can pay in instalments.',
  },
];

/**
 * Help & support: how to reach Ejua, and the common questions.
 *
 * The contacts come from the API (`GET /storefront/support`), so a new number
 * reaches every installed app without a release, and only the channels the
 * deployment has set are shown. Reachable signed in or out — a shopper who
 * cannot sign in is exactly who needs it.
 */
export default function SupportScreen(): React.ReactElement {
  const support = useSupportInfo();
  const options = contactOptions(support.data);
  const [open, setOpen] = useState<number | null>(0);

  return (
    <Screen wide>
      <Header wide title="Help & support" back />
      <View style={styles.body}>
        <SectionLabel>Talk to us</SectionLabel>
        {support.isPending ? (
          <Loading />
        ) : options.length > 0 ? (
          <Card style={styles.contacts}>
            {options.map((o, i) => (
              <Pressable
                key={o.kind}
                accessibilityRole="link"
                accessibilityLabel={`${o.label}, ${o.detail}`}
                onPress={() => void Linking.openURL(o.url)}
                style={({ pressed }) => [
                  styles.contactRow,
                  i < options.length - 1 && styles.divider,
                  pressed && styles.pressed,
                ]}
              >
                <View style={styles.contactText}>
                  <Text variant="bodyMedium">{o.label}</Text>
                  <Text variant="small" tone="muted">
                    {o.detail}
                  </Text>
                </View>
                <Icon name="chevron-right" size={16} color={color.borderStrong} />
              </Pressable>
            ))}
            {support.data?.hours ? (
              <Text variant="tiny" tone="faint" style={styles.hours}>
                {support.data.hours}
              </Text>
            ) : null}
          </Card>
        ) : (
          <Card>
            <Text variant="small" tone="muted">
              Our support contacts are not published yet. For anything about a payment, My
              instalments shows what is due and lets you pay it.
            </Text>
          </Card>
        )}

        <SectionLabel style={styles.faqHead}>Common questions</SectionLabel>
        <Card style={styles.faq}>
          {FAQ.map((item, i) => {
            const expanded = open === i;
            return (
              <View key={item.q} style={i < FAQ.length - 1 ? styles.divider : undefined}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded }}
                  onPress={() => setOpen(expanded ? null : i)}
                  style={({ pressed }) => [styles.question, pressed && styles.pressed]}
                >
                  <Text variant="bodyMedium" style={styles.questionText}>
                    {item.q}
                  </Text>
                  <Icon name={expanded ? 'minus' : 'plus'} size={16} color={color.borderStrong} />
                </Pressable>
                {expanded ? (
                  <Text variant="small" tone="muted" style={styles.answer}>
                    {item.a}
                  </Text>
                ) : null}
              </View>
            );
          })}
        </Card>

        {/* Here as well as under Account: Help is reachable signed out. */}
        <View style={styles.legal}>
          <Pressable accessibilityRole="link" onPress={() => router.push('/terms')} hitSlop={8}>
            <Text variant="smallMedium" tone="accent">
              Terms
            </Text>
          </Pressable>
          <Pressable accessibilityRole="link" onPress={() => router.push('/privacy')} hitSlop={8}>
            <Text variant="smallMedium" tone="accent">
              Privacy policy
            </Text>
          </Pressable>
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { padding: space.lg, gap: space.md },
  contacts: { paddingVertical: 0 },
  contactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
  },
  contactText: { flex: 1, gap: 2 },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  pressed: { opacity: 0.7 },
  hours: { paddingBottom: space.md },
  faqHead: { marginTop: space.lg },
  faq: { paddingVertical: 0 },
  question: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
    borderRadius: radius.sm,
  },
  questionText: { flex: 1 },
  answer: { paddingBottom: space.md },
  legal: { flexDirection: 'row', gap: space.xl, marginTop: space.lg },
});
