import React, { useCallback, useEffect, useRef, useState } from 'react';
import { type GestureResponderEvent, Pressable, View } from 'react-native';
import { useNavigation, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppText } from '@/components/ui/app-text';
import { Button } from '@/components/ui/app-button';
import { ErrorNote, Note } from '@/components/ui/notice';
import { Row } from '@/components/ui/row';
import { Screen } from '@/components/layout/screen';
import { Section } from '@/components/layout/section';
import { StepHeader } from '@/components/layout/step-header';
import { TopBar } from '@/components/layout/top-bar';
import { space } from '@/constants/design-tokens';
import { useConfirmLeave } from '@/hooks/use-confirm-leave';
import { makeStyles, useColors } from '@/hooks/use-colors';
import type { Hand, TestSession } from '@/types/health';
import { completedTestSession } from '@/utils/testSession';
import { listTestSessions, saveTestSession } from '@/utils/storage';
import {
  type HandSummary,
  summarizeTaps,
  TAPPING_HANDS,
  TAPPING_SECONDS,
  tappingResults,
  usualTaps,
} from '@/utils/tapping';

type Phase = 'intro' | 'ready' | 'countdown' | 'running' | 'done';

const COUNTDOWN_FROM = 3;
const DURATION_MS = TAPPING_SECONDS * 1000;

