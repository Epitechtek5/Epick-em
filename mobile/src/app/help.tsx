import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import ArrowDown01Icon from '@hugeicons/core-free-icons/ArrowDown01Icon';
import ArrowUp01Icon from '@hugeicons/core-free-icons/ArrowUp01Icon';
import { useAuth } from '@/features/auth/session';
import {
  searchArticles,
  useGuideCopy,
  type ArticleId,
} from '@/features/guide/content';
import { useTour } from '@/features/guide/Tour';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';

export default function HelpScreen() {
  const copy = useGuideCopy();
  const { user } = useAuth();
  const { replay } = useTour();
  const [query, setQuery] = useState('');
  const { article } = useLocalSearchParams<{ article?: string }>();
  const [opened, setOpened] = useState<ArticleId | null>(() =>
    article && Object.hasOwn(copy.articles, article)
      ? (article as ArticleId)
      : null,
  );
  const articles = searchArticles(copy.articles, query, article);
  return (
    <SafeAreaView className="flex-1 bg-background">
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-4 p-5"
      >
        <View className="items-start">
          <Button
            variant="ghost"
            onPress={() =>
              router.canGoBack() ? router.back() : router.replace('/')
            }
          >
            <Text>{copy.back}</Text>
          </Button>
        </View>
        <Text accessibilityRole="header" className="text-3xl font-bold">
          {copy.help}
        </Text>
        <Input
          accessibilityLabel={copy.search}
          placeholder={copy.search}
          value={query}
          onChangeText={setQuery}
          returnKeyType="search"
        />
        {user && (
          <Button onPress={replay}>
            <Text>{copy.replay}</Text>
          </Button>
        )}
        {articles.map((id) => {
          const { title, body } = copy.articles[id];
          const expanded = opened === id;
          return (
            <View key={id} className="rounded-2xl border border-border bg-card">
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                onPress={() => setOpened(expanded ? null : id)}
                className="min-h-14 flex-row items-center gap-3 p-4"
              >
                <Text className="flex-1 font-semibold">{title}</Text>
                <Icon
                  icon={expanded ? ArrowUp01Icon : ArrowDown01Icon}
                  size={18}
                />
              </Pressable>
              {expanded && <Text className="px-4 pb-4">{body}</Text>}
            </View>
          );
        })}
        {!articles.length && <Text>{copy.empty}</Text>}
      </ScrollView>
    </SafeAreaView>
  );
}
