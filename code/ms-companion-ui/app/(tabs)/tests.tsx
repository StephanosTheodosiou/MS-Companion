import React, { useCallback, useEffect, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { Button } from '@/components/ui/app-button';
import { Note } from '@/components/ui/notice';
import { Row } from '@/components/ui/row';
import { Screen } from '@/components/layout/screen';
import { Section } from '@/components/layout/section';
import { useSyncStatus } from '@/hooks/use-sync-status';
import type { TestSession } from '@/types/health';
import { formatShortDate, todayKey } from '@/utils/date';
import { countsForTrend } from '@/utils/functionTests';
import { getConsents, listTestSessions } from '@/utils/storage';
import { SYMBOL_SECONDS, symbolSummaryText } from '@/utils/symbolMatching';
import { TAPPING_SECONDS, tappingSummaryText } from '@/utils/tapping';
import { walkSummaryText } from '@/utils/walking';

const RECENT = 5;

const dateOf = (session: TestSession) => formatShortDate(todayKey(new Date(session.startedAt)));

const TEST_NAMES: Record<TestSession['testType'], string> = {
  FingerTapping: 'Finger tapping',
  SymbolDigit: 'Symbol matching',
  Walking: '2-minute walk',
};

function resultText(session: TestSession): string {
  if (session.testType === 'FingerTapping') return `${tappingSummaryText(session)} taps`;
  if (session.testType === 'SymbolDigit') return symbolSummaryText(session);
  return walkSummaryText(session);
}

export default function TestsScreen() {
  const router = useRouter();
  const { dataVersion } = useSyncStatus();
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [sessions, setSessions] = useState<TestSession[]>([]);

  const load = useCallback(() => {
    getConsents()
      .then((consents) => setAllowed(consents.functionTests))
      .catch((e) => console.warn('Could not load consents', e));
    listTestSessions()
      .then((all) => setSessions(all.filter(countsForTrend)))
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

  const lastTapping = sessions.find((s) => s.testType === 'FingerTapping');
  const lastSymbol = sessions.find((s) => s.testType === 'SymbolDigit');
  const lastWalk = sessions.find((s) => s.testType === 'Walking');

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
            lastTapping
              ? `Last: ${dateOf(lastTapping)} · ${resultText(lastTapping)}`
              : `${TAPPING_SECONDS} seconds with each hand. About a minute.`
          }
          chevron
          onPress={() => router.push('/tapping-test')}
        />
      </Section>

      <Section header="Thinking" iconInset>
        <Row
          icon="grid"
          strong
          label="Symbol matching"
          description={
            lastSymbol
              ? `Last: ${dateOf(lastSymbol)} · ${resultText(lastSymbol)}`
              : `Match symbols to numbers for ${SYMBOL_SECONDS} seconds. About 2 minutes.`
          }
          chevron
          onPress={() => router.push('/symbol-test')}
        />
      </Section>

      <Section header="Walking" iconInset>
        <Row
          icon="navigation"
          strong
          label="2-minute walk"
          description={
            lastWalk
              ? `Last: ${dateOf(lastWalk)} · ${resultText(lastWalk)}`
              : 'Walk with your phone in your pocket. About 3 minutes.'
          }
          chevron
          onPress={() => router.push('/walk-test')}
        />
      </Section>

      {sessions.length > 0 ? (
        <Section header="Recent results" iconInset>
          {sessions.slice(0, RECENT).map((session) => (
            <Row
              key={session.id}
              icon="activity"
              label={TEST_NAMES[session.testType]}
              description={dateOf(session)}
              value={resultText(session)}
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
