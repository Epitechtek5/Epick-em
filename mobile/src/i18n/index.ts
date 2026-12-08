import { createInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { getLocales } from 'expo-localization';
import navigationEn from './locales/navigation.en.json';
import navigationFr from './locales/navigation.fr.json';
import navigationEs from './locales/navigation.es.json';
import pickemEn from './locales/pickem.en.json';
import en from './locales/en.json';
import pickemFr from './locales/pickem.fr.json';
import fr from './locales/fr.json';
import pickemEs from './locales/pickem.es.json';
import es from './locales/es.json';

export type Language = 'en' | 'fr' | 'es';
export function deviceLanguage(): Language {
  const language = getLocales()[0]?.languageCode;
  return language === 'fr' || language === 'es' ? language : 'en';
}

const i18n = createInstance();

void i18n.use(initReactI18next).init({
  resources: {
    en: {
      translation: { ...en, navigation: navigationEn, pickemV2: pickemEn },
    },
    fr: {
      translation: { ...fr, navigation: navigationFr, pickemV2: pickemFr },
    },
    es: {
      translation: { ...es, navigation: navigationEs, pickemV2: pickemEs },
    },
  },
  lng: deviceLanguage(),
  fallbackLng: 'en',
  supportedLngs: ['en', 'fr', 'es'],
  initAsync: false,
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
});

export { useTranslation } from 'react-i18next';
export default i18n;