export default function TappingTestScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const styles = useStyles();
  const colors = useColors();
  const [phase, setPhase] = useState<Phase>('intro');
  const [handIndex, setHandIndex] = useState(0);
  const [countdown, setCountdown] = useState(COUNTDOWN_FROM);
  const [secondsLeft, setSecondsLeft] = useState(TAPPING_SECONDS);
  const [tapCount, setTapCount] = useState(0);
  const [summaries, setSummaries] = useState<Partial<Record<Hand, HandSummary>>>({});
  const [previous, setPrevious] = useState<TestSession[]>([]);
  const [saveFailed, setSaveFailed] = useState(false);

  const handRef = useRef(0);
  const running = useRef(false);
  const taps = useRef<number[]>([]);
  const useNativeClock = useRef<boolean | null>(null);
  const summariesRef = useRef<Partial<Record<Hand, HandSummary>>>({});
  const rawTaps = useRef<Partial<Record<Hand, number[]>>>({});
  const sessionStart = useRef<Date | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const hand = TAPPING_HANDS[handIndex];
  const inProgress = phase !== 'intro' && phase !== 'done';

  useEffect(() => {
    listTestSessions('FingerTapping')
      .then(setPrevious)
      .catch((e) => console.warn('Could not load earlier tapping tests', e));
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

  const save = async () => {
    const results = tappingResults(summariesRef.current as Record<Hand, HandSummary>);
    const session = completedTestSession({
      testType: 'FingerTapping',
      startedAt: sessionStart.current ?? new Date(),
      endedAt: new Date(),
      results,
      payload: {
        durationMs: DURATION_MS,
        handOrder: TAPPING_HANDS,
        clock: useNativeClock.current ? 'touch-event' : 'js',
        tapTimesMs: rawTaps.current,
      },
    });
    try {
      await saveTestSession(session);
    } catch (e) {
      console.warn('Could not save tapping test', e);
      setSaveFailed(true);
    }
    setPhase('done');
  };

  const finishHand = () => {
    running.current = false;
    clearTimers();
    const current = TAPPING_HANDS[handRef.current];
    const first = taps.current[0] ?? 0;
    const times = taps.current.map((t) => Math.round((t - first) * 10) / 10);
    rawTaps.current = { ...rawTaps.current, [current]: times };
    summariesRef.current = {
      ...summariesRef.current,
      [current]: summarizeTaps(times, DURATION_MS),
    };
    setSummaries(summariesRef.current);
    if (handRef.current + 1 < TAPPING_HANDS.length) {
      handRef.current += 1;
      setHandIndex(handRef.current);
      setPhase('ready');
    } else {
      void save();
    }
  };

  const startTapping = () => {
    taps.current = [];
    useNativeClock.current = null;
    setTapCount(0);
    setSecondsLeft(TAPPING_SECONDS);
    if (!sessionStart.current) sessionStart.current = new Date();
    running.current = true;
    setPhase('running');
    for (let s = 1; s < TAPPING_SECONDS; s += 1)
      later(() => setSecondsLeft(TAPPING_SECONDS - s), s * 1000);
    later(finishHand, DURATION_MS);
  };

  const startCountdown = () => {
    setCountdown(COUNTDOWN_FROM);
    setPhase('countdown');
    for (let s = 1; s < COUNTDOWN_FROM; s += 1)
      later(() => setCountdown(COUNTDOWN_FROM - s), s * 1000);
    later(startTapping, COUNTDOWN_FROM * 1000);
  };

  const onTap = (event: GestureResponderEvent) => {
    if (!running.current) return;
    const touchTime = event.nativeEvent.timestamp;
    if (useNativeClock.current === null) {
      useNativeClock.current = typeof touchTime === 'number' && touchTime > 0;
    }
    taps.current.push(useNativeClock.current ? touchTime : performance.now());
    setTapCount(taps.current.length);
  };

  const leave = () => router.back();

  if (phase === 'intro') {
    return (
      <Screen
        topBar={<TopBar onBack={leave} />}
        title="Finger tapping"
        subtitle="Shows how quickly and evenly you can tap. It takes about a minute."
        footer={<Button label="Start with your right hand" onPress={() => setPhase('ready')} />}>
        <Section header="How it works" iconInset>
          <Row
            icon="smartphone"
            label="Put your phone flat on a table"
            description="Sit down and keep the phone still."
            accessibilityRole="text"
          />
          <Row
            icon="target"
            label="Tap the circle with your index finger"
            description={`As fast and as evenly as you can, for ${TAPPING_SECONDS} seconds.`}
            accessibilityRole="text"
          />
          <Row
            icon="repeat"
            label="Then the other hand"
            description="Right hand first, then left."
            accessibilityRole="text"
          />
        </Section>
        <Note icon="info">
          Do it at about the same time of day, once a week. It tracks changes over time and does not
          diagnose anything.
        </Note>
      </Screen>
    );
  }

  if (phase === 'ready') {
    const done = handIndex > 0 ? summaries[TAPPING_HANDS[0]] : undefined;
    return (
      <Screen
        topBar={
          <StepHeader
            variant="flow"
            step={handIndex + 1}
            total={TAPPING_HANDS.length}
            onBack={leave}
          />
        }
        title={`${hand} hand`}
        subtitle={`Use your ${hand.toLowerCase()} index finger. Rest your other hand in your lap.`}
        footer={<Button label="Start" onPress={startCountdown} />}>
        {done ? (
          <Note icon="check-circle">{`${TAPPING_HANDS[0]} hand done: ${done.taps} taps.`}</Note>
        ) : null}
        <Note icon="info">
          After a 3-second countdown, tap the circle as fast as you can until the time is up.
        </Note>
      </Screen>
    );
  }

  if (phase === 'countdown' || phase === 'running') {
    const active = phase === 'running';
    return (
      <SafeAreaView style={styles.fill} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <AppText variant="overline" style={styles.center}>
            {`${hand} hand`}
          </AppText>
          <AppText variant="largeTitle" style={styles.center} accessibilityLiveRegion="polite">
            {active ? String(secondsLeft) : String(countdown)}
          </AppText>
          <AppText variant="footnote" style={styles.center}>
            {active ? 'seconds left' : 'Get ready'}
          </AppText>
        </View>
        <View style={styles.targetArea}>
          <Pressable
            onPressIn={onTap}
            disabled={!active}
            accessibilityRole="button"
            accessibilityLabel="Tap here"
            style={[styles.target, { backgroundColor: active ? colors.accent : colors.track }]}>
            <AppText variant="largeTitle" color={colors.onAccent}>
              {active ? String(tapCount) : 'Wait'}
            </AppText>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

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
        {TAPPING_HANDS.map((h) => {
          const summary = summaries[h];
          return (
            <Row
              key={h}
              icon="target"
              strong
              label={`${h} hand`}
              value={summary ? `${summary.taps} taps` : '–'}
              description={summary ? `${summary.rate.toFixed(1)} taps a second` : undefined}
            />
          );
        })}
      </Section>
      {previous.length > 0 ? (
        <Section header="Your usual" footer="The middle value of your last 5 tests." iconInset>
          {TAPPING_HANDS.map((h) => {
            const usual = usualTaps(previous, h);
            return (
              <Row
                key={h}
                icon="bar-chart-2"
                label={`${h} hand`}
                value={usual === null ? '–' : `${usual} taps`}
              />
            );
          })}
        </Section>
      ) : null}
      <Note icon="info">
        One result can change with tiredness, heat or the time of day. Tell your MS team about
        changes that last.
      </Note>
    </Screen>
  );
}

const useStyles = makeStyles((colors) => ({
  fill: { flex: 1, backgroundColor: colors.page },
  header: { paddingTop: space.xxl, paddingHorizontal: space.xl, gap: space.xs },
  center: { textAlign: 'center' },
  targetArea: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  target: {
    width: 220,
    height: 220,
    borderRadius: 110,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));
