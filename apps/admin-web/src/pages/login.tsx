import { useState, type FormEvent } from 'react';
import { useAuth, apiErrorMessage, apiErrorStatus } from '@installment/web-kit';
import { isTotpChallenge, loginSchema, type TotpChallenge } from '@installment/api-types';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from '@installment/ui';
import { ShieldAlert } from 'lucide-react';

export function LoginPage() {
  const { loginWithPassword, completeTotpLogin } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Set once the password was right and the account wants a code as well. */
  const [challenge, setChallenge] = useState<TotpChallenge | null>(null);
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(false);

  function startOver(message: string | null = null) {
    setChallenge(null);
    setCode('');
    setRecovery(false);
    setError(message);
  }

  async function onSubmitCode(e: FormEvent) {
    e.preventDefault();
    if (!challenge) return;
    setError(null);
    const value = code.trim();
    if (!recovery && !/^\d{6}$/.test(value.replace(/\s/g, ''))) {
      setError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    if (recovery && value.replace(/[\s-]/g, '').length !== 8) {
      setError('A recovery code has 8 letters and digits, like abcd-ef23.');
      return;
    }
    setBusy(true);
    try {
      await completeTotpLogin(challenge.challengeToken, value);
    } catch (err) {
      // The ticket ran out (five minutes), or the password was changed meanwhile.
      if (apiErrorStatus(err) === 401) startOver('That took too long. Sign in again.');
      else setError(apiErrorMessage(err, 'That code did not work.'));
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Enter your email and password');
      return;
    }
    setBusy(true);
    try {
      const result = await loginWithPassword(parsed.data);
      if (isTotpChallenge(result)) {
        setChallenge(result);
        setPassword('');
      }
    } catch (err) {
      setError(apiErrorMessage(err, 'Invalid email or password.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-screen place-items-center bg-background px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-2 text-center">
          <span className="grid size-12 place-items-center rounded-xl bg-primary text-primary-foreground">
            <ShieldAlert className="size-6" />
          </span>
          <h1 className="text-xl font-semibold text-foreground">Admin Console</h1>
          <p className="text-sm text-muted-foreground">Operations & risk back office.</p>
        </div>

        {challenge ? (
          <Card>
            <CardHeader>
              <CardTitle>Two-step sign-in</CardTitle>
              <CardDescription>
                {recovery
                  ? 'Enter one of the recovery codes you saved. Each works once.'
                  : 'Enter the 6-digit code your authenticator app shows for Ejua.'}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={onSubmitCode} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="code">{recovery ? 'Recovery code' : 'Code'}</Label>
                  <Input
                    id="code"
                    key={recovery ? 'recovery' : 'totp'}
                    className="font-mono text-lg tracking-widest"
                    {...(recovery
                      ? { autoComplete: 'off', placeholder: 'abcd-ef23', maxLength: 20 }
                      : {
                          inputMode: 'numeric' as const,
                          autoComplete: 'one-time-code',
                          placeholder: '123 456',
                          maxLength: 7,
                        })}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    autoFocus
                  />
                </div>
                {error ? <p className="text-sm text-destructive">{error}</p> : null}
                <Button type="submit" className="w-full" disabled={busy || !code.trim()}>
                  {busy ? 'Checking…' : 'Sign in'}
                </Button>
                <div className="flex flex-wrap justify-between gap-2 text-sm">
                  <button
                    type="button"
                    className="text-primary underline-offset-4 hover:underline"
                    onClick={() => {
                      setRecovery((v) => !v);
                      setCode('');
                      setError(null);
                    }}
                  >
                    {recovery ? 'Use the app instead' : 'Use a recovery code'}
                  </button>
                  <button
                    type="button"
                    className="text-muted-foreground underline-offset-4 hover:underline"
                    onClick={() => startOver()}
                  >
                    Start again
                  </button>
                </div>
              </form>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>Staff sign in</CardTitle>
              <CardDescription>Authorized operators only.</CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={onSubmit} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="email">Email</Label>
                  <Input
                    id="email"
                    type="email"
                    autoComplete="username"
                    placeholder="you@nesisoft.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoFocus
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="password">Password</Label>
                  <Input
                    id="password"
                    type="password"
                    autoComplete="current-password"
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
                {error ? <p className="text-sm text-destructive">{error}</p> : null}
                <Button type="submit" className="w-full" disabled={busy}>
                  {busy ? 'Signing in…' : 'Sign in'}
                </Button>
              </form>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
