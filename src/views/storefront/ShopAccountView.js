'use client';

import { useEffect, useState } from 'react';
import { apiGet, apiPost } from '../../viewmodels/api';
import { Field, Input } from '../components/ui';
import BrandLoader from '../components/BrandLoader';

const emptyRegister = { name: '', phone: '', email: '', pin: '', defaultAddress: '' };
const emptyLogin = { phone: '', pin: '' };

export default function ShopAccountView() {
  const [account, setAccount] = useState(null);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState('login'); // login | register
  const [registerForm, setRegisterForm] = useState(emptyRegister);
  const [loginForm, setLoginForm] = useState(emptyLogin);
  const [profileForm, setProfileForm] = useState({ name: '', email: '', defaultAddress: '' });
  const [busy, setBusy] = useState(false);
  const [pinVisible, setPinVisible] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    apiGet('/shop/account/me')
      .then((data) => {
        if (!active) return;
        const acc = data?.account || null;
        setAccount(acc);
        if (acc) {
          setProfileForm({ name: acc.name || '', email: acc.email || '', defaultAddress: acc.defaultAddress || '' });
        }
      })
      .catch(() => {})
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const saveLocalProfile = (acc) => {
    try {
      localStorage.setItem('sneakwise_shop_profile', JSON.stringify({
        name: acc?.name || '',
        phone: acc?.phone || '',
        email: acc?.email || '',
        address: acc?.defaultAddress || ''
      }));
    } catch {}
  };

  const onRegister = async (event) => {
    event.preventDefault();
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await apiPost('/shop/account/register', registerForm);
      setAccount(result.account);
      setProfileForm({ name: result.account.name || '', email: result.account.email || '', defaultAddress: result.account.defaultAddress || '' });
      saveLocalProfile(result.account);
      setRegisterForm(emptyRegister);
      setMessage('Your account has been created. Your details will be used for faster checkout.');
    } catch (err) {
      setError(err.message || 'Could not create account.');
    } finally {
      setBusy(false);
    }
  };

  const onLogin = async (event) => {
    event.preventDefault();
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await apiPost('/shop/account/login', loginForm);
      setAccount(result.account);
      setProfileForm({ name: result.account.name || '', email: result.account.email || '', defaultAddress: result.account.defaultAddress || '' });
      saveLocalProfile(result.account);
      setLoginForm(emptyLogin);
      setMessage('You are signed in.');
    } catch (err) {
      setError(err.message || 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  };

  const onSaveProfile = async (event) => {
    event.preventDefault();
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await apiPost('/shop/account/profile', profileForm);
      setAccount(result.account);
      saveLocalProfile(result.account);
      setMessage('Your details have been updated.');
    } catch (err) {
      setError(err.message || 'Could not save your details.');
    } finally {
      setBusy(false);
    }
  };

  const onLogout = async () => {
    setBusy(true); setError(''); setMessage('');
    try {
      await apiPost('/shop/account/logout', {});
      setAccount(null);
      setMessage('You have signed out.');
    } catch (err) {
      setError(err.message || 'Could not sign out.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <BrandLoader label="Loading your account" />;
  }

  return (
    <div className="shop-page shop-two-col">
      <section className="shop-panel">
        <div className="shop-panel-head">
          <div>
            <span className="shop-eyebrow">Your account</span>
            <h1>{account ? 'Account details' : (mode === 'register' ? 'Create an account' : 'Sign in')}</h1>
          </div>
        </div>

        {!account && (
          <p className="muted">
            Create an account in a few seconds to save your details for faster checkout and easier order tracking.
            Guest checkout is always available.
          </p>
        )}

        {error && <div className="alert alert-error" role="alert">{error}</div>}
        {message && <div className="alert alert-success" role="status">{message}</div>}

        {!account && mode === 'register' && (
          <form className="shop-form-grid shop-account-form" onSubmit={onRegister}>
            <Field label="Full name" required>
              <Input autoComplete="name" value={registerForm.name} onChange={(e) => setRegisterForm({ ...registerForm, name: e.target.value })} placeholder="e.g. Kwame Mensah" maxLength={80} required />
            </Field>
            <Field label="Phone number" required hint="Use the number you shop with. It will be your sign-in ID.">
              <Input type="tel" inputMode="tel" autoComplete="tel" value={registerForm.phone} onChange={(e) => setRegisterForm({ ...registerForm, phone: e.target.value })} placeholder="024 123 4567" maxLength={30} required />
            </Field>
            <Field label="Create a 4 to 6 digit PIN" required hint="You’ll use this PIN to sign in. Keep it private.">
              <div className="shop-account-secret">
                <Input type={pinVisible ? 'text' : 'password'} inputMode="numeric" autoComplete="new-password" value={registerForm.pin} onChange={(e) => setRegisterForm({ ...registerForm, pin: e.target.value.replace(/\D/g, '').slice(0, 6) })} placeholder="4 to 6 digits" maxLength={6} minLength={4} pattern="\\d{4,6}" title="Enter 4 to 6 digits" required />
                <button type="button" className="shop-account-reveal" aria-label={pinVisible ? 'Hide PIN' : 'Show PIN'} aria-pressed={pinVisible} onClick={() => setPinVisible((visible) => !visible)}>{pinVisible ? 'Hide' : 'Show'}</button>
              </div>
            </Field>
            <details className="shop-account-extra">
              <summary>Add email or delivery address <span>(optional)</span></summary>
              <div className="shop-form-grid">
                <Field label="Email" hint="For receipts and order updates.">
                  <Input type="email" autoComplete="email" value={registerForm.email} onChange={(e) => setRegisterForm({ ...registerForm, email: e.target.value })} placeholder="you@example.com" maxLength={160} />
                </Field>
                <Field label="Delivery address" hint="You can also add this at checkout.">
                  <Input autoComplete="street-address" value={registerForm.defaultAddress} onChange={(e) => setRegisterForm({ ...registerForm, defaultAddress: e.target.value })} placeholder="House, street, area, city" maxLength={240} />
                </Field>
              </div>
            </details>
            <div className="shop-checkout-actions shop-account-actions">
              <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Creating account...' : 'Create account'}</button>
              <button type="button" className="btn btn-ghost" onClick={() => { setMode('login'); setError(''); setMessage(''); }}>Already have an account? Sign in</button>
            </div>
            <p className="shop-account-privacy">We use these details to process orders, delivery and support. See our <a href="/shop/terms">Terms</a>.</p>
          </form>
        )}

        {!account && mode === 'login' && (
          <form className="shop-form-grid" onSubmit={onLogin}>
            <Field label="Phone number" required>
              <Input type="tel" inputMode="tel" autoComplete="tel" value={loginForm.phone} onChange={(e) => setLoginForm({ ...loginForm, phone: e.target.value })} placeholder="024 123 4567" maxLength={30} required />
            </Field>
            <Field label="PIN" required>
              <div className="shop-account-secret"><Input type={pinVisible ? 'text' : 'password'} inputMode="numeric" autoComplete="current-password" value={loginForm.pin} onChange={(e) => setLoginForm({ ...loginForm, pin: e.target.value.replace(/\D/g, '').slice(0, 6) })} placeholder="4 to 6 digits" maxLength={6} required /><button type="button" className="shop-account-reveal" aria-label={pinVisible ? 'Hide PIN' : 'Show PIN'} aria-pressed={pinVisible} onClick={() => setPinVisible((visible) => !visible)}>{pinVisible ? 'Hide' : 'Show'}</button></div>
            </Field>
            <div className="shop-checkout-actions">
              <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Signing in...' : 'Sign in'}</button>
              <button type="button" className="btn btn-ghost" onClick={() => { setMode('register'); setError(''); setMessage(''); }}>Create an account</button>
            </div>
          </form>
        )}

        {account && (
          <form className="shop-form-grid" onSubmit={onSaveProfile}>
            <Field label="Full name" required>
              <Input value={profileForm.name} onChange={(e) => setProfileForm({ ...profileForm, name: e.target.value })} maxLength={80} required />
            </Field>
            <Field label="Phone number" hint="Phone number is used for sign in. Contact support if you need to change it.">
              <Input value={account.phone} disabled readOnly />
            </Field>
            <Field label="Email (optional)">
              <Input type="email" value={profileForm.email} onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value })} placeholder="you@example.com" maxLength={160} />
            </Field>
            <Field label="Default delivery address (optional)">
              <Input value={profileForm.defaultAddress} onChange={(e) => setProfileForm({ ...profileForm, defaultAddress: e.target.value })} placeholder="House, street, area, city" maxLength={240} />
            </Field>
            <div className="shop-checkout-actions">
              <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving...' : 'Save details'}</button>
              <button type="button" className="btn btn-ghost" onClick={onLogout} disabled={busy}>Sign out</button>
            </div>
          </form>
        )}
      </section>

      <aside className="shop-panel shop-summary">
        <h2>{account ? 'Your account' : 'Why create an account?'}</h2>
        <div className="shop-preview-lines">
          <div className="shop-preview-row"><span><strong>Faster checkout</strong><small>Your name and phone number are filled in for you.</small></span></div>
          <div className="shop-preview-row"><span><strong>Easy tracking</strong><small>Use your details to follow up on orders quickly.</small></span></div>
          {!account && <div className="shop-preview-row"><span><strong>No pressure</strong><small>Guest checkout is still available if you prefer.</small></span></div>}
        </div>
        {!account && <p className="muted small">Your account is protected with a PIN. We only use your details to process orders, delivery, and support.</p>}
        <a className="btn btn-secondary" href="/shop">Continue shopping</a>
      </aside>
    </div>
  );
}
