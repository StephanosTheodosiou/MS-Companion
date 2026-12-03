import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useNavigation, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SymbolGlyph } from '@/components/symbol-glyph';
import { AppText } from '@/components/ui/app-text';
import { Button } from '@/components/ui/app-button';
import { ErrorNote, Note } from '@/components/ui/notice';
import { Row } from '@/components/ui/row';
import { Screen } from '@/components/layout/screen';
import { Section } from '@/components/layout/section';
import { TopBar } from '@/components/layout/top-bar';
import { layout, space } from '@/constants/design-tokens';
import { useConfirmLeave } from '@/hooks/use-confirm-leave';
import { makeStyles, useColors } from '@/hooks/use-colors';
import type { TestSession } from '@/types/health';
import { listTestSessions, saveTestSession } from '@/utils/storage';
import {
  digitFor,
  newKey,
  nextSymbol,
  PRACTICE_ITEMS,
  SYMBOL_COUNT,
  SYMBOL_SECONDS,
  type SymbolResponse,
  type SymbolSummary,
  summarizeResponses,
  symbolResults,
  usualCorrect,
} from '@/utils/symbolMatching';
import { completedTestSession } from '@/utils/testSession';

type Phase = 'intro' | 'practice' | 'practiceDone' | 'countdown' | 'running' | 'done';

const COUNTDOWN_FROM = 3;
const DURATION_MS = SYMBOL_SECONDS * 1000;
const DIGITS = Array.from({ length: SYMBOL_COUNT }, (_, i) => i + 1);
const KEYPAD_ROWS = [DIGITS.slice(0, 3), DIGITS.slice(3, 6), DIGITS.slice(6, 9)];

const clockMs = () => performance.now();

