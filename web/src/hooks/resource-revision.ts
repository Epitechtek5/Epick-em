import { createContext } from 'react'

// Change quand les données affichées ont été renouvelées côté serveur (synchronisation d'un
// tournoi importé) : useAsyncResource relit alors en silence, sans vider l'écran.
export const ResourceRevisionContext = createContext(0)
