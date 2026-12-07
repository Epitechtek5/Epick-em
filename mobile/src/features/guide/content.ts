import { useTranslation } from '@/i18n';
import en from './en.json';
import es from './es.json';
import fr from './fr.json';

export function useGuideCopy() {
  const { i18n } = useTranslation();
  const language = i18n?.language?.split('-')[0];
  return language === 'fr' ? fr : language === 'es' ? es : en;
}

export type ArticleId = keyof typeof en.articles;

export function searchArticles(
  articles: typeof en.articles,
  query: string,
  context?: string,
) {
  const fold = (text: string) =>
    text
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLocaleLowerCase();
  const words = fold(query).trim().split(/\s+/);
  const ids = Object.keys(articles) as ArticleId[];
  return ids
    .filter((id) => {
      const { title, body } = articles[id];
      const text = fold(title + ' ' + body);
      return words.every((word) => text.includes(word));
    })
    .sort((a, b) => Number(b === context) - Number(a === context));
}
