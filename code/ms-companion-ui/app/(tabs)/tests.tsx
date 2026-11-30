import React, { useCallback, useEffect, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { Button } from '@/components/ui/app-button';
import { Badge, Note } from '@/components/ui/notice';
import { Row } from '@/components/ui/row';
import { Screen } from '@/components/layout/screen';
import { Section } from '@/components/layout/section';
import { useSyncStatus } from '@/hooks/use-sync-status';
import type { TestSession } from '@/types/health';
import { formatShortDate, todayKey } from '@/utils/date';
import { countsForTrend } from '@/utils/functionTests';
import { getConsents, listTestSessions } from '@/utils/storage';
import { tappingSummaryText } from '@/utils/tapping';

const RECENT = 5;

const dateOf = (session: TestSession) => formatShortDate(todayKey(new Date(session.startedAt)));

export default function TestsScreen() {
  const router = useRouter();
  const { dataVersion } = useSyncStatus();
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [tapping, setTapping] = useState<TestSession[]>([]);

  const load = useCallback(() => {
    getConsents()
      .then((consents) => setAllowed(consents.functionTests))
      .catch((e) => console.warn('Could not load consents', e));
    listTestSessions('FingerTapping')
      .then((sessions) => setTapping(sessions.filter(countsForTrend)))
      .catch((e) => console.warn('Could not load tests', e));
  }, []);

  useFocusEffect(load);

  useEffect(() => {
    if (dataVersion > 0) load();
  }, [dataVersion, load]);

  if (allowed === false) {
    return (
      <Screen
        inTabs
        title="Tests"
        subtitle="You chose not to let the app store function test results."
        footer={<Button label="Open Profile" onPress={() => router.navigate('/profile')} />}>
        <Note icon="info">
          To do the tests, turn on Function tests under “What the app may use” in Profile.
        </Note>
      </Screen>
    );
  }

  const last = tapping[0];

  return (
    <Screen
      inTabs
      title="Tests"
      subtitle="Short tests that show how your hands, thinking and walking change over time.">
      <Section header="Hands" iconInset>
        <Row
          icon="target"
          strong
          label="Finger tapping"
          description={
            last
              ? `Last: ${dateOf(last)} · ${tappingSummaryText(last)} taps`
              : '10 seconds with each hand. About a minute.'
          }
          chevron
          onPress={() => router.push('/tapping-test')}
        />
      </Section>

      <Section header="Coming next" iconInset>
        <Row
          icon="grid"
          label="Symbol matching"
          description="Match symbols to numbers for 90 seconds, to check thinking speed."
          accessory={<Badge label="Soon" />}
          accessibilityRole="text"
        />
        <Row
          icon="navigation"
          label="2-minute walk"
          description="Walk with your phone in your pocket, to check walking."
          accessory={<Badge label="Soon" />}
          accessibilityRole="text"
        />
      </Section>

      {tapping.length > 0 ? (
        <Section header="Recent tapping results" iconInset>
          {tapping.slice(0, RECENT).map((session) => (
            <Row
              key={session.id}
              icon="activity"
              label={dateOf(session)}
              value={`${tappingSummaryText(session)} taps`}
            />
          ))}
        </Section>
      ) : null}

      <Note icon="info">
        These tests track changes over time. They do not diagnose anything. Your results appear in
        your visit summary.
      </Note>
    </Screen>
  );
}
