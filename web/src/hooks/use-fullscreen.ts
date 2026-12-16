import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'

// Affichage plein écran d'un élément pour la projection. Le navigateur passe l'élément en plein
// écran quand il le permet ; sinon (API absente ou refusée), l'élément couvre la fenêtre. Dans les
// deux cas, Échap ou un second appel à `toggle()` en sortent, et l'état suit une sortie faite par le
// navigateur (Échap natif, F11).
export function useFullscreen(target: RefObject<HTMLElement | null>) {
  const [active, setActive] = useState(false)
  // Plein écran obtenu du navigateur (et non le repli qui couvre la fenêtre).
  const native = useRef(false)

  const exit = useCallback(() => {
    if (native.current && document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
    native.current = false
    setActive(false)
  }, [])

  const enter = useCallback(async () => {
    setActive(true)
    const element = target.current
    if (!element || typeof element.requestFullscreen !== 'function' || !document.fullscreenEnabled) return
    try {
      await element.requestFullscreen()
      native.current = true
    } catch {
      native.current = false
    }
  }, [target])

  const toggle = useCallback(() => {
    if (active) exit()
    else void enter()
  }, [active, enter, exit])

  useEffect(() => {
    const onChange = () => {
      if (native.current && !document.fullscreenElement) {
        native.current = false
        setActive(false)
      }
    }
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  // Repli sans API : Échap sort aussi, comme en plein écran natif.
  useEffect(() => {
    if (!active) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !native.current && !event.defaultPrevented) exit()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [active, exit])

  // Quitter la page sort du plein écran.
  useEffect(
    () => () => {
      if (native.current && document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
    },
    [],
  )

  return { active, toggle, exit }
}
