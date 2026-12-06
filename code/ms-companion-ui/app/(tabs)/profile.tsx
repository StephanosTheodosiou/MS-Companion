import React, { useCallback, useState } from 'react';
import { Linking, Platform } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Row, SwitchRow } from '@/components/ui/row';
import { Screen } from '@/components/layout/screen';
import { Section } from '@/components/layout/section';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { OPTIONAL_CONSENTS } from '@/constants/consent';
import { MS_TYPES } from '@/constants/profile';
import { useAuth } from '@/context/auth-context';
import { useTextSize } from '@/context/text-size-context';
import { useSyncStatus } from '@/hooks/use-sync-status';
import { ConsentKey, ConsentMap, Profile, TextSize } from '@/types/health';
import { ApiError } from '@/utils/apiClient';
import { bloodTestSummary } from '@/utils/bloodTest';
import { formatShortDate, formatTime, todayKey } from '@/utils/date';
import { fetchConsents, pushConsents } from '@/utils/patientApi';
import { requestReminderPermission, scheduleTestReminder } from '@/utils/reminders';
import {
  getConsents,
  getProfile,
  listBloodTests,
  queueConsent,
  saveServerConsents,
  setConsent,
} from '@/utils/storage';
import { requestSync, syncNow, type SyncStatus } from '@/utils/sync';
import { downloadMessage, forgetDownloadFolder, rememberedDownloadFolder } from '@/utils/download';
import { downloadMyData } from '@/utils/serverExports';
import { Alert } from '@/utils/alert';

const TEXT_SIZES: { value: TextSize; label: string }[] = [
  { value: 'normal', label: 'Normal' },
  { value: 'large', label: 'Large' },
  { value: 'xlarge', label: 'Largest' },
];

function syncedAtText(iso: string): string {
  const date = new Date(iso);
  return todayKey(date) === todayKey()
    ? `today at ${formatTime(iso)}`
    : formatShortDate(todayKey(date));
}

function describeSync(sync: SyncStatus): string {
  const waiting = `${sync.waiting} ${sync.waiting === 1 ? 'change' : 'changes'} waiting`;
  const parts: string[] = [];
  if (sync.phase === 'syncing') parts.push('Syncing…');
  else if (sync.phase === 'offline') parts.push("Couldn't reach MS Companion. Tap to try again");
  else if (sync.phase === 'failed') parts.push('The last sync did not finish. Tap to try again');
  else if (sync.waiting > 0) parts.push(waiting);
  else if (sync.lastSyncedAt) parts.push(`Synced ${syncedAtText(sync.lastSyncedAt)}`);
  else parts.push('Not synced yet');
  if (sync.phase !== 'idle' && sync.phase !== 'syncing' && sync.waiting > 0) parts.push(waiting);
  if (sync.phoneOnly > 0) parts.push(`${sync.phoneOnly} kept on this phone only`);
  return parts.join(' · ');
}

const WITHDRAWAL_WARNINGS: Partial<Record<ConsentKey, { title: string; message: string }>> = {
  medication: {
    title: 'Turn off Medication?',
    message:
      "This deletes your medicines, dose history, side effects and blood-test reminders from MS Companion, on this phone and on the server. It can't be undone. To keep a copy, use Export my data first.",
  },
  functionTests: {
    title: 'Turn off Function tests?',
    message:
      "This deletes all your tapping, symbol matching and walking results from MS Companion, on this phone and on the server. It can't be undone. To keep a copy, use Export my data first.",
  },
};

