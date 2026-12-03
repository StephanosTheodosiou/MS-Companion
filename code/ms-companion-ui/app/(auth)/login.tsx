import React, { useRef, useState } from 'react';
import type { TextInputInstance } from 'react-native';
import { useRouter } from 'expo-router';

import { AppTile } from '@/components/brand/app-tile';
import { Screen } from '@/components/layout/screen';
import { Section } from '@/components/layout/section';
import { Button } from '@/components/ui/app-button';
import { PasswordField } from '@/components/ui/app-password-field';
import { TextField } from '@/components/ui/app-text-field';
import { ErrorNote } from '@/components/ui/notice';
import { useAuth } from '@/context/auth-context';
import { ApiError } from '@/utils/apiClient';
import { getErrorMessage } from '@/utils/errorMessages';
import { validateEmail, validateLoginPassword } from '@/utils/validation';

type Field = 'email' | 'password';

// The same validation as before: an email address that looks right, and a password that is not empty.
const validators = { email: validateEmail, password: validateLoginPassword };

export default function LoginScreen() {
  const router = useRouter();
  const { signIn } = useAuth();
  const passwordRef = useRef<TextInputInstance>(null);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Partial<Record<Field, string | null>>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const values: Record<Field, string> = { email, password };

  const clear = (field: Field) => setErrors((e) => (e[field] ? { ...e, [field]: null } : e));

  // Checks a field when the person leaves it, but not an empty one they have only passed through.
  const checkOnBlur = (field: Field) => {
    if (!values[field]) return;
    setErrors((e) => ({ ...e, [field]: validators[field](values[field]) ?? null }));
  };

  async function onLogin() {
    if (busy) return;
    setFailure(null);
    const next: Record<Field, string | null> = {
      email: validators.email(email) ?? null,
      password: validators.password(password) ?? null,
    };
    setErrors(next);
    if (next.email || next.password) return;

    setBusy(true);
    try {
      await signIn({ email: email.trim(), password });
      // No navigation here: the auth guard in app/_layout.tsx switches to the signed-in screens.
    } catch (error) {
      setBusy(false);
      if (error instanceof ApiError && error.status === 401) {
        setFailure('The email or password is incorrect.');
        return;
      }
      // Show the server's message under the matching field when it names one.
      if (error instanceof ApiError) {
        const fromServer: Partial<Record<Field, string>> = {};
        if (error.fieldErrors.email) fromServer.email = error.fieldErrors.email;
        if (error.fieldErrors.password) fromServer.password = error.fieldErrors.password;
        if (Object.keys(fromServer).length > 0) {
          setErrors(fromServer);
          return;
        }
      }
      setFailure(getErrorMessage(error));
    }
  }

  return (
    <Screen
      header={<AppTile />}
      title="Welcome back"
      subtitle="Log in to record how you feel and get ready for your next MS appointment."
      footer={
        <>
          <Button label={busy ? 'Logging in…' : 'Log in'} onPress={onLogin} disabled={busy} />
          <Button
            label="New to MS Companion? Create an account"
            variant="plain"
            onPress={() => router.push('/register')}
            disabled={busy}
          />
        </>
      }>
      {failure ? <ErrorNote>{failure}</ErrorNote> : null}
      <Section variant="plain">
        <TextField
          label="Email"
          icon="mail"
          placeholder="name@example.com"
          value={email}
          onChangeText={(t) => {
            setEmail(t);
            clear('email');
          }}
          onBlur={() => checkOnBlur('email')}
          error={errors.email}
          editable={!busy}
          inputMode="email"
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          textContentType="username"
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => passwordRef.current?.focus()}
        />
        <PasswordField
          ref={passwordRef}
          kind="current"
          label="Password"
          placeholder="Your password"
          value={password}
          onChangeText={(t) => {
            setPassword(t);
            clear('password');
          }}
          onBlur={() => checkOnBlur('password')}
          error={errors.password}
          editable={!busy}
          returnKeyType="go"
          onSubmitEditing={onLogin}
        />
      </Section>
    </Screen>
  );
}
