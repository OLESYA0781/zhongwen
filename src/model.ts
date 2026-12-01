export type Folder = { id: string; name: string; parent_id: string | null }
export type Card = {
  id: string
  hanzi: string
  pinyin: string
  translation: string
  extra: string
  example: string
  example_pinyin: string
  example_translation: string
  difficult: boolean
  created_at: string
}
export type Link = { folder_id: string; card_id: string; reviewed: boolean }
export type Review = { session_id: string; folder_id: string; created_at: string }
export type Settings = { reverse: boolean; hidePinyin: boolean }
export type Library = {
  folders: Folder[]
  cards: Card[]
  links: Link[]
  reviews: Review[]
  settings: Settings
}
export type ReviewRequest = {
  session_id: string
  completed_at?: string
  entries: { folder_id: string; card_ids: string[] }[]
}
export type Word = Pick<
  Card,
  'hanzi' | 'pinyin' | 'translation' | 'extra' | 'example' | 'example_pinyin' | 'example_translation'
> & { folders: string[][] }
export type ImportResult = { added: number; updated: number; skipped: number; linked: number }
export const fields = [
  'hanzi',
  'pinyin',
  'translation',
  'extra',
  'example',
  'example_pinyin',
  'example_translation',
] as const
export const emptySettings: Settings = { reverse: false, hidePinyin: true }
export const textbook = 'Новый практический курс китайского языка'

export function initialLibrary(): Library {
  const parent = { id: 'course', name: textbook, parent_id: null }
  const lessons = Array.from({ length: 8 }, (_, index) => ({
    id: 'lesson-' + (index + 1),
    name: 'Урок ' + (index + 1),
    parent_id: parent.id,
  }))
  return { folders: [parent, ...lessons], cards: [], links: [], reviews: [], settings: emptySettings }
}

export function descendants(folders: Folder[], ids: string[]) {
  const result = new Set(ids)
  let changed = true
  while (changed) {
    changed = false
    for (const folder of folders) {
      if (folder.parent_id && result.has(folder.parent_id) && !result.has(folder.id)) {
        result.add(folder.id)
        changed = true
      }
    }
  }
  return result
}

export function deck(library: Library, ids: string[], filter = 'all') {
  const scope = descendants(library.folders, ids)
  const linked = new Set(
    library.links
      .filter((link) => scope.has(link.folder_id) && (filter !== 'new' || !link.reviewed))
      .map((link) => link.card_id),
  )
  return library.cards.filter(
    (card) => linked.has(card.id) && (filter !== 'difficult' || card.difficult),
  )
}

export function shuffle<T>(input: readonly T[], random = Math.random): T[] {
  const copy = [...input]
  for (let index = copy.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1))
    ;[copy[index], copy[other]] = [copy[other], copy[index]]
  }
  return copy
}
export const normalize = (value: string) =>
  value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
export const searchable = (value: string) => normalize(value).normalize('NFD').replace(/\p{M}/gu, '')
export function pairDeck(cards: Card[], count: number) {
  const byHanzi = new Map<string, Card[]>()
  for (const card of shuffle(cards)) {
    const key = normalize(card.hanzi)
    const candidates = byHanzi.get(key) ?? []
    candidates.push(card)
    byHanzi.set(key, candidates)
  }
  const translations = new Map<string, Card>()
  function assign(hanzi: string, visited: Set<string>): boolean {
    for (const card of byHanzi.get(hanzi) ?? []) {
      const key = normalize(card.translation)
      if (visited.has(key)) continue
      visited.add(key)
      const other = translations.get(key)
      if (!other || assign(normalize(other.hanzi), visited)) {
        translations.set(key, card)
        return true
      }
    }
    return false
  }
  for (const key of byHanzi.keys()) {
    if (translations.size >= count) break
    assign(key, new Set())
  }
  const left = shuffle([...translations.values()])
  return { left, right: shuffle(left) }
}

export function matches(leftId: string, rightId: string) {
  return leftId === rightId
}

