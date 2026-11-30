import { AccessIcon, Alert02Icon, ArrowLeft01Icon, CheckListIcon, Mail01Icon, Shield01Icon } from '@hugeicons/core-free-icons'
import { Link } from 'react-router'

import { HERO_BACK, PageHero, SectionCard } from '@/components/common/page-blocks'
import { Icon } from '@/components/ui/icon'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { useI18n } from '@/i18n/context'

const ISSUES_URL = 'https://github.com/Epitechtek5/Epick-em/issues'
const TESTED = ['testedDate', 'testedAxe', 'testedKeyboard', 'testedReflow', 'testedMobile'] as const
const LIMITS = ['limitScreenReader', 'limitBracket', 'limitGradient', 'limitContent'] as const

// Déclaration d'accessibilité, publique. Elle ne dit que ce qui est mesuré : la mettre à jour
// avec docs/accessibilite/audit.md.
export default function AccessibilityPage() {
  const { t } = useI18n()
  useDocumentTitle(t('accessibility.title'))

  return (
    <div className="grid w-full max-w-4xl gap-6 self-start">
      <PageHero
        icon={AccessIcon}
        title={t('accessibility.title')}
        description={t('accessibility.intro')}
        back={
          <Link to="/" className={HERO_BACK}>
            <Icon icon={ArrowLeft01Icon} size={16} />
            {t('accessibility.back')}
          </Link>
        }
      />
      <SectionCard id="a11y-status" icon={Shield01Icon} title={t('accessibility.statusTitle')}>
        <p>{t('accessibility.status')}</p>
      </SectionCard>
      <SectionCard id="a11y-tested" icon={CheckListIcon} title={t('accessibility.testedTitle')}>
        <ul className="grid list-disc gap-2 pl-5">
          {TESTED.map((key) => (
            <li key={key}>{t(`accessibility.${key}`)}</li>
          ))}
        </ul>
      </SectionCard>
      <SectionCard id="a11y-limits" icon={Alert02Icon} title={t('accessibility.limitsTitle')}>
        <ul className="grid list-disc gap-2 pl-5">
          {LIMITS.map((key) => (
            <li key={key}>{t(`accessibility.${key}`)}</li>
          ))}
        </ul>
      </SectionCard>
      <SectionCard id="a11y-feedback" icon={Mail01Icon} title={t('accessibility.feedbackTitle')}>
        <p>{t('accessibility.feedback')}</p>
        <p>
          <a href={ISSUES_URL} className="text-primary underline underline-offset-4">
            {t('accessibility.feedbackLink')}
          </a>
        </p>
      </SectionCard>
    </div>
  )
}
