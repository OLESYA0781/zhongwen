import { createClient } from '@supabase/supabase-js'
import {
  descendants,
  fields,
  importLocal,
  initialLibrary,
  normalize,
  recordReview,
  type Card,
  type Folder,
  type Library,
  type ReviewRequest,
  type Settings,
  type Word,
  type ImportResult,
} from './model'
const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
export const demo = import.meta.env.DEV && import.meta.env.VITE_DEMO === 'true'
export const supabase = url && key && !demo ? createClient(url, key) : null
let memory = initialLibrary()
const clone = <T>(value: T) => structuredClone(value)
async function rpc<T>(name: string, params: Record<string, unknown> = {}): Promise<T> {
  if (!supabase) throw new Error('Подключение к базе не настроено.')
  const { data, error } = await supabase.rpc(name, params)
  if (error?.code === '23505') throw new Error('Такая запись уже существует.')
  if (error && (!navigator.onLine || /failed to fetch|networkerror|load failed/i.test(error.message))) {
    throw new Error('Нет связи с базой. Попробуйте снова после восстановления соединения.')
  }
  if (error) throw new Error(error.message)
  return data as T
}
export const store = {
  async read(): Promise<Library> {
    return demo ? clone(memory) : rpc('library_snapshot')
  },
  async seed() {
    if (!demo) await rpc('seed_library')
  },
  async folder(folder: Folder) {
    if (!demo) return rpc('save_folder', { item: folder })
    if (
      memory.folders.some(
        (item) =>
          item.id !== folder.id &&
          item.parent_id === folder.parent_id &&
          normalize(item.name) === normalize(folder.name),
      )
    )
      throw new Error('Такая папка уже существует.')
    const index = memory.folders.findIndex((item) => item.id === folder.id)
    if (index < 0) memory.folders.push(folder)
    else memory.folders[index] = folder
  },
  async removeFolder(id: string) {
    if (!demo) return rpc('remove_folder', { target: id })
    const ids = descendants(memory.folders, [id])
    memory.folders = memory.folders.filter((item) => !ids.has(item.id))
    memory.links = memory.links.filter((item) => !ids.has(item.folder_id))
    memory.reviews = memory.reviews.filter((item) => !ids.has(item.folder_id))
  },
  async card(card: Card, folderIds: string[], create: boolean) {
    if (!demo) return rpc('save_card', { item: card, folder_ids: folderIds, is_new: create })
    const existing = memory.cards.find(
      (item) =>
        normalize(item.hanzi) === normalize(card.hanzi) &&
        normalize(item.pinyin) === normalize(card.pinyin) &&
        item.id !== card.id,
    )
    if (existing && !create) throw new Error('Такая карточка уже есть в библиотеке.')
    if (existing) {
      const meanings = [
        ...new Set([...existing.translation.split('; '), ...card.translation.split('; ')]),
      ]
      existing.translation = meanings.join('; ')
      for (const field of fields.slice(3)) if (!existing[field]) existing[field] = card[field]
      card = existing
    } else {
      const index = memory.cards.findIndex((item) => item.id === card.id)
      if (index < 0) memory.cards.push(card)
      else memory.cards[index] = card
    }
    if (!create)
      memory.links = memory.links.filter(
        (link) => link.card_id !== card.id || folderIds.includes(link.folder_id),
      )
    for (const id of folderIds)
      if (!memory.links.some((link) => link.card_id === card.id && link.folder_id === id))
        memory.links.push({ folder_id: id, card_id: card.id, reviewed: false })
  },
  async difficult(id: string, value: boolean) {
    if (!demo) return rpc('set_difficult', { target: id, value })
    const card = memory.cards.find((item) => item.id === id)
    if (card) card.difficult = value
  },
  async removeCard(id: string) {
    if (!demo) return rpc('remove_card', { target: id })
    memory.cards = memory.cards.filter((item) => item.id !== id)
    memory.links = memory.links.filter((item) => item.card_id !== id)
  },
  async settings(settings: Settings) {
    if (!demo) return rpc('save_settings', { item: settings })
    memory.settings = settings
  },
  async review(request: ReviewRequest) {
    if (!demo) return rpc('record_review', { request })
    memory = recordReview(memory, request)
  },
  async import(words: Word[]): Promise<ImportResult> {
    if (!demo) return rpc('import_words', { words })
    const { next, result } = importLocal(memory, words)
    memory = next
    return result
  },
  async restore(snapshot: Library) {
    if (!demo) return rpc('restore_library', { snapshot })
    if (memory.cards.length || memory.reviews.length)
      throw new Error('Для восстановления нужна пустая библиотека.')
    memory = clone(snapshot)
  },
}
