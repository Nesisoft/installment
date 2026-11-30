import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiErrorMessage, useAuth } from '@installment/web-kit';
import type { TotpStatus } from '@installment/api-types';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  cn,
} from '@installment/ui';
import { ShieldCheck } from 'lucide-react';
import { PageHeader } from '../components/page-header';
import { ErrorState, LoadingState } from '../components/data-states';
import {
  useInvalidateTotpStatus,
  useReplaceRecoveryCodes,
  useStartTotpSetup,
  useTotpStatus,
} from '../lib/account-api';
import { formatDate } from '../lib/format';

/** Where the console sends anyone who must, or wants to, set up two-step sign-in. */
export const TWO_STEP_PATH = '/account/two-step';

/** Fewer than this many recovery codes left, and the page says to get a new set. */
const LOW_RECOVERY_CODES = 3;

/** `JBSWY3DPEHPK3PXP…` as `JBSW Y3DP EHPK 3PXP …`, which is easier to type into an app. */
const grouped = (secret: string) => secret.replace(/(.{4})/g, '$1 ').trim();

/** Six digits, allowing the space apps show between the two groups of three. */
const sixDigits = (value: string) => /^\d{6}$/.test(value.replace(/\s/g, ''));

/**
 * Your own two-step sign-in: set it up, see how many recovery codes are left,
 * get a new set.
 *
 * Also the only page someone the server requires it of can reach until it is
 * on — the API grants them no permissions before then, so the redirect here is
 * a courtesy, like the one to the change-password page.
 */