export default function ProfileScreen() {
  const router = useRouter();
  const { user, signOut } = useAuth();
  const { size, setSize } = useTextSize();
  const sync = useSyncStatus();
  const [exporting, setExporting] = useState(false);
  const [downloadFolder, setDownloadFolder] = useState<string | null>(null);
  const [consents, setConsents] = useState<ConsentMap | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [bloodTestNote, setBloodTestNote] = useState<string | undefined>(undefined);

  useFocusEffect(
    useCallback(() => {
      // The phone's copy first, then the server's (the record of what the user agreed to).
      getConsents()
        .then(async (local) => {
          setConsents(local);
          try {
            const server = await fetchConsents();
            if (server.decided) setConsents(await saveServerConsents(server.consents));
          } catch (e) {
            console.warn('Could not load consents from the server', e);
          }
        })
        .catch((e) => console.warn('Could not load consents', e));
      getProfile()
        .then(setProfile)
        .catch((e) => console.warn('Could not load profile', e));
      listBloodTests()
        .then((tests) => setBloodTestNote(bloodTestSummary(tests)))
        .catch((e) => console.warn('Could not load blood tests', e));
      rememberedDownloadFolder()
        .then(setDownloadFolder)
        .catch((e) => console.warn('Could not read the download folder', e));
    }, []),
  );

  const onToggle = (key: ConsentKey, value: boolean) => {
    const warning = value ? undefined : WITHDRAWAL_WARNINGS[key];
    if (!warning) {
      void applyConsent(key, value);
      return;
    }
    Alert.alert(warning.title, warning.message, [
      { text: 'Keep it on', style: 'cancel' },
      {
        text: 'Turn off and delete',
        style: 'destructive',
        onPress: () => void applyConsent(key, value),
      },
    ]);
  };

  const applyConsent = async (key: ConsentKey, value: boolean) => {
    // N5: the phone's permission is asked the first time Reminders is switched on, not at app start.
    if (key === 'notifications' && value && !(await requestReminderPermission())) {
      Alert.alert(
        'Notifications are off',
        'Allow notifications for MS Companion in your phone settings, then switch Reminders on again.',
        [
          { text: 'Not now', style: 'cancel' },
          { text: 'Open settings', onPress: () => void Linking.openSettings() },
        ],
      );
      return;
    }
    setConsents((c) => (c ? { ...c, [key]: value } : c));
    // Scheduling and cancelling follow automatically once the choice is saved (utils/reminders.ts).
    try {
      // Recorded on the server first (GDPR: the record of the choice), then on the phone.
      await pushConsents({ [key]: value });
      await setConsent(key, value);
      requestSync(0);
    } catch (e) {
      const offline = e instanceof ApiError && e.isNetworkError;
      if (offline) {
        try {
          await setConsent(key, value);
          await queueConsent(key, value);
          requestSync(0);
          Alert.alert(
            'Saved on this phone',
            'Your choice is used on this phone now and will be sent to MS Companion when you are back online.',
          );
          return;
        } catch (saveError) {
          console.warn('Could not save consent on this phone', saveError);
        }
      }
      console.warn('Could not save consent', e);
      setConsents((c) => (c ? { ...c, [key]: !value } : c));
      Alert.alert(
        'Your choice was not saved',
        offline
          ? "MS Companion couldn't be reached. Check your internet connection and try again."
          : 'Please try again.',
      );
    }
  };

  const onExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const result = await downloadMyData();
      const message = downloadMessage(result, 'Your data');
      if (message && Platform.OS !== 'web') Alert.alert('Saved', message);
      setDownloadFolder(await rememberedDownloadFolder());
    } catch (e) {
      console.warn('Could not export data', e);
      const offline = e instanceof ApiError && e.isNetworkError;
      Alert.alert(
        'Your data was not exported',
        offline
          ? "MS Companion couldn't be reached. Check your internet connection and try again."
          : 'Please try again.',
      );
    } finally {
      setExporting(false);
    }
  };

  const onChangeFolder = async () => {
    await forgetDownloadFolder();
    setDownloadFolder(null);
    Alert.alert('Download folder', 'The next download will ask you to choose a folder.');
  };

  const onLogout = () => {
    Alert.alert('Log out?', 'Your health data stays on this phone. Log in again to see it.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Log out',
        style: 'destructive',
        onPress: async () => {
          try {
            await signOut();
          } catch (e) {
            console.warn('Could not log out', e);
            Alert.alert('You were not logged out', 'Please try again.');
          }
        },
      },
    ]);
  };

  const msTypeLabel = MS_TYPES.find((t) => t.value === profile?.msType)?.label;
  const aboutMe = [msTypeLabel, profile?.teamName.trim()].filter(Boolean).join(' · ');

  return (
    <Screen inTabs title="Profile">
      {user ? (
        <Section header="Account" iconInset>
          <Row
            icon="user"
            strong
            label={`${user.firstName} ${user.lastName}`.trim() || 'Logged in'}
            description={user.email}
          />
        </Section>
      ) : null}

      <Section header="My health" iconInset>
        <Row
          icon="heart"
          label="About me"
          description={aboutMe || 'Type of MS and your MS team'}
          chevron
          onPress={() => router.push('/profile-edit')}
        />
        <Row
          icon="plus-square"
          label="My medicines"
          description="Medicines, doses and side effects"
          chevron
          onPress={() => router.push('/medications')}
        />
        <Row
          icon="droplet"
          label="Blood-test reminders"
          value={bloodTestNote}
          chevron
          onPress={() => router.push('/blood-tests')}
        />
      </Section>

      <Section header="Text size" variant="plain">
        <SegmentedControl options={TEXT_SIZES} selected={size} onSelect={(s) => setSize(s)} />
      </Section>

      <Section
        header="What the app may use"
        iconInset
        footer="Symptom check-ins stay on while you use the app. To stop them, delete your data.">
        {consents
          ? OPTIONAL_CONSENTS.map((item) => (
              <SwitchRow
                key={item.key}
                icon={item.icon}
                label={item.label}
                description={item.description}
                value={consents[item.key]}
                onChange={(value) => onToggle(item.key, value)}
              />
            ))
          : null}
        {/* N5 "done when": a reminder 2 minutes ahead. Only in development, never for real users. */}
        {__DEV__ && consents?.notifications ? (
          <Row
            icon="bell"
            label="Send a test reminder in 2 minutes"
            description="Development only. Switching Reminders off cancels it."
            onPress={() =>
              void scheduleTestReminder().then(() =>
                Alert.alert('Test reminder set', 'It should arrive in about 2 minutes.'),
              )
            }
          />
        ) : null}
      </Section>

      <Section header="Your data" iconInset>
        <Row
          icon="refresh-cw"
          label="Sync with your account"
          description={describeSync(sync)}
          onPress={() => void syncNow()}
          accessibilityHint="Syncs your data now"
        />
        <Row
          icon="download"
          label="Export my data"
          description="Everything MS Companion stores about you, as a .json file. Needs internet."
          value={exporting ? 'Preparing…' : undefined}
          chevron
          onPress={() => void onExport()}
        />
        {Platform.OS === 'android' ? (
          <Row
            icon="folder"
            label="Download folder"
            description={
              downloadFolder
                ? 'Where downloads are saved. Tap to choose another folder next time.'
                : 'You choose it the first time you download something.'
            }
            value={downloadFolder ?? 'Not chosen'}
            onPress={downloadFolder ? () => void onChangeFolder() : undefined}
          />
        ) : null}
        <Row
          icon="trash-2"
          label="Delete my account"
          description="Removes your account and all your data, everywhere."
          destructive
          chevron
          onPress={() => router.push('/delete-account')}
        />
      </Section>

      <Section iconInset>
        <Row
          icon="log-out"
          label="Log out"
          onPress={onLogout}
          accessibilityHint="Asks you to confirm"
        />
      </Section>
    </Screen>
  );
}
