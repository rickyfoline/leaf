// A stack of book covers: drag the top one right (read) or left (skip), or use the buttons.
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { Easing, interpolate, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import type { Book } from '@/db/types';
import { swipeChoice, type Choice } from '@/lib/swipe';
import { colors, fonts } from '@/theme';

import { Cover } from './book';
import { Icon, Tap, type IconName } from './ui';

const EXIT_MS = 280;
const SPRING = { mass: 1, damping: 20, stiffness: 180 };

type CardProps = {
  book: Book;
  width: number;
  /** 0 is the top card, 1 and 2 wait behind it, -1 is the one leaving. */
  depth: number;
  exit?: Choice;
  onChoose: (c: Choice) => void;
};

function Card({ book, width, depth, exit, onChoose }: CardProps) {
  const height = width * 1.5;
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const heart = useSharedValue(0);
  const leaving = useSharedValue(false);
  const back = useSharedValue(Math.max(0, depth));

  useEffect(() => {
    back.set(withSpring(Math.max(0, depth), SPRING));
  }, [back, depth]);

  // Buttons decide from outside the card; a swipe has already started its own exit.
  useEffect(() => {
    if (!exit || leaving.get()) return;
    leaving.set(true);
    const t = { duration: EXIT_MS, easing: Easing.in(Easing.quad) };
    if (exit === 'favorite') {
      heart.set(withTiming(1, { duration: 120 }));
      y.set(withTiming(-height * 1.8, { ...t, duration: EXIT_MS + 120 }));
    } else {
      x.set(withTiming((exit === 'read' ? 1 : -1) * width * 1.8, t));
    }
  }, [exit, height, heart, leaving, width, x, y]);

  const pan = usePanGesture({
    enabled: depth === 0 && !exit,
    onUpdate: (e) => {
      'worklet';
      if (leaving.get()) return;
      x.set(e.translationX);
      y.set(e.translationY * 0.4);
    },
    onDeactivate: (e) => {
      'worklet';
      if (leaving.get() || e.canceled) return;
      const choice = swipeChoice(e.translationX, e.velocityX, width);
      if (!choice) return;
      leaving.set(true);
      x.set(withTiming((choice === 'read' ? 1 : -1) * width * 1.8, { duration: EXIT_MS, easing: Easing.out(Easing.quad) }));
      scheduleOnRN(onChoose, choice);
    },
    // Runs last, also when the system cancels the drag, so an undecided card always goes back.
    onFinalize: () => {
      'worklet';
      if (leaving.get()) return;
      x.set(withSpring(0, SPRING));
      y.set(withSpring(0, SPRING));
    },
  });

  const card = useAnimatedStyle(() => ({
    transform: [
      { translateX: x.get() },
      { translateY: y.get() + back.get() * width * 0.085 },
      { rotate: `${interpolate(x.get(), [-width, width], [-14, 14])}deg` },
      { scale: 1 - back.get() * 0.06 },
    ],
  }));
  const readStamp = useAnimatedStyle(() => ({ opacity: interpolate(x.get(), [12, width * 0.3], [0, 1], 'clamp') }));
  const skipStamp = useAnimatedStyle(() => ({ opacity: interpolate(x.get(), [-width * 0.3, -12], [1, 0], 'clamp') }));
  const heartStyle = useAnimatedStyle(() => ({ opacity: heart.get(), transform: [{ scale: 0.6 + heart.get() * 0.4 }] }));

  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        style={[styles.card, { width, height, zIndex: 10 - depth, pointerEvents: depth === 0 ? 'auto' : 'none' }, card]}
        accessibilityElementsHidden={depth !== 0}
        importantForAccessibility={depth === 0 ? 'auto' : 'no-hide-descendants'}>
        {/* On web the browser would start dragging the image itself. */}
        <View style={{ pointerEvents: 'none' }}>
          <Cover book={book} width={width} height={height} />
        </View>
        <Animated.View style={[styles.stamp, { left: 16, backgroundColor: colors.sageInk }, readStamp]}>
          <Text style={styles.stampText}>Read it</Text>
        </Animated.View>
        <Animated.View style={[styles.stamp, { right: 16, backgroundColor: colors.heading }, skipStamp]}>
          <Text style={styles.stampText}>Skip</Text>
        </Animated.View>
        <Animated.View style={[StyleSheet.absoluteFill, styles.heart, heartStyle]}>
          <Icon name="heart" size={width * 0.4} color="#fff" />
        </Animated.View>
      </Animated.View>
    </GestureDetector>
  );
}

