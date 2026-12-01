import React, { useCallback, useEffect } from 'react';
import { Platform, View } from 'react-native';
import { enableScreens } from 'react-native-screens';
import { StatusBar } from 'expo-status-bar';
import { Stack, router, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import { QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { AuthProvider, createQueryClient, useAuth } from '@installment/mobile-kit';
import { fontMap } from '../src/theme/fonts';
import { color } from '../src/theme/tokens';
import { API_BASE_URL } from '../src/lib/config';
import { sessionStore } from '../src/lib/session-store';
import { usePushRegistration } from '../src/lib/push';
import { useLayout } from '../src/lib/layout';
import { WideNav } from '../src/components/WideNav';

// The splash stays up until fonts are loaded and the session has been read off
// the keystore, so the first frame is the right screen rather than a flash of
// onboarding at a customer who is already signed in.
void SplashScreen.preventAutoHideAsync();

// In a browser `react-native-screens` is off by default, so the tab and stack
// navigators leave screens the shopper has moved away from in the page, merely
// painted over. They stay reachable by keyboard and read out by screen
// readers, and the home screen was still "visible" under Browse. On, an
// inactive screen is `display: none` and `hidden`. On a phone it is already on.
if (Platform.OS === 'web') enableScreens(true);

const queryClient = createQueryClient();

export default function RootLayout(): React.ReactElement | null {
  const [fontsLoaded, fontError] = useFonts(fontMap);

  const handleSignedOut = useCallback(() => {
    // A refresh that cannot be recovered ends the session. Clear the cache too:
    // the next customer to sign in on this handset must not see the last one's
    // orders while their own load.
    queryClient.clear();
    router.replace('/onboarding');
  }, []);

  // A missing font file must not leave the app on a splash screen forever;
  // React Native falls back to the system face, which is ugly but usable.
  const ready = fontsLoaded || Boolean(fontError);

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: color.canvas }}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <AuthProvider baseURL={API_BASE_URL} store={sessionStore} onSignedOut={handleSignedOut}>
            <StatusBar style="auto" />
            {ready ? <Routes /> : null}
          </AuthProvider>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/**
 * The stack, plus the one redirect rule.
 *
 * Browsing is deliberately open: a shopper can see the catalogue, a product and
 * its instalment terms before signing in, because asking for a phone number
 * before showing anything is how a marketplace loses first-time visitors.
 * Sign-in is required only where the customer's own data starts — cart,
 * checkout, orders, instalments, account.
 */
const PROTECTED = [
  'cart',
  'checkout',
  'orders',
  'plans',
  'wallet',
  'account',
  'confirmation',
  'returns',
  'reviews',
  'addresses',
  'saved',
  'profile',
];

function Routes(): React.ReactElement | null {
  const { ready, signedIn } = useAuth();
  const segments = useSegments();
  const { wide } = useLayout();

  // Inside the provider, so it has the authenticated client, and once for the
  // whole app rather than per screen.
  usePushRegistration();

  useEffect(() => {
    if (!ready) return;
    void SplashScreen.hideAsync();
  }, [ready]);

  useEffect(() => {
    if (!ready || signedIn) return;
    const current = segments[segments.length - 1] ?? '';
    const group = segments.find((s) => PROTECTED.includes(s));
    if (group || PROTECTED.includes(current)) {
      router.replace('/onboarding');
    }
  }, [ready, signedIn, segments]);

  if (!ready) return null;

  // On a wide window the tab bar is hidden and this bar takes its place, above
  // every screen, so a product or an order keeps the way back to everything.
  return (
    <View style={{ flex: 1 }}>
      {/* Not over sign-in, which carries its own wordmark and a way back to browsing. */}
      {wide && segments[0] !== 'onboarding' ? <WideNav /> : null}
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: color.canvas },
          animation: 'slide_from_right',
        }}
      >
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="onboarding" options={{ animation: 'fade' }} />
        <Stack.Screen name="search" options={{ animation: 'fade' }} />
        <Stack.Screen name="product/[id]" />
        <Stack.Screen name="store/[slug]" />
        <Stack.Screen name="checkout" />
        <Stack.Screen name="confirmation/[orderId]" options={{ animation: 'fade' }} />
        <Stack.Screen name="orders/[id]" />
        <Stack.Screen name="plans/index" />
        <Stack.Screen name="addresses/index" />
        <Stack.Screen name="addresses/edit" />
        <Stack.Screen name="saved" />
        <Stack.Screen name="profile" />
        <Stack.Screen name="returns/index" />
        <Stack.Screen name="returns/new" />
        <Stack.Screen name="reviews/index" />
        {/* A single task over the pending list, not a place in the navigation —
          which is why it is dismissed with an X rather than a back chevron. */}
        <Stack.Screen name="reviews/new" options={{ presentation: 'modal' }} />
        <Stack.Screen name="wallet" />
        <Stack.Screen name="support" />
        <Stack.Screen name="terms" />
        <Stack.Screen name="privacy" />
        <Stack.Screen name="payment-complete" options={{ animation: 'fade' }} />
      </Stack>
    </View>
  );
}
