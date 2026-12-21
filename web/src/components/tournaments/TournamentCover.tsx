import { GameImage } from '@/components/games/GameImage'
import { usePicture } from '@/features/pictures'
import { useI18n } from '@/i18n/context'
import { StartGGCover } from './StartGGCover'

interface TournamentCoverProps {
  source?: string | null
  name: string
  gameImage?: string
  gameName: string
  provider?: string
}

export function TournamentCover({ source, name, gameImage, gameName, provider }: TournamentCoverProps) {
  const { t } = useI18n()
  const src = usePicture(source)
  if (!src) {
    if (provider?.toLowerCase() === 'start.gg') return <StartGGCover />
    return <GameImage src={gameImage} name={gameName} className="aspect-[16/7] transition-transform duration-300 group-hover:scale-[1.03] motion-reduce:transition-none" />
  }

  return (
    <div className="relative isolate aspect-[16/7] overflow-hidden bg-violet-950">
      <img src={src} alt="" className="absolute inset-0 -z-10 size-full scale-125 object-cover opacity-65 blur-xl" />
      <img src={src} alt={t('games.image', { name })}
        className="absolute inset-0 size-full object-contain p-3 drop-shadow-xl transition-transform duration-300 group-hover:scale-[1.03] motion-reduce:transition-none"
      />
    </div>
  )
}
