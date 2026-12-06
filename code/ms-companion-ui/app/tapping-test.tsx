import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  type GestureResponderEvent,
  Pressable,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useNavigation, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppText } from '@/components/ui/app-text';
import { Button } from '@/components/ui/app-button';
import { ErrorNote, Note } from '@/components/ui/notice';
import { Row } from '@/components/ui/row';
import { Screen } from '@/components/layout/screen';
import { Section } from '@/components/layout/section';
import { BackButton, StepHeader } from '@/components/layout/step-header';
import { TopBar } from '@/components/layout/top-bar';
import { layout, space } from '@/constants/design-tokens';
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
const TICK_MS = 100;

const clockMs = () => performance.now();

export default function TappingTestScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const styles = useStyles();
  const colors = useColors();
  const [phase, setPhase] = useState<Phase>('intro');
  const [handIndex, setHandIndex] = useState(0);
  const [countdown, setCountdown] = useState(COUNTDOWN_FROM);
  const [tenthsLeft, setTenthsLeft] = useState(TAPPING_SECONDS * 10);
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
  const ticker = useRef<ReturnType<typeof setInterval> | null>(null);
  const { width, height } = useWindowDimensions();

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
    if (ticker.current) clearInterval(ticker.current);
    ticker.current = null;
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
    setTenthsLeft(TAPPING_SECONDS * 10);
    if (!sessionStart.current) sessionStart.current = new Date();
    running.current = true;
    setPhase('running');
    const startedAt = clockMs();
    ticker.current = setInterval(() => {
      const left = Math.max(0, DURATION_MS - (clockMs() - startedAt));
      setTenthsLeft(Math.ceil(left / TICK_MS));
    }, TICK_MS);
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

  const stopTest = () => {
    running.current = false;
    clearTimers();
    handRef.current = 0;
    setHandIndex(0);
    taps.current = [];
    rawTaps.current = {};
    summariesRef.current = {};
    setSummaries({});
    sessionStart.current = null;
    setTapCount(0);
    setPhase('intro');
  };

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
    const compact = height < 720;
    const ring = Math.round(Math.max(180, Math.min(width - 2 * space.xl, height * 0.36, 320)));
    const inner = Math.round(ring * 0.86);
    const lastHand = handIndex === TAPPING_HANDS.length - 1;
    return (
      <SafeAreaView style={styles.fill} edges={['top', 'bottom']}>
        <View style={styles.column}>
          <View style={styles.titleBar}>
            <BackButton onPress={leave} />
            <AppText variant="label" style={styles.titleText}>
              Finger tapping
            </AppText>
            <View style={styles.titleSpacer} />
          </View>

          <View style={styles.timerBlock}>
            <View style={styles.handPill}>
              <Text allowFontScaling={false} style={styles.handPillText}>
                {`${hand} hand`.toUpperCase()}
              </Text>
            </View>
            <Text
              allowFontScaling={false}
              style={[styles.timer, compact && styles.timerCompact]}
              accessibilityLiveRegion="polite">
              {active ? (tenthsLeft / 10).toFixed(1) : String(countdown)}
            </Text>
            <Text allowFontScaling={false} style={styles.caption}>
              {active ? 'SECONDS LEFT' : 'GET READY'}
            </Text>
          </View>

          <View style={styles.targetArea}>
            <Pressable
              onPressIn={onTap}
              disabled={!active}
              accessibilityRole="button"
              accessibilityLabel="Tap here"
              style={[styles.ring, { width: ring, height: ring, borderRadius: ring / 2 }]}>
              <View
                style={[
                  styles.target,
                  {
                    width: inner,
                    height: inner,
                    borderRadius: inner / 2,
                    backgroundColor: active ? colors.accent : colors.track,
                  },
                ]}>
                <Text allowFontScaling={false} style={styles.tapWord}>
                  {active ? 'TAP' : 'WAIT'}
                </Text>
                <Text allowFontScaling={false} style={styles.tapHint}>
                  {active ? 'as fast as you can' : 'get ready'}
                </Text>
              </View>
            </Pressable>
          </View>

          <View style={styles.countBlock}>
            <Text allowFontScaling={false} style={[styles.count, compact && styles.countCompact]}>
              {String(tapCount)}
            </Text>
            <Text allowFontScaling={false} style={styles.caption}>
              TAPS SO FAR
            </Text>
          </View>

          <View style={styles.bottom}>
            <Note icon="info">
              {lastHand
                ? 'Use one finger and keep your hand still. This is the last hand.'
                : 'Use one finger and keep your hand still. The left hand comes next.'}
            </Note>
            <Pressable
              onPress={stopTest}
              accessibilityRole="button"
              accessibilityHint="Ends the test without saving"
              style={({ pressed }) => [styles.stop, pressed && styles.stopPressed]}>
              <Text allowFontScaling={false} style={styles.stopText}>
                Stop test
              </Text>
            </Pressable>
          </View>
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
  column: { flex: 1, width: '100%', maxWidth: layout.maxContentWidth, alignSelf: 'center' },
  titleBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.xl,
    paddingTop: space.sm,
  },
  titleText: { flex: 1, textAlign: 'center' },
  titleSpacer: { width: 52 },
  timerBlock: { alignItems: 'center', paddingTop: space.lg, gap: 2 },
  handPill: {
    backgroundColor: colors.accentSoft,
    borderRadius: 999,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
  handPillText: { fontSize: 14, fontWeight: '700', letterSpacing: 0.5, color: colors.accent },
  timer: { fontSize: 76, fontWeight: '800', color: colors.ink, fontVariant: ['tabular-nums'] },
  timerCompact: { fontSize: 56 },
  caption: { fontSize: 14, fontWeight: '600', letterSpacing: 1.2, color: colors.secondary },
  targetArea: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  ring: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accentSoft,
    borderWidth: 3,
    borderColor: `${colors.accent}55`,
  },
  target: { alignItems: 'center', justifyContent: 'center', gap: space.sm },
  tapWord: { fontSize: 40, fontWeight: '800', letterSpacing: 3, color: colors.onAccent },
  tapHint: { fontSize: 17, color: colors.onAccent },
  countBlock: { alignItems: 'center', gap: 2, paddingBottom: space.md },
  count: { fontSize: 56, fontWeight: '800', color: colors.accent, fontVariant: ['tabular-nums'] },
  countCompact: { fontSize: 44 },
  bottom: { paddingHorizontal: space.xl, paddingBottom: space.md, gap: space.md },
  stop: {
    height: 56,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  stopPressed: { backgroundColor: colors.rowPressed },
  stopText: { fontSize: 18, fontWeight: '700', color: colors.destructive },
}));
