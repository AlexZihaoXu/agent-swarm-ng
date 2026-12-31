import { useId, useState, type FormEvent } from 'react';
import { api } from '@/api/client';
import { Button } from '@/components/ui/button';
import { useSignedIn } from '@/lib/auth';
import { Select } from '@/components/ui/select';
import { NotificationSettings } from '@/components/notification-settings';
import { settingsAbout, settingsFlat, settingsHead, settingsHeadText, settingsHint, settingsInput } from '@/lib/styles';

const PASSWORD_MIN = 8;

/**
 * Settings → Account: who is signed in, time zone, notifications, change the password (signs out other browsers),
 * sign out.
 */
export function AccountSettings() {
  const id = useId();
  const { name, signOut } = useSignedIn();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function change(event: FormEvent) {
    event.preventDefault();
    if (password.length < PASSWORD_MIN) return setMessage(`Use at least ${PASSWORD_MIN} characters.`);
    if (password !== confirm) return setMessage('The two new passwords differ.');
    setBusy(true);
    setMessage('');
    try {
      const { data, error } = await api.POST('/api/auth/password', { body: { current, password } });
      if (!data) return setMessage((error as { message?: string } | undefined)?.message ?? 'Could not change it.');
      setCurrent('');
      setPassword('');
      setConfirm('');
      setMessage('Changed. Other browsers are signed out.');
    } catch {
      setMessage('Could not reach the dashboard.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="account" aria-labelledby={`${id}-title`} className="space-y-4">
      <div className={settingsHead}>
        <div className={settingsHeadText}>
          <h3 id={`${id}-title`} className="text-lg font-semibold">
            Account
          </h3>
          <p className={settingsAbout}>
            Signed in as <b className="text-foreground">{name}</b>.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 sm:min-h-0"
          onClick={() => void signOut()}
        >
          Sign out
        </Button>
      </div>
      <TimeZoneCard />
      <NotificationSettings />
      <form className={`${settingsFlat} space-y-3`} onSubmit={change} aria-labelledby={`${id}-change`}>
        <h4 id={`${id}-change`} className="text-sm font-semibold">
          Change password
        </h4>
        {/* Password managers pair the new password with this account. */}
        <input type="text" autoComplete="username" value={name} readOnly hidden />
        <div className="grid gap-3 sm:grid-cols-3">
          {(
            [
              ['current', 'Current password', current, setCurrent, 'current-password'],
              ['new', 'New password', password, setPassword, 'new-password'],
              ['confirm', 'Repeat new password', confirm, setConfirm, 'new-password'],
            ] as const
          ).map(([key, label, value, set, autoComplete]) => (
            <div key={key} className="space-y-1.5">
              <label htmlFor={`${id}-${key}`} className="block text-sm text-muted-foreground legacy:inline">
                {label}
              </label>
              <input
                id={`${id}-${key}`}
                className={settingsInput}
                type="password"
                autoComplete={autoComplete}
                value={value}
                onChange={event => set(event.target.value)}
              />
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" size="sm" className="min-h-11 sm:min-h-0" disabled={busy || !current || !password}>
            {busy ? 'Changing…' : 'Change password'}
          </Button>
          {message && (
            <p role="status" className="text-sm text-muted-foreground">
              {message}
            </p>
          )}
        </div>
      </form>
    </section>
  );
}

/** Every IANA zone the browser knows (the person's current one first if it is missing from the list). */
const zones = (current: string) => {
  const known = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  return [...new Set([current, 'UTC', ...known].filter(Boolean))];
};

/**
 * Your time zone (docs/users.md#time-zone): set from this browser until you choose one. Your agents tell you times in
 * it, and their time notes and current_time use it.
 */
function TimeZoneCard() {
  const id = useId();
  const { timeZone, setTimeZone } = useSignedIn();
  const [message, setMessage] = useState('');
  const browser = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <div
      className={`${settingsFlat} flex flex-wrap items-center justify-between gap-x-6 gap-y-3 legacy:block legacy:space-y-3`}
    >
      <div className="min-w-56 flex-1">
        <label htmlFor={`${id}-zone`} className="text-sm font-semibold">
          Time zone
        </label>
        <p className={`mt-0.5 ${settingsHint} legacy:mt-1`}>
          Your agents give you times in it; their time notes and current_time use it.
          {browser && browser !== timeZone ? ` This browser is in ${browser}.` : ''}
        </p>
      </div>
      <div className="flex w-full flex-wrap items-center gap-3 sm:w-64 legacy:w-auto">
        <div className="w-full max-w-72">
          <Select
            id={`${id}-zone`}
            value={timeZone || browser}
            onValueChange={value => {
              setMessage('');
              void setTimeZone(value).then(
                () => setMessage('Saved. Your agents use it once they finish what they are doing.'),
                (error: Error) => setMessage(error.message),
              );
            }}
            options={zones(timeZone || browser).map(zone => ({ value: zone, label: zone.replaceAll('_', ' ') }))}
          />
        </div>
        {message && (
          <p role="status" className="text-sm text-muted-foreground">
            {message}
          </p>
        )}
      </div>
    </div>
  );
}
