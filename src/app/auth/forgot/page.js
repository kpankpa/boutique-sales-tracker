'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from '../../../viewmodels/useSession';
import { Button, Card, Field, Input } from '../../../views/components/ui';

export default function ForgotPage() {
  const router = useRouter();
  const { error, loading, forgotLogin } = useSession();
  const [username, setUsername] = useState('');
  const [sent, setSent] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    const result = await forgotLogin(username);
    setBusy(false);
    if (result) {
      setMessage(result);
      setSent(true);
    }
  };

  if (sent) {
    return (
      <div className="center-screen">
        <Card title="Reset your login" subtitle="Contact the shop owner or admin.">
          <p>{message}</p>
          <div className="stack" style={{ gap: 10 }}>
            <Button as="a" href="/staff" variant="secondary">Back to sign in</Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="center-screen">
      <Card title="Forgot your login?" subtitle="Enter your username to get recovery instructions.">
        <form className="stack" onSubmit={submit}>
          <Field label="Username" required>
            <Input
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              autoFocus
              autoComplete="username"
              required
            />
          </Field>

          {(error || loading === false && message) && (
            <p className={sent ? 'alert alert-success' : 'alert alert-error'} role="status">
              {error || message}
            </p>
          )}

          <Button type="submit" disabled={busy || sent}>
            {busy ? 'Sending…' : 'Get recovery instructions'}
          </Button>
          <Button as="a" href="/staff" variant="ghost" disabled={busy}>
            Back to sign in
          </Button>
        </form>
      </Card>
    </div>
  );
}