const isHan = (token: string) => /^\p{Script=Han}\p{Variation_Selector}?$/u.test(token)
export function hanLayout(value: string) {
  return (value.match(/\p{Script=Han}\p{Variation_Selector}?|[^\p{Script=Han}]+/gu) ?? []).map(
    (text) => ({ text, han: isHan(text) }),
  )
}
export function hanTokens(value: string): string[] {
  const tokens = hanLayout(value)
    .filter((part) => part.han)
    .map((part) => part.text)
  return tokens.length >= 2 ? tokens : []
}
export function tiles(tokens: string[]) {
  const original = tokens.map((text, id) => ({ text, id }))
  const mixed = shuffle(original)
  if (mixed.some((tile, index) => tile.text !== tokens[index])) return mixed
  const swap = mixed.findIndex((tile) => tile.text !== mixed[0]?.text)
  if (swap > 0) [mixed[0], mixed[swap]] = [mixed[swap], mixed[0]]
  return mixed
}
export const assembled = (selection: { text: string }[], target: string) =>
  selection.map((tile) => tile.text).join('') === target

export function reviewEntries(
  library: Library,
  selected: string[],
  seen: string[],
  scope: string[],
  filter: string,
) {
  const participating = new Set(seen)
  const visible = new Set(scope)
  return library.folders
    .filter((folder) => selected.includes(folder.id))
    .flatMap((folder) => {
      const descendantsOfFolder = descendants(library.folders, [folder.id])
      const ids = [
        ...new Set(
          library.links
            .filter(
              (link) =>
                visible.has(link.folder_id) &&
                descendantsOfFolder.has(link.folder_id) &&
                participating.has(link.card_id) &&
                (filter !== 'new' || !link.reviewed),
            )
            .map((link) => link.card_id),
        ),
      ]
      return ids.length ? [{ folder_id: folder.id, card_ids: ids }] : []
    })
}

export function recordReview(library: Library, request: ReviewRequest): Library {
  const entries = request.entries.filter(
    (entry) =>
      !library.reviews.some(
        (review) => review.session_id === request.session_id && review.folder_id === entry.folder_id,
      ),
  )
  const recorded = request.completed_at ?? new Date().toISOString()
  return {
    ...library,
    reviews: [
      ...library.reviews,
      ...entries.map(({ folder_id }) => ({
        session_id: request.session_id,
        folder_id,
        created_at: recorded,
      })),
    ],
    links: library.links.map((link) =>
      entries.some(
        (entry) =>
          descendants(library.folders, [entry.folder_id]).has(link.folder_id) &&
          entry.card_ids.includes(link.card_id),
      )
        ? { ...link, reviewed: true }
        : link,
    ),
  }
}

export function importLocal(library: Library, words: Word[]) {
  const next = structuredClone(library)
  const result: ImportResult = { added: 0, updated: 0, skipped: 0, linked: 0 }
  for (const word of words) {
    let card = next.cards.find(
      (candidate) =>
        normalize(candidate.hanzi) === normalize(word.hanzi) &&
        normalize(candidate.pinyin) === normalize(word.pinyin),
    )
    if (!card) {
      const { folders: _, ...details } = word
      card = {
        ...details,
        id: crypto.randomUUID(),
        difficult: false,
        created_at: new Date().toISOString(),
      }
      next.cards.push(card)
      result.added++
    } else {
      let updated = false
      for (const field of fields.slice(2)) {
        const value =
          field === 'translation'
            ? [...new Set([...card.translation.split('; '), ...word.translation.split('; ')])].join('; ')
            : card[field] || word[field]
        if (value !== card[field]) {
          card[field] = value
          updated = true
        }
      }
      result[updated ? 'updated' : 'skipped']++
    }
    for (const path of word.folders) {
      let parent: string | null = null
      for (const name of path) {
        let folder: Folder | undefined = next.folders.find(
          (item) => item.parent_id === parent && normalize(item.name) === normalize(name),
        )
        if (!folder) {
          folder = { id: crypto.randomUUID(), name, parent_id: parent }
          next.folders.push(folder)
        }
        parent = folder.id
      }
      if (parent && !next.links.some((link) => link.folder_id === parent && link.card_id === card.id)) {
        next.links.push({ folder_id: parent, card_id: card.id, reviewed: false })
        result.linked++
      }
    }
  }
  return { next, result }
}
