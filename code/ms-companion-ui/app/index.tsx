import { Redirect, type Href } from 'expo-router';
import { useEffect, useState } from 'react';

import { useAuth } from '@/context/auth-context';
import { fetchConsents, fetchProfile, pushConsents } from '@/utils/patientApi';
import {
  completeOnboarding,
  getConsents,
  getProfile,
  hasCompletedOnboarding,
  isProfileUnsynced,
  getPendingConsents,
  saveProfile,
  saveServerConsents,
} from '@/utils/storage';
import { requestSync } from '@/utils/sync';

async function isOnboarded(signedIn: boolean): Promise<boolean> {
  if (await hasCompletedOnboarding()) {
    if (signedIn) {
      void reconcileConsents();
      void restoreProfile();
    }
    return true;
  }
  if (!signedIn) return false;
  try {
    const { decided, consents } = await fetchConsents();
    if (decided) {
      await saveServerConsents(consents).catch(() => {});
      await restoreProfile();
      await completeOnboarding().catch(() => {});
      requestSync(0);
    }
    return decided;
  } catch (e) {
    console.warn('Could not check setup with the server', e);
    return false;
  }
}

async function restoreProfile(): Promise<void> {
  try {
    if (await isProfileUnsynced()) return;
    const [local, server] = await Promise.all([getProfile(), fetchProfile()]);
    await saveProfile({ ...local, ...server });
  } catch (e) {
    console.warn('Could not restore the profile from the server', e);
  }
}

async function reconcileConsents(): Promise<void> {
  try {
    const server = await fetchConsents();
    if (!server.decided) {
      await pushConsents(await getConsents());
      return;
    }
    const [local, pending] = await Promise.all([getConsents(), getPendingConsents()]);
    const wanted = { ...server.consents, ...pending };
    const differs = (Object.keys(wanted) as (keyof typeof wanted)[]).some(
      (key) => wanted[key] !== local[key],
    );
    if (differs) {
      await saveServerConsents(server.consents);
      requestSync(0);
    }
  } catch (e) {
    console.warn('Could not check consent with the server', e);
  }
}

/**
 * App entry point ("/") and the anchor protected routes fall back to after signing in or out.
 *   signed in, setup finished     -> Today (home tab); a new phone asks the server
 *   signed in, setup not finished -> consent and profile setup (E1)
 *   signed out after setting up   -> Log in
 *   first launch                  -> Welcome
 */
export default function Index() {
  const { status } = useAuth();
  // Each answer remembers which login state it was checked for, so an answer from before
  // signing in or out is never used to pick the next screen.
  const [checked, setChecked] = useState<{ status: string; done: boolean } | null>(null);

  useEffect(() => {
    if (status === 'loading') return;
    let active = true;
    isOnboarded(status === 'signedIn')
      .then((done) => active && setChecked({ status, done }))
      .catch(() => active && setChecked({ status, done: false }));
    return () => {
      active = false;
    };
  }, [status]);

  const onboarded = checked?.status === status ? checked.done : null;
  if (status === 'loading' || onboarded === null) {
    return null; // the native splash screen is still showing
  }

  let href: Href;
  if (status === 'signedIn') {
    href = onboarded ? '/home' : '/consent';
  } else {
    href = onboarded ? '/login' : '/welcome';
  }
  return <Redirect href={href} />;
}
