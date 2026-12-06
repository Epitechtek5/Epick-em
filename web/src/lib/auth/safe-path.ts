// Chemin interne à rejoindre après la connexion ; une valeur absente ou externe (//site,
// http://…) ramène à l'accueil.
export function safePath(from: unknown): string {
  return typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') && !from.includes('\\')
    ? from
    : '/app'
}