export default function SymbolTestScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const styles = useStyles();
  const colors = useColors();
  const [phase, setPhase] = useState<Phase>('intro');
  const [key] = useState(() => newKey());
  const [symbol, setSymbol] = useState(() => nextSymbol(null));
  const [hint, setHint] = useState<number | null>(null);
  const [practiceItem, setPracticeItem] = useState(0);
  const [countdown, setCountdown] = useState(COUNTDOWN_FROM);
  const [secondsLeft, setSecondsLeft] = useState(SYMBOL_SECONDS);
  const [practiceSummary, setPracticeSummary] = useState<SymbolSummary | null>(null);
  const [summary, setSummary] = useState<SymbolSummary | null>(null);
  const [previous, setPrevious] = useState<TestSession[] | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);

  const running = useRef(false);
  const symbolRef = useRef(symbol);
  const shownAt = useRef(0);
  const answeredThisItem = useRef(false);
  const responses = useRef<SymbolResponse[]>([]);
  const startedAt = useRef<Date | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const inProgress = phase === 'practice' || phase === 'countdown' || phase === 'running';
  const needsPractice = previous !== null && !previous.some((s) => s.testType === 'SymbolDigit');

  useEffect(() => {
    listTestSessions('SymbolDigit')
      .then(setPrevious)
      .catch((e) => {
        console.warn('Could not load earlier symbol tests', e);
        setPrevious([]);
      });
  }, []);

  const clearTimers = useCallback(() => {
    for (const timer of timers.current) clearTimeout(timer);
    timers.current = [];
  }, []);

  useEffect(() => {
    return () => {
      running.current = false;
      clearTimers();
    };
  }, [clearTimers]);

  useEffect(() => {
    navigation.setOptions({ gestureEnabled: !inProgress });
  }, [navigation, inProgress]);

  useConfirmLeave(inProgress, 'This test will not be saved.');

  const later = (task: () => void, ms: number) => {
    timers.current.push(setTimeout(task, ms));
  };

  const show = (next: number) => {
    symbolRef.current = next;
    setSymbol(next);
    answeredThisItem.current = false;
    shownAt.current = clockMs();
  };

  const store = async (isPractice: boolean, result: SymbolSummary) => {
    const session = completedTestSession({
      testType: 'SymbolDigit',
      isPractice,
      startedAt: startedAt.current ?? new Date(),
      endedAt: new Date(),
      results: symbolResults(result),
      payload: {
        durationMs: isPractice ? null : DURATION_MS,
        practiceItems: isPractice ? PRACTICE_ITEMS : null,
        key,
        responses: responses.current.map((r) => ({
          symbol: r.symbol,
          digit: r.digit,
          correct: r.correct,
          ms: Math.round(r.responseMs),
        })),
      },
    });
    try {
      await saveTestSession(session);
    } catch (e) {
      console.warn('Could not save symbol test', e);
      setSaveFailed(true);
    }
  };

  const startPractice = () => {
    responses.current = [];
    startedAt.current = new Date();
    setPracticeItem(0);
    setHint(null);
    show(nextSymbol(null));
    setPhase('practice');
  };

  const finishPractice = async () => {
    const result = summarizeResponses(responses.current);
    setPracticeSummary(result);
    await store(true, result);
    setPhase('practiceDone');
  };

  const finishTest = async () => {
    running.current = false;
    clearTimers();
    const result = summarizeResponses(responses.current);
    setSummary(result);
    await store(false, result);
    setPhase('done');
  };

  const startTest = () => {
    responses.current = [];
    setSecondsLeft(SYMBOL_SECONDS);
    setCountdown(COUNTDOWN_FROM);
    setPhase('countdown');
    for (let s = 1; s < COUNTDOWN_FROM; s += 1)
      later(() => setCountdown(COUNTDOWN_FROM - s), s * 1000);
    later(() => {
      startedAt.current = new Date();
      running.current = true;
      show(nextSymbol(symbolRef.current));
      setPhase('running');
      for (let s = 1; s < SYMBOL_SECONDS; s += 1) {
        later(() => setSecondsLeft(SYMBOL_SECONDS - s), s * 1000);
      }
      later(() => void finishTest(), DURATION_MS);
    }, COUNTDOWN_FROM * 1000);
  };

  const onDigit = (digit: number) => {
    const current = symbolRef.current;
    const correct = digit === digitFor(key, current);
    const responseMs = clockMs() - shownAt.current;

    if (phase === 'running') {
      if (!running.current) return;
      responses.current.push({ symbol: current, digit, correct, responseMs });
      show(nextSymbol(current));
      return;
    }

    if (phase !== 'practice') return;
    if (!answeredThisItem.current) {
      responses.current.push({ symbol: current, digit, correct, responseMs });
      answeredThisItem.current = true;
    }
    if (!correct) {
      setHint(digitFor(key, current));
      return;
    }
    setHint(null);
    if (practiceItem + 1 >= PRACTICE_ITEMS) {
      void finishPractice();
      return;
    }
    setPracticeItem(practiceItem + 1);
    show(nextSymbol(current));
  };

  const leave = () => router.back();

  if (phase === 'intro') {
    return (
      <Screen
        topBar={<TopBar onBack={leave} />}
        title="Symbol matching"
        subtitle="Shows how quickly you take in and match information. It takes about 2 minutes."
        footer={
          previous === null ? null : needsPractice ? (
            <Button label="Start with a practice round" onPress={startPractice} />
          ) : (
            <>
              <Button label="Start the test" onPress={startTest} />
              <Button label="Practice first" variant="plain" onPress={startPractice} />
            </>
          )
        }>
        <Section header="How it works" iconInset>
          <Row
            icon="grid"
            label="The key at the top"
            description="Each of the 9 symbols has a number. The key changes every time."
            accessibilityRole="text"
          />
          <Row
            icon="eye"
            label="A symbol appears in the middle"
            description="Find it in the key and tap its number below."
            accessibilityRole="text"
          />
          <Row
            icon="clock"
            label={`${SYMBOL_SECONDS} seconds`}
            description="Go as fast as you can without making mistakes."
            accessibilityRole="text"
          />
        </Section>
        <Note icon="info">
          Sit somewhere quiet and do it at about the same time of day. It tracks changes over time
          and does not diagnose anything.
        </Note>
      </Screen>
    );
  }

  if (phase === 'practiceDone') {
    return (
      <Screen
        topBar={<TopBar onBack={leave} />}
        title="Practice done"
        subtitle={`You got ${practiceSummary?.correct ?? 0} of ${PRACTICE_ITEMS} right first time. Now the real test: ${SYMBOL_SECONDS} seconds, with no help.`}
        footer={<Button label="Start the test" onPress={startTest} />}>
        <Note icon="info">The key stays the same as in the practice.</Note>
      </Screen>
    );
  }

  if (phase === 'practice' || phase === 'countdown' || phase === 'running') {
    const active = phase !== 'countdown';
    return (
      <SafeAreaView style={styles.fill} edges={['top', 'bottom']}>
        <View style={styles.column}>
          <View style={styles.top}>
            <AppText variant="overline" style={styles.center}>
              {phase === 'practice'
                ? `Practice ${practiceItem + 1} of ${PRACTICE_ITEMS}`
                : phase === 'countdown'
                  ? 'Get ready'
                  : 'Symbol matching'}
            </AppText>
            {phase === 'running' ? (
              <View style={styles.track} accessibilityLabel={`${secondsLeft} seconds left`}>
                <View style={[styles.bar, { width: `${(secondsLeft / SYMBOL_SECONDS) * 100}%` }]} />
              </View>
            ) : null}
          </View>

          <View style={styles.key}>
            {DIGITS.map((digit) => (
              <View key={digit} style={[styles.keyCell, hint === digit && styles.keyCellHint]}>
                <SymbolGlyph index={key[digit - 1]} size={28} color={colors.ink} />
                <Text allowFontScaling={false} style={styles.keyDigit}>
                  {digit}
                </Text>
              </View>
            ))}
          </View>

          <View style={styles.middle}>
            <View style={styles.card}>
              {active ? (
                <SymbolGlyph index={symbol} size={110} color={colors.ink} />
              ) : (
                <Text allowFontScaling={false} style={styles.countdown}>
                  {countdown}
                </Text>
              )}
            </View>
            <AppText variant="footnote" style={styles.center}>
              {hint !== null
                ? `Not quite. This symbol is ${hint} in the key. Tap ${hint}.`
                : phase === 'countdown'
                  ? 'Look at the key while you wait.'
                  : ' '}
            </AppText>
          </View>

          <View style={styles.keypad}>
            {KEYPAD_ROWS.map((row) => (
              <View key={row[0]} style={styles.keypadRow}>
                {row.map((digit) => (
                  <Pressable
                    key={digit}
                    disabled={!active}
                    onPressIn={() => onDigit(digit)}
                    accessibilityRole="button"
                    accessibilityLabel={String(digit)}
                    style={({ pressed }) => [styles.keypadButton, pressed && styles.keypadPressed]}>
                    <Text allowFontScaling={false} style={styles.keypadDigit}>
                      {digit}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ))}
          </View>
        </View>
      </SafeAreaView>
    );
  }

  const usual = previous ? usualCorrect(previous) : null;
  return (
    <Screen
      topBar={<TopBar onBack={leave} />}
      title="Test done"
      subtitle="Thank you. Your result is saved and will be added to your account."
      footer={<Button label="Done" onPress={leave} />}>
      {saveFailed ? (
        <ErrorNote>Your result was not saved. Please do the test again later.</ErrorNote>
      ) : null}
      <Section header="Today" iconInset>
        <Row icon="check-circle" strong label="Correct" value={String(summary?.correct ?? 0)} />
        <Row icon="x-circle" label="Mistakes" value={String(summary?.errors ?? 0)} />
        {summary?.accuracy !== null && summary?.accuracy !== undefined ? (
          <Row icon="percent" label="Accuracy" value={`${Math.round(summary.accuracy)}%`} />
        ) : null}
      </Section>
      {usual !== null ? (
        <Section header="Your usual" footer="The middle value of your last 5 tests." iconInset>
          <Row icon="bar-chart-2" label="Correct" value={String(usual)} />
        </Section>
      ) : null}
      <Note icon="info">
        One result can change with tiredness, heat, sleep or the time of day. Tell your MS team
        about changes that last.
      </Note>
    </Screen>
  );
}

const useStyles = makeStyles((colors) => ({
  fill: { flex: 1, backgroundColor: colors.page },
  column: { flex: 1, width: '100%', maxWidth: layout.maxContentWidth, alignSelf: 'center' },
  top: { paddingTop: space.lg, paddingHorizontal: space.lg, gap: space.sm },
  center: { textAlign: 'center' },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.track, overflow: 'hidden' },
  bar: { height: 6, borderRadius: 3, backgroundColor: colors.accent },
  key: {
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: space.lg,
    paddingTop: space.lg,
  },
  keyCell: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: colors.separator,
    backgroundColor: colors.surface,
  },
  keyCellHint: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  keyDigit: { fontSize: 16, fontWeight: '700', color: colors.ink },
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md },
  card: {
    width: 160,
    height: 160,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.separator,
  },
  countdown: { fontSize: 64, fontWeight: '800', color: colors.ink },
  keypad: { paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.sm },
  keypadRow: { flexDirection: 'row', gap: space.sm },
  keypadButton: {
    flex: 1,
    height: 64,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.separator,
  },
  keypadPressed: { backgroundColor: colors.rowPressed },
  keypadDigit: { fontSize: 28, fontWeight: '700', color: colors.ink },
}));
