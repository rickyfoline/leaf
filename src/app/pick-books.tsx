// New readers mark the books they already read. Shown while the shelf is empty; also opens from Profile and Settings.
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Cover } from '@/components/book';
import { SwipeDeck } from '@/components/swipe-deck';
import { Button, H1, Icon, Loading, Muted } from '@/components/ui';
import * as repo from '@/db/repo';
import type { Book } from '@/db/types';
import type { Choice } from '@/lib/swipe';
import { useApp } from '@/state/app';
import { colors, fonts } from '@/theme';

type Pick = { book: Book; favorite: boolean };

export default function PickBooks() {
  const router = useRouter();
  const { db, settings, updateSettings, refresh, toast } = useApp();
  // Loaded once: the deck must not reshuffle as the reader's picks are saved.
  const [books, setBooks] = useState<Book[]>();
  const [picks, setPicks] = useState<Pick[]>([]);
  const [seen, setSeen] = useState(0);
  const [done, setDone] = useState(false);

  useEffect(() => {
    let alive = true;
    repo.getPickDeck(db, settings.country).then((b) => {
      if (!alive) return;
      setBooks(b);
      if (!b.length) setDone(true);
    });
    return () => { alive = false; };
  }, [db, settings.country]);

  const choose = (book: Book, choice: Choice) => {
    setSeen((n) => n + 1);
    if (choice === 'skip') return;
    const favorite = choice === 'favorite';
    setPicks((p) => [...p, { book, favorite }]);
    // No finish date: these were read some time ago, so they stay out of this year's goal.
    repo.upsertShelf(db, book.id, { status: 'read', favorite }).catch(() => {
      setPicks((p) => p.filter((x) => x.book.id !== book.id));
      toast(`Could not save ${book.title}`);
    });
  };
  const end = useCallback(() => setDone(true), []);

  const finish = async () => {
    await updateSettings({ pickedBooks: true });
    refresh();
    router.dismissTo('/');
  };

  if (!books) return <Loading />;
  const favorites = picks.filter((p) => p.favorite).length;

  if (done) {
    return (
      <SafeAreaView style={styles.screen}>
        <ScrollView contentContainerStyle={styles.summary}>
          <H1 center style={{ fontSize: 28 }}>{picks.length ? 'Your shelf is ready' : books.length ? 'No books yet' : 'That is every book'}</H1>
          <Muted style={styles.sub}>
            {picks.length
              ? `${picks.length} ${picks.length === 1 ? 'book' : 'books'} read${favorites ? ` · ${favorites} ${favorites === 1 ? 'favorite' : 'favorites'}` : ''}`
              : books.length ? 'Add a book any time with the + button.' : 'Every book in Leaf is already on your shelf.'}
          </Muted>
          <View style={styles.grid}>
            {picks.map(({ book, favorite }) => (
              <View key={book.id}>
                <Cover book={book} width={84} height={126} />
                {favorite ? <View style={styles.fav}><Icon name="heart" size={14} color={colors.rose} /></View> : null}
              </View>
            ))}
          </View>
        </ScrollView>
        <View style={{ paddingHorizontal: 20, paddingBottom: 16 }}>
          <Button block title="Go to Leaf" onPress={finish} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.top}>
        <Text style={styles.count}>{Math.min(seen + 1, books.length)} of {books.length}</Text>
        <Pressable onPress={end} hitSlop={12} accessibilityRole="button">
          <Text style={styles.finish}>Finish</Text>
        </Pressable>
      </View>
      <H1 center>Which books have you read?</H1>
      <Muted style={styles.sub}>Swipe right if you read it, left to skip.</Muted>
      <SwipeDeck books={books} onChoose={choose} onEnd={end} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg, overflow: 'hidden' },
  top: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 12 },
  count: { fontFamily: fonts.sansMedium, color: colors.muted, fontSize: 13 },
  finish: { fontFamily: fonts.sansSemi, color: colors.sageInk, fontSize: 14 },
  sub: { textAlign: 'center', marginTop: 6, fontSize: 13.5 },
  summary: { flexGrow: 1, justifyContent: 'center', padding: 20 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 12, marginTop: 28 },
  fav: { position: 'absolute', right: -6, top: -6, width: 26, height: 26, borderRadius: 13, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
});