function RoundButton({ icon, label, color, size, onPress }: { icon: IconName; label: string; color: string; size: number; onPress: () => void }) {
  return (
    <View style={{ alignItems: 'center', width: 84 }}>
      <Tap onPress={onPress} scale={0.9} accessibilityLabel={label} style={[styles.round, { width: size, height: size, borderRadius: size / 2 }]}>
        <Icon name={icon} size={size * 0.46} color={color} />
      </Tap>
      <Text style={styles.roundLabel}>{label}</Text>
    </View>
  );
}

export function SwipeDeck({ books, onChoose, onEnd }: { books: Book[]; onChoose: (book: Book, choice: Choice) => void; onEnd: () => void }) {
  const [index, setIndex] = useState(0);
  const [last, setLast] = useState<Choice>();
  const [area, setArea] = useState({ width: 0, height: 0 });
  // The largest 2:3 cover that fits, leaving room for the cards peeking out below.
  const width = Math.floor(Math.min(area.width - 56, (area.height - 48) / 1.5, 380));
  const current = books[index];

  useEffect(() => {
    if (index < books.length) return;
    const t = setTimeout(onEnd, EXIT_MS);
    return () => clearTimeout(t);
  }, [index, books.length, onEnd]);

  const choose = (choice: Choice) => {
    if (!current) return;
    onChoose(current, choice);
    setLast(choice);
    setIndex(index + 1);
  };

  const first = Math.max(0, index - 1);
  return (
    <View style={{ flex: 1 }}>
      <View style={styles.area} onLayout={(e) => setArea(e.nativeEvent.layout)}>
        {width > 0 ? books.slice(first, index + 3).map((b, i) => {
          const depth = first + i - index;
          return <Card key={b.id} book={b} width={width} depth={depth} exit={depth < 0 ? last : undefined} onChoose={choose} />;
        }) : null}
      </View>
      <View style={styles.caption} accessibilityLiveRegion="polite">
        <Text numberOfLines={1} style={styles.title}>{current?.title ?? ' '}</Text>
        <Text numberOfLines={1} style={styles.author}>{current?.author ?? ' '}</Text>
      </View>
      <View style={styles.buttons}>
        <RoundButton icon="close" label="Skip" color={colors.secondary} size={60} onPress={() => choose('skip')} />
        <RoundButton icon="heart" label="Favorite" color={colors.rose} size={52} onPress={() => choose('favorite')} />
        <RoundButton icon="checkmark" label="Read it" color={colors.sageInk} size={60} onPress={() => choose('read')} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  area: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  card: { position: 'absolute' },
  stamp: { position: 'absolute', top: 18, paddingHorizontal: 14, paddingVertical: 7, borderRadius: 18 },
  stampText: { color: '#fff', fontFamily: fonts.sansBold, fontSize: 15 },
  heart: { alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: 'rgba(74,58,51,0.35)' },
  caption: { alignItems: 'center', paddingHorizontal: 28, marginTop: 4 },
  title: { fontFamily: fonts.serif, color: colors.heading, fontSize: 18 },
  author: { fontFamily: fonts.sans, color: colors.muted, fontSize: 13, marginTop: 2 },
  buttons: { flexDirection: 'row', justifyContent: 'center', alignItems: 'flex-end', gap: 8, marginTop: 14, marginBottom: 12 },
  round: {
    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line,
    shadowColor: colors.heading, shadowOpacity: 0.14, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 3,
  },
  roundLabel: { fontFamily: fonts.sansMedium, color: colors.body, fontSize: 11.5, marginTop: 6 },
});