export function TwoStepPage() {
  const { session, acknowledgeRecoveryCodes } = useAuth();
  const navigate = useNavigate();
  const status = useTotpStatus();
  const invalidate = useInvalidateTotpStatus();
  const forced = session?.mustEnrollTotp === true;
  /** Recovery codes just issued: shown once, until the person says they have them. */
  const [issued, setIssued] = useState<{ codes: string[]; thenHome: boolean } | null>(null);

  // Arriving here is how the "you used a recovery code" notice is dealt with.
  useEffect(() => {
    if (session?.recoveryCodesLeft !== undefined) acknowledgeRecoveryCodes();
  }, [session?.recoveryCodesLeft, acknowledgeRecoveryCodes]);

  if (issued) {
    return (
      <div className="space-y-6">
        <PageHeader title="Two-step sign-in" />
        <RecoveryCodes
          codes={issued.codes}
          doneLabel={issued.thenHome ? 'Continue to the console' : 'Done'}
          onDone={() => {
            invalidate();
            setIssued(null);
            if (issued.thenHome) navigate('/', { replace: true });
          }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={forced ? 'Set up two-step sign-in' : 'Two-step sign-in'}
        description={
          forced
            ? 'Your account can approve sellers, issue refunds and manage staff, so it must ask for a code from your phone as well as your password. Set it up to continue.'
            : 'A code from an app on your phone, asked for after your password, so a password alone cannot get into your account.'
        }
      />
      {status.isLoading ? <LoadingState /> : null}
      {status.error ? (
        <ErrorState error={status.error} onRetry={() => void status.refetch()} />
      ) : null}
      {status.data && !status.data.available ? <Unavailable /> : null}
      {status.data?.available && status.data.enabled ? (
        <Enabled status={status.data} onIssued={(codes) => setIssued({ codes, thenHome: false })} />
      ) : null}
      {status.data?.available && !status.data.enabled ? (
        <SetUp onEnabled={(codes) => setIssued({ codes, thenHome: forced })} />
      ) : null}
    </div>
  );
}

function Unavailable() {
  return (
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle className="text-base">Not available yet</CardTitle>
        <CardDescription>
          Two-step sign-in has not been switched on for this console. Whoever runs the server turns
          it on by setting TOTP_ENCRYPTION_KEY.
        </CardDescription>
      </CardHeader>
    </Card>
  );
}

function SetUp({ onEnabled }: { onEnabled: (codes: string[]) => void }) {
  const { confirmTotpSetup } = useAuth();
  const start = useStartTotpSetup();
  const setup = start.data;
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onConfirm(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!sixDigits(code)) {
      setError('Enter the 6-digit code your app shows for Ejua.');
      return;
    }
    setBusy(true);
    try {
      const result = await confirmTotpSetup(code.replace(/\s/g, ''));
      onEnabled(result.recoveryCodes);
    } catch (err) {
      setError(apiErrorMessage(err, 'That code did not work. Try the one showing now.'));
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card className="max-w-xl">
        <CardHeader>
          <CardTitle className="text-base">1. Add Ejua to an authenticator app</CardTitle>
          <CardDescription>
            Google Authenticator, Microsoft Authenticator, Authy — any app that shows 6-digit codes.
            Install one on your phone first if you have none.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {setup ? (
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
              <img
                src={setup.qrCodeDataUrl}
                alt="QR code to scan with your authenticator app"
                width={176}
                height={176}
                className="size-44 shrink-0 rounded-md border border-border bg-white p-1"
              />
              <div className="min-w-0 space-y-2 text-sm">
                <p>In the app, add an account and scan this code.</p>
                <p className="text-muted-foreground">
                  Cannot scan it? Choose to enter a setup key instead, and type:
                </p>
                <code
                  aria-label="Setup key"
                  className="block rounded bg-muted px-2 py-1 font-mono tracking-wider [word-spacing:0.25em]"
                >
                  {grouped(setup.secret)}
                </code>
                <p className="text-xs text-muted-foreground">
                  Time-based. Showing it again gives a new key and QR code; use the latest.
                </p>
              </div>
            </div>
          ) : null}
          {start.error ? (
            <p className="text-sm text-destructive">{apiErrorMessage(start.error)}</p>
          ) : null}
          <Button
            variant={setup ? 'outline' : 'default'}
            size={setup ? 'sm' : 'default'}
            onClick={() => {
              setCode('');
              setError(null);
              start.mutate();
            }}
            disabled={start.isPending}
          >
            {start.isPending ? 'Preparing…' : setup ? 'Show a new QR code' : 'Show the QR code'}
          </Button>
        </CardContent>
      </Card>

      {setup ? (
        <Card className="max-w-xl">
          <CardHeader>
            <CardTitle className="text-base">2. Enter the code it shows</CardTitle>
            <CardDescription>
              This proves the app has it. Every other place you are signed in is then signed out.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={onConfirm} className="space-y-3">
              <div className="space-y-2">
                <Label htmlFor="setup-code">Code from the app</Label>
                <Input
                  id="setup-code"
                  className="w-40 font-mono text-lg tracking-widest"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="123 456"
                  maxLength={7}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  autoFocus
                />
              </div>
              {error ? <p className="text-sm text-destructive">{error}</p> : null}
              <Button type="submit" disabled={busy || !code.trim()}>
                {busy ? 'Checking…' : 'Turn on two-step sign-in'}
              </Button>
            </form>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

function Enabled({ status, onIssued }: { status: TotpStatus; onIssued: (c: string[]) => void }) {
  const replace = useReplaceRecoveryCodes();
  const [asking, setAsking] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const low = status.recoveryCodesLeft < LOW_RECOVERY_CODES;

  function onReplace(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!sixDigits(code)) {
      setError('Enter the 6-digit code your app shows for Ejua.');
      return;
    }
    replace.mutate(code.replace(/\s/g, ''), {
      onSuccess: (data) => {
        setAsking(false);
        setCode('');
        onIssued(data.recoveryCodes);
      },
      onError: (err) => {
        setError(apiErrorMessage(err, 'That code did not work. Try the one showing now.'));
        setCode('');
      },
    });
  }

  return (
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheck className="size-4 text-success" />
          Two-step sign-in is on
        </CardTitle>
        <CardDescription>
          {status.enabledAt ? `Since ${formatDate(status.enabledAt)}. ` : null}
          Every sign-in asks for a code from your authenticator app after your password.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <div className="space-y-1">
          <p className="font-medium">Recovery codes</p>
          <p className={cn(low ? 'text-destructive' : 'text-muted-foreground')}>
            {`${status.recoveryCodesLeft} left. Each signs you in once without your phone.`}
            {low ? ' Running low: get a new set.' : null}
          </p>
        </div>
        {asking ? (
          <form onSubmit={onReplace} className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="replace-code">Code from your app</Label>
              <Input
                id="replace-code"
                className="w-40 font-mono text-lg tracking-widest"
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="123 456"
                maxLength={7}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoFocus
              />
            </div>
            {error ? <p className="text-destructive">{error}</p> : null}
            <p className="text-muted-foreground">Your old recovery codes stop working.</p>
            <div className="flex gap-2">
              <Button type="submit" disabled={replace.isPending || !code.trim()}>
                {replace.isPending ? 'Checking…' : 'Get new recovery codes'}
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setAsking(false);
                  setError(null);
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <Button variant={low ? 'default' : 'outline'} onClick={() => setAsking(true)}>
            Get new recovery codes…
          </Button>
        )}
        <p className="text-muted-foreground">
          Lost your phone? Sign in with a recovery code, or ask another administrator to reset your
          two-step sign-in from Staff and roles.
        </p>
      </CardContent>
    </Card>
  );
}

function RecoveryCodes({
  codes,
  doneLabel,
  onDone,
}: {
  codes: string[];
  doneLabel: string;
  onDone: () => void;
}) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = codes.join('\n');

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      // No clipboard (an insecure origin, a refused permission): download still works.
    }
  }

  function download() {
    const body = `Ejua console recovery codes\n\n${text}\n\nEach code signs you in once, instead of a code from your authenticator app.\n`;
    const url = URL.createObjectURL(new Blob([body], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'ejua-recovery-codes.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  return (
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle className="text-base">Save your recovery codes</CardTitle>
        <CardDescription>
          If you lose your phone, each of these signs you in once instead of a code from the app.
          This is the only time they are shown. Keep them apart from your phone: in a password
          manager, or printed and put away.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <ol
          aria-label="Recovery codes"
          className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-md border border-border bg-muted/40 p-4 font-mono text-sm sm:grid-cols-4"
        >
          {codes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ol>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => void copy()}>
            {copied ? 'Copied' : 'Copy'}
          </Button>
          <Button variant="outline" size="sm" onClick={download}>
            Download as a file
          </Button>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={saved}
            onChange={(e) => setSaved(e.target.checked)}
          />
          I have saved these codes somewhere safe
        </label>
        <Button disabled={!saved} onClick={onDone}>
          {doneLabel}
        </Button>
      </CardContent>
    </Card>
  );
}
