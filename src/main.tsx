import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  BookOpen,
  BookOpenText,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Ellipsis,
  Folder as FolderIcon,
  FolderOpen,
  FolderPlus,
  Layers3,
  LibraryBig,
  LogOut,
  Plus,
  Search,
  Settings2,
  Sparkles,
  Star,
  Upload,
  WifiOff,
  X,
} from 'lucide-react'
import '@fontsource-variable/manrope'
import '@fontsource/noto-serif-sc/400.css'
import './style.css'
import {
  deck,
  descendants,
  fields,
  hanTokens,
  searchable,
  textbook,
  type Card,
  type Folder,
  type Library,
  type ReviewRequest,
  type Settings,
} from './model'
import { parseCSV, validateImport } from './import-format.mjs'
import { demo, store, supabase } from './store'
import { Study, type Mode, type StudySpec } from './Study'

const names = {
  hanzi: 'Иероглифы',
  pinyin: 'Пиньинь',
  translation: 'Перевод',
  extra: 'Дополнительное значение',
  example: 'Пример на китайском',
  example_pinyin: 'Пиньинь примера',
  example_translation: 'Перевод примера',
}
const numberWords = (count: number) =>
  count +
  ' ' +
  (count % 100 >= 11 && count % 100 <= 14
    ? 'слов'
    : count % 10 === 1
      ? 'слово'
      : count % 10 >= 2 && count % 10 <= 4
        ? 'слова'
        : 'слов')
const repetitions = (count: number) =>
  count +
  ' ' +
  (count % 100 >= 11 && count % 100 <= 14 ? 'раз' : count % 10 >= 2 && count % 10 <= 4 ? 'раза' : 'раз')
type ModalState =
  | { type: 'folder'; folder?: Folder; parent?: string }
  | { type: 'word'; word?: Card }
  | { type: 'learn'; ids: string[] }
  | { type: 'transfer' }
  | { type: 'delete'; label: string; run: () => Promise<unknown>; after?: () => void; text?: string }
type Page = 'folders' | 'cards' | 'review' | 'settings'
const nav = [
  { id: 'folders', label: 'Мои папки', Icon: FolderIcon },
  { id: 'cards', label: 'Все слова', Icon: LibraryBig },
  { id: 'review', label: 'Повторение', Icon: Layers3 },
  { id: 'settings', label: 'Настройки', Icon: Settings2 },
] as const

function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark hanzi" lang="zh-Hans">
        中
      </span>
      <div>
        <strong className="hanzi" lang="zh-Hans">
          我的中文
        </strong>
        <small>Мой китайский</small>
      </div>
    </div>
  )
}
function Modal({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="dialog-inner">
        <div className="dialog-title">
          <h2>{title}</h2>
          <button className="icon-button" aria-label="Закрыть" onClick={onClose}>
            <X size={21} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
function Login({ message }: { message?: string }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      const result = await supabase!.auth.signInWithPassword({
        email: String(form.get('email')),
        password: String(form.get('password')),
      })
      if (result.error)
        setError(
          navigator.onLine
            ? 'Не удалось войти. Проверьте адрес и пароль.'
            : 'Нет соединения с интернетом.',
        )
    } catch {
      setError('Связь с сервером недоступна.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="login">
      <Brand />
      <section className="panel">
        <h1>Личный вход</h1>
        {message ? (
          <p role="status">{message}</p>
        ) : (
          <form onSubmit={submit}>
            <label>
              Электронная почта
              <input type="email" name="email" autoComplete="email" required />
            </label>
            <label>
              Пароль
              <input type="password" name="password" autoComplete="current-password" required />
            </label>
            {error && (
              <p role="alert" className="error-text">
                {error}
              </p>
            )}
            <button className="primary" disabled={busy}>
              {busy ? 'Вход…' : 'Войти'}
            </button>
          </form>
        )}
      </section>
    </main>
  )
}
function App() {
  const [owner, setOwner] = useState<string | null | undefined>(
    demo ? 'demo' : supabase ? undefined : null,
  )
  useEffect(() => {
    if (!supabase) return
    const { data } = supabase.auth.onAuthStateChange((_event, session) =>
      setOwner(session?.user.id ?? null),
    )
    return () => data.subscription.unsubscribe()
  }, [])
  if (owner === undefined) return <Login message="Проверяем вход…" />
  if (!owner)
    return <Login message={supabase ? undefined : 'Сайт ожидает подключения проекта Supabase.'} />
  return <Workspace key={owner} owner={owner} />
}
function Workspace({ owner }: { owner: string }) {
  const [library, setLibrary] = useState<Library>()
  const [page, setPage] = useState<Page>('folders')
  const [folderId, setFolderId] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<string[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [selectMode, setSelectMode] = useState(false)
  const [menu, setMenu] = useState('')
  const [search, setSearch] = useState('')
  const [modal, setModal] = useState<ModalState | null>(null)
  const [study, setStudy] = useState<StudySpec | null>(null)
  const [mode, setMode] = useState<Mode>('flash')
  const [filter, setFilter] = useState('all')
  const [size, setSize] = useState(5)
  const [error, setError] = useState('')
  const [formError, setFormError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const statusRef = useRef(0)
  const [online, setOnline] = useState(navigator.onLine)
  const [queueError, setQueueError] = useState('')
  const queueKey = 'zhongwen:pending:' + owner + ':'
  const queueRef = useRef<ReviewRequest[]>([])
  const [queued, setQueued] = useState<string[]>([])
  const sending = useRef(false)
  const refresh = useCallback(async () => {
    const sequence = ++statusRef.current
    const data = await store.read()
    if (sequence === statusRef.current) setLibrary(data)
  }, [])
  const queueUpdate = useCallback((requests: ReviewRequest[]) => {
    queueRef.current = requests
    setQueued(requests.map((request) => request.session_id))
  }, [])
  const readQueue = useCallback(() => {
    if (owner === 'demo') return
    try {
      const pending = Object.keys(localStorage)
        .filter((key) => key.startsWith(queueKey))
        .map((key) => localStorage.getItem(key))
        .filter((raw): raw is string => !!raw)
        .map((raw) => JSON.parse(raw) as ReviewRequest)
      queueUpdate(pending)
    } catch {
      setQueueError('Не удалось прочитать локальную очередь повторений.')
    }
  }, [owner, queueKey, queueUpdate])
  const flush = useCallback(
    async (foreground = false) => {
      if (!navigator.onLine || sending.current || !queueRef.current.length) return
      sending.current = true
      setQueueError('')
      try {
        while (queueRef.current.length && navigator.onLine) {
          const request = queueRef.current[0]
          await store.review(request)
          if (owner !== 'demo') localStorage.removeItem(queueKey + request.session_id)
          queueUpdate(queueRef.current.filter((item) => item.session_id !== request.session_id))
        }
      } catch (reason) {
        setQueueError('Повторения ожидают синхронизации.')
        if (foreground && owner === 'demo') throw reason
      } finally {
        sending.current = false
        if (navigator.onLine) void refresh().catch(() => {})
      }
    },
    [queueKey, queueUpdate, refresh, owner],
  )
  useEffect(() => {
    readQueue()
    let active = true
    async function start() {
      try {
        await store.seed()
        if (active) {
          await refresh()
          await flush()
        }
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : 'Связь с сервером недоступна.')
      }
    }
    void start()
    const connected = () => {
      setOnline(true)
      setError('')
      readQueue()
      void start()
    }
    const disconnected = () => setOnline(false)
    window.addEventListener('online', connected)
    window.addEventListener('offline', disconnected)
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void flush()
    }, 15000)
    const focused = () => {
      if (navigator.onLine) {
        readQueue()
        void refresh().catch(() => {})
        void flush()
      }
    }
    const storageChanged = (event: StorageEvent) => {
      if (event.key?.startsWith(queueKey)) {
        readQueue()
        void flush()
      }
    }
    window.addEventListener('storage', storageChanged)
    window.addEventListener('focus', focused)
    return () => {
      active = false
      clearInterval(timer)
      window.removeEventListener('online', connected)
      window.removeEventListener('offline', disconnected)
      window.removeEventListener('focus', focused)
      window.removeEventListener('storage', storageChanged)
    }
  }, [flush, queueKey, readQueue, refresh])
  useEffect(() => {
    if (notice) {
      const timer = setTimeout(() => setNotice(''), 5500)
      return () => clearTimeout(timer)
    }
  }, [notice])
  function open(next: ModalState) {
    setModal(next)
    setMenu('')
    setFormError('')
    if (next.type === 'learn') {
      setMode('flash')
      setFilter('all')
      setSize(5)
    }
  }
  async function mutate(action: () => Promise<unknown>, message = '', close = true, after?: () => void) {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setFormError('')
    setError('')
    let written = false
    try {
      await action()
      written = true
      if (close) setModal(null)
      after?.()
      if (message) setNotice(message)
      await refresh()
    } catch (reason) {
      const message = !navigator.onLine
        ? 'Нет соединения. Изменения не сохранены.'
        : reason instanceof Error
          ? reason.message
          : 'Не удалось сохранить изменения.'
      if (written) setError('Изменения сохранены. Не удалось обновить библиотеку.')
      else if (close) setFormError(message)
      else setError(message)
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }
  function navigate(next: Page) {
    setPage(next)
    setFolderId(null)
    setSearch('')
    setStudy(null)
    setMenu('')
    setSelected([])
    setSelectMode(false)
    window.scrollTo(0, 0)
  }
  function showFolder(id: string | null) {
    setFolderId(id)
    setPage('folders')
    setSearch('')
    setMenu('')
    window.scrollTo(0, 0)
  }
  const data = library
  const current = data?.folders.find((folder) => folder.id === folderId)
  const roots = data?.folders.filter((folder) => !folder.parent_id) ?? []
  const ordered = (folders: Folder[]) =>
    [...folders].sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }))
  const folderPath = (folder: Folder): string =>
    folder.parent_id && data?.folders.find((item) => item.id === folder.parent_id)
      ? folderPath(data.folders.find((item) => item.id === folder.parent_id)!) + ' / ' + folder.name
      : folder.name
  const filtered = (cards: Card[]) =>
    cards.filter(
      (card) =>
        !search ||
        [card.hanzi, card.pinyin, card.translation, card.extra].some((value) =>
          searchable(value).includes(searchable(search)),
        ),
    )
  function toggle(id: string) {
    setSelected((previous) =>
      previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id],
    )
  }
  function progress(id: string) {
    const history = data!.reviews.filter((item) => item.folder_id === id)
    const count = history.length
    const last = history.reduce((latest, item) =>
      item.created_at > latest ? item.created_at : latest, '')
    return (
      <div className="lesson-progress" title={last ? 'Последнее повторение: ' + new Date(last).toLocaleDateString('ru-RU') : 'Повторений пока нет'}>
        <strong>{count} {count % 100 >= 11 && count % 100 <= 14 ? 'повторений' : count % 10 === 1 ? 'повторение' : count % 10 >= 2 && count % 10 <= 4 ? 'повторения' : 'повторений'}</strong>
        <small>{last ? 'Последнее: ' + new Date(last).toLocaleDateString('ru-RU') : 'Ещё не повторяли'}</small>
      </div>
    )
  }
  function row(folder: Folder) {
    const words = deck(data!, [folder.id]).length
    return (
      <article className="lesson" key={folder.id}>
        {selectMode && (
          <input
            type="checkbox"
            className="folder-check"
            aria-label={'Выбрать ' + folder.name}
            checked={selected.includes(folder.id)}
            onChange={() => toggle(folder.id)}
          />
        )}
        <button className="lesson-name" onClick={() => showFolder(folder.id)}>
          <span className="lesson-icon">
            <FolderIcon size={20} />
          </span>
          <span>
            <strong>{folder.name}</strong>
            <small>{numberWords(words)}</small>
          </span>
        </button>
        {progress(folder.id)}
        <button className="learn-button" onClick={() => open({ type: 'learn', ids: [folder.id] })}>
          <BookOpen size={16} /> <span>Учить слова</span>
        </button>
        <div className="menu-anchor">
          <button
            className="icon-button more"
            aria-label={'Действия: ' + folder.name}
            aria-expanded={menu === folder.id}
            onClick={() => setMenu(menu === folder.id ? '' : folder.id)}
          >
            <Ellipsis size={21} />
          </button>
          {menu === folder.id && (
            <div className="popover">
              <button onClick={() => open({ type: 'folder', folder })}>Переименовать</button>
              <button onClick={() => open({ type: 'folder', parent: folder.id })}>
                Добавить вложенную папку
              </button>
              <button
                className="error-text"
                onClick={() =>
                  open({
                    type: 'delete',
                    label: folder.name,
                    text: 'Вложенные папки, их связи и история повторений будут удалены. Слова останутся в общей библиотеке.',
                    run: () => store.removeFolder(folder.id),
                  })
                }
              >
                Удалить
              </button>
            </div>
          )}
        </div>
      </article>
    )
  }
  function words(cards: Card[]) {
    const visible = filtered(cards)
    return (
      <div className="word-list">
        {visible.length ? (
          visible.map((card) => (
            <article className="word-row" key={card.id}>
              <div className="word-copy">
                <span className="hanzi" lang="zh-Hans">
                  {card.hanzi}
                </span>
                <strong>{card.pinyin}</strong>
                <span>{card.translation}</span>
              </div>
              <div className="actions">
                <button
                  aria-label="Трудное слово"
                  aria-pressed={card.difficult}
                  className={'icon-button ' + (card.difficult ? 'starred' : '')}
                  onClick={() => void mutate(() => store.difficult(card.id, !card.difficult), '', false)}
                >
                  <Star size={18} />
                </button>
                <button className="secondary" onClick={() => open({ type: 'word', word: card })}>
                  Изменить
                </button>
              </div>
            </article>
          ))
        ) : (
          <div className="panel empty">
            <FolderOpen size={29} />
            <h2>{search ? 'Ничего не найдено' : 'Здесь пока нет слов'}</h2>
            <p>{search ? 'Попробуйте другой запрос.' : 'Добавьте слово, чтобы начать повторение.'}</p>
            {!search && (
              <button className="secondary" onClick={() => open({ type: 'word' })}>
                <Plus size={17} /> Добавить слово
              </button>
            )}
          </div>
        )}
      </div>
    )
  }
  function searchBox() {
    return (
      <label className="search">
        <Search size={19} />
        <input
          aria-label="Поиск слов"
          placeholder="Иероглифы, пиньинь или перевод"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
    )
  }
  async function review(request: ReviewRequest) {
    if (!request.entries.length) throw new Error('Выберите папки для повторения.')
    if (!queueRef.current.some((item) => item.session_id === request.session_id)) {
      try {
        if (owner !== 'demo')
          localStorage.setItem(queueKey + request.session_id, JSON.stringify(request))
        queueUpdate([...queueRef.current, request])
      } catch {
        if (!navigator.onLine) throw new Error('Нет соединения, а локальное сохранение недоступно.')
        await store.review(request)
        await refresh().catch(() => {})
        return
      }
    }
    await flush(true)
  }
  function exportLibrary() {
    if (!data) return
    const blob = new Blob([JSON.stringify({ version: 1, library: data }, null, 2)], {
      type: 'application/json',
    })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'zhongwen-' + new Date().toISOString().slice(0, 10) + '.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  }
  const start = (ids: string[]) => {
    if (!data) return
    const scope = [...descendants(data.folders, ids)].filter((id) =>
      data.folders.some((folder) => folder.id === id),
    )
    const cards = deck(data, ids, filter).filter(
      (card) => mode !== 'build' || hanTokens(card.hanzi).length,
    )
    const name =
      ids.length === 1
        ? (data.folders.find((folder) => folder.id === ids[0])?.name ?? 'Повторение')
        : 'Смешанное повторение'
    setStudy({ ids, scope, name, mode, filter, size, cards })
    setModal(null)
    window.scrollTo(0, 0)
  }
  const title = page === 'cards' ? 'Все слова' : page === 'review' ? 'Повторение' : 'Настройки'
  return (
    <div className="app">
      <aside className="sidebar">
        <Brand />
        <nav aria-label="Основное меню">
          {nav.map(({ id, label, Icon }) => (
            <button
              key={id}
              className={page === id ? 'active' : ''}
              aria-current={page === id ? 'page' : undefined}
              onClick={() => navigate(id)}
            >
              <Icon size={20} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <span className="seal hanzi" lang="zh-Hans">
            学
          </span>
          <span>Личная библиотека</span>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div className="breadcrumbs">
            <button onClick={() => navigate('folders')}>Библиотека</button>
            <ChevronRight size={14} />
            <strong>{current?.name ?? (page === 'folders' ? 'Мои папки' : title)}</strong>
          </div>
          <button className="primary top-add" onClick={() => open({ type: 'word' })} disabled={!data}>
            <Plus size={19} />
            <span>Добавить слово</span>
          </button>
        </header>
        <main className="content">
          {!online && (
            <div className="status" role="status">
              <WifiOff size={17} /> Нет интернета. Повторения отправятся после подключения.
            </div>
          )}
          {queueError && (
            <div className="status" role="status">
              {queueError}{' '}
              <button className="text-button" onClick={() => void flush()}>
                Повторить отправку
              </button>
            </div>
          )}
          {error && (
            <div className="status error-text" role="alert">
              {error}{' '}
              <button
                className="text-button"
                onClick={() => {
                  setError('')
                  void store
                    .seed()
                    .then(refresh)
                    .catch((reason) => setError(String(reason.message)))
                }}
              >
                Попробовать снова
              </button>
            </div>
          )}
          {notice && (
            <div className="toast" role="status">
              <Check size={18} />
              {notice}
            </div>
          )}
          {!data && !error && <p role="status">Загружаем библиотеку…</p>}
          {data &&
            (study ? (
              <Study
                spec={study}
                library={data}
                owner={owner}
                onBack={() => setStudy(null)}
                onSave={review}
                onSettings={(value) => void mutate(() => store.settings(value), '', false)}
                onDifficult={(id, value) => void mutate(() => store.difficult(id, value), '', false)}
                queued={queued}
              />
            ) : page === 'folders' && !current ? (
              <>
                <section className="hero">
                  <div className="hero-content">
                    <span className="eyebrow">
                      <span /> ЛИЧНАЯ БИБЛИОТЕКА
                    </span>
                    <h1>Мой китайский</h1>
                    <p>
                      Открывайте уроки, добавляйте слова
                      <br className="desktop-break" /> и повторяйте их в своём темпе.
                    </p>
                  </div>
                  <div className="hero-art" aria-hidden="true">
                    <span className="art-ring" />
                    <span className="art-ring inner" />
                    <span className="hanzi art-hanzi" lang="zh-Hans">
                      中文
                    </span>
                    <span className="art-seal hanzi" lang="zh-Hans">
                      学
                    </span>
                  </div>
                </section>
                <div className="section-heading">
                  <div>
                    <h2>Мои папки</h2>
                    <p>Учебники, уроки и подборки слов</p>
                  </div>
                  <div className="actions wrap">
                    <button
                      className="secondary"
                      aria-pressed={selectMode}
                      onClick={() => {
                        setSelectMode(!selectMode)
                        setSelected([])
                      }}
                    >
                      <Layers3 size={17} /> {selectMode ? 'Отменить выбор' : 'Выбрать папки'}
                    </button>
                    <button className="primary" onClick={() => open({ type: 'folder' })}>
                      <FolderPlus size={18} /> Новая папка
                    </button>
                  </div>
                </div>
                {selectMode && (
                  <div className="status selection">
                    <span>Выбрано папок: {selected.length}</span>
                    <button
                      className="primary"
                      disabled={!selected.length}
                      onClick={() => open({ type: 'learn', ids: selected })}
                    >
                      Начать повторение
                    </button>
                  </div>
                )}
                <div className="dashboard">
                  <div className="folder-groups">
                    {ordered(roots).map((root) => {
                      const children = ordered(
                        data.folders.filter((folder) => folder.parent_id === root.id),
                      )
                      if (!children.length) return row(root)
                      const isOpen = !collapsed.includes(root.id)
                      return (
                        <section className="folder-group" key={root.id}>
                          <div className="group-head">
                            {selectMode && (
                              <input
                                type="checkbox"
                                aria-label={'Выбрать ' + root.name}
                                checked={selected.includes(root.id)}
                                onChange={() => toggle(root.id)}
                              />
                            )}
                            <span className="course-icon">
                              <BookOpenText size={23} />
                            </span>
                            <button className="group-name" onClick={() => showFolder(root.id)}>
                              <strong>{root.name}</strong>
                              <small>
                                {root.name === textbook ? 'Том 1 · ' : ''}
                                {children.length}{' '}
                                {children.length === 1
                                  ? 'папка'
                                  : children.length < 5
                                    ? 'папки'
                                    : 'папок'}{' '}
                                · {numberWords(deck(data, [root.id]).length)}
                              </small>
                            </button>
                            <div className="group-progress">{progress(root.id)}</div>
                            <button
                              className="learn-button group-learn"
                              aria-label={'Учить слова из папки «' + root.name + '»'}
                              onClick={() => open({ type: 'learn', ids: [root.id] })}
                            >
                              <BookOpen size={16} /> <span>Учить слова</span>
                            </button>
                            <button
                              className="icon-button"
                              title={isOpen ? 'Свернуть' : 'Развернуть'}
                              aria-label={isOpen ? 'Свернуть' : 'Развернуть'}
                              aria-expanded={isOpen}
                              onClick={() =>
                                setCollapsed(
                                  isOpen
                                    ? [...collapsed, root.id]
                                    : collapsed.filter((id) => id !== root.id),
                                )
                              }
                            >
                              {isOpen ? <ChevronDown size={20} /> : <ChevronRight size={20} />}
                            </button>
                          </div>
                          {isOpen && <div className="lessons">{children.map(row)}</div>}
                        </section>
                      )
                    })}
                    {!roots.length && (
                      <div className="panel empty">
                        <h2>Пока нет папок</h2>
                        <button className="secondary" onClick={() => open({ type: 'folder' })}>
                          Создать папку
                        </button>
                      </div>
                    )}
                  </div>
                  <aside className="review-guide">
                    <span className="guide-icon">
                      <Sparkles size={21} />
                    </span>
                    <h3>Как повторять слова</h3>
                    <p>Пять отметок помогают видеть, сколько раз вы возвращались к уроку.</p>
                    <div className="guide-schedule">
                      {[
                        'Первое изучение',
                        'Через 1 день',
                        'Через 3 дня',
                        'Через 7 дней',
                        'Через 14 дней',
                      ].map((label, index) => (
                        <div key={label}>
                          <i className={index === 0 ? 'filled' : ''} />
                          <span>{label}</span>
                        </div>
                      ))}
                    </div>
                    <footer>Это ориентир. Повторяйте, когда удобно.</footer>
                  </aside>
                </div>
              </>
            ) : page === 'folders' && current ? (
              <>
                <button className="text-button back" onClick={() => showFolder(current.parent_id)}>
                  <ChevronLeft size={17} />{' '}
                  {current.parent_id
                    ? data.folders.find((folder) => folder.id === current.parent_id)?.name
                    : 'Мои папки'}
                </button>
                <div className="page-heading">
                  <div>
                    <h1>{current.name}</h1>
                    <p>{numberWords(deck(data, [current.id]).length)}</p>
                    <div className="folder-page-progress">{progress(current.id)}</div>
                  </div>
                  <button className="primary" onClick={() => open({ type: 'learn', ids: [current.id] })}>
                    <BookOpen size={18} /> Учить слова
                  </button>
                </div>
                <div className="actions wrap folder-actions">
                  <button
                    className="secondary"
                    onClick={() => open({ type: 'folder', parent: current.id })}
                  >
                    <FolderPlus size={17} /> Вложенная папка
                  </button>
                  <button
                    className="secondary"
                    onClick={() => open({ type: 'folder', folder: current })}
                  >
                    Переименовать
                  </button>
                  <button
                    className="secondary"
                    onClick={() =>
                      open({
                        type: 'delete',
                        label: current.name,
                        text: 'Вложенные папки, их связи и история повторений будут удалены. Слова останутся в общей библиотеке.',
                        run: () => store.removeFolder(current.id),
                        after: () => showFolder(current.parent_id),
                      })
                    }
                  >
                    Удалить папку
                  </button>
                </div>
                {ordered(data.folders.filter((folder) => folder.parent_id === current.id)).map(row)}
                <div className="section-heading">
                  <h2>Слова в папке</h2>
                  {searchBox()}
                </div>
                {words(deck(data, [current.id]))}
              </>
            ) : page === 'cards' ? (
              <>
                <div className="page-heading">
                  <div>
                    <h1>Все слова</h1>
                    <p>{numberWords(data.cards.length)} в библиотеке</p>
                  </div>
                  <button className="secondary" onClick={() => open({ type: 'transfer' })}>
                    <Upload size={17} /> Импорт
                  </button>
                </div>
                {searchBox()}
                {words(data.cards)}
              </>
            ) : page === 'review' ? (
              <>
                <div className="page-heading">
                  <div>
                    <h1>Повторение</h1>
                    <p>Выберите одну или несколько папок.</p>
                  </div>
                  <button
                    className="primary"
                    disabled={!selected.length}
                    onClick={() => open({ type: 'learn', ids: selected })}
                  >
                    Учить слова
                  </button>
                </div>
                <div className="panel folder-picker">
                  {ordered(data.folders).map((folder) => (
                    <label className="check" key={folder.id}>
                      <input
                        type="checkbox"
                        checked={selected.includes(folder.id)}
                        onChange={() => toggle(folder.id)}
                      />
                      <span>
                        {folderPath(folder)}{' '}
                        <small>· {numberWords(deck(data, [folder.id]).length)}</small>
                      </span>
                    </label>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div className="page-heading">
                  <div>
                    <h1>Настройки</h1>
                    <p>Карточки и резервные копии библиотеки</p>
                  </div>
                </div>
                <section className="panel settings">
                  <h2>Карточки</h2>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={data.settings.reverse}
                      onChange={(event) =>
                        void mutate(
                          () => store.settings({ ...data.settings, reverse: event.target.checked }),
                          'Настройки сохранены',
                          false,
                        )
                      }
                    />{' '}
                    Начинать с русского перевода
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={data.settings.hidePinyin}
                      onChange={(event) =>
                        void mutate(
                          () => store.settings({ ...data.settings, hidePinyin: event.target.checked }),
                          'Настройки сохранены',
                          false,
                        )
                      }
                    />{' '}
                    Скрывать пиньинь до переворота
                  </label>
                </section>
                <section className="panel settings">
                  <h2>Библиотека</h2>
                  <div className="actions wrap">
                    <button className="secondary" onClick={exportLibrary}>
                      <Download size={17} /> Скачать резервную копию
                    </button>
                    <button className="secondary" onClick={() => open({ type: 'transfer' })}>
                      <Upload size={17} /> Импорт и восстановление
                    </button>
                  </div>
                </section>
                <section className="panel settings">
                  <h2>Аккаунт</h2>
                  {demo ? (
                    <p>
                      Предпросмотр. Изменения этой пробной библиотеки хранятся до обновления страницы.
                    </p>
                  ) : (
                    <button className="secondary" onClick={() => void supabase?.auth.signOut()}>
                      <LogOut size={17} /> Выйти
                    </button>
                  )}
                </section>
              </>
            ))}
        </main>
      </div>
      {modal && data && (
        <Modal
          onClose={() => {
            if (!busy) setModal(null)
          }}
          title={
            modal.type === 'folder'
              ? modal.folder
                ? 'Переименовать папку'
                : 'Новая папка'
              : modal.type === 'word'
                ? modal.word
                  ? 'Изменить слово'
                  : 'Добавить слово'
                : modal.type === 'transfer'
                  ? 'Импорт библиотеки'
                  : modal.type === 'learn'
                    ? 'Учить слова'
                    : 'Подтвердите удаление'
          }
        >
          {modal.type === 'folder' && (
            <form
              onSubmit={(event) => {
                event.preventDefault()
                const name = String(new FormData(event.currentTarget).get('name')).trim()
                if (!name) {
                  setFormError('Введите название папки.')
                  return
                }
                void mutate(
                  () =>
                    store.folder({
                      id: modal.folder?.id ?? crypto.randomUUID(),
                      name,
                      parent_id: modal.folder?.parent_id ?? modal.parent ?? null,
                    }),
                  'Папка сохранена',
                )
              }}
            >
              <label>
                Название
                <input
                  name="name"
                  defaultValue={modal.folder?.name}
                  required
                  maxLength={150}
                  autoFocus
                  placeholder="Например, Урок 9"
                />
              </label>
              <button className="primary" disabled={busy}>
                Сохранить
              </button>
            </form>
          )}
          {modal.type === 'delete' && (
            <div>
              <p>Удалить «{modal.label}»?</p>
              {modal.text && <p>{modal.text}</p>}
              <div className="actions">
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => void mutate(modal.run, 'Удалено', true, modal.after)}
                >
                  Удалить
                </button>
                <button className="secondary" disabled={busy} onClick={() => setModal(null)}>
                  Отмена
                </button>
              </div>
            </div>
          )}
          {modal.type === 'word' && (
            <WordForm
              data={data}
              word={modal.word}
              folderId={current?.id}
              busy={busy}
              path={folderPath}
              onSave={(card, ids) =>
                void mutate(() => store.card(card, ids, !modal.word), 'Слово сохранено')
              }
              onDelete={
                modal.word
                  ? () =>
                      open({
                        type: 'delete',
                        label: modal.word!.hanzi,
                        run: () => store.removeCard(modal.word!.id),
                      })
                  : undefined
              }
              onError={setFormError}
              onFolder={() => open({ type: 'folder' })}
            />
          )}
          {modal.type === 'learn' && (
            <form
              onSubmit={(event) => {
                event.preventDefault()
                start(modal.ids)
              }}
            >
              <p>
                {modal.ids.length === 1
                  ? data.folders.find((folder) => folder.id === modal.ids[0])?.name
                  : 'Выбрано папок: ' + modal.ids.length}
              </p>
              <fieldset>
                <legend>Режим</legend>
                {(
                  [
                    ['flash', 'Карточки'],
                    ['pair', 'Найди пару'],
                    ['handwrite', 'Ручной ввод — письмо пальцем'],
                  ] as const
                ).map(([id, label]) => (
                  <label className="check" key={id}>
                    <input type="radio" name="mode" checked={mode === id} onChange={() => setMode(id)} />
                    {label}
                  </label>
                ))}
              </fieldset>
              <label>
                Набор слов
                <select value={filter} onChange={(event) => setFilter(event.target.value)}>
                  <option value="all">Все слова</option>
                  <option value="new">Новые слова</option>
                  <option value="difficult">Трудные слова</option>
                </select>
              </label>
              {mode === 'pair' && (
                <label>
                  Количество пар
                  <select value={size} onChange={(event) => setSize(Number(event.target.value))}>
                    {[5, 10, 15].map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                  </select>
                </label>
              )}
              <button className="primary">Начать</button>
            </form>
          )}
          {modal.type === 'transfer' && (
            <Transfer
              busy={busy}
              onImport={(payload, restore) =>
                void mutate(async () => {
                  if (restore) {
                    if (
                      !payload ||
                      typeof payload !== 'object' ||
                      !('version' in payload) ||
                      payload.version !== 1 ||
                      !('library' in payload)
                    )
                      throw new Error('Выберите резервную копию версии 1.')
                    await store.restore(payload.library as Library)
                    setNotice('Библиотека восстановлена.')
                  } else {
                    const result = await store.import(validateImport(payload))
                    setNotice(
                      'Добавлено: ' +
                        result.added +
                        ' · Обновлено: ' +
                        result.updated +
                        ' · Пропущено: ' +
                        result.skipped +
                        ' · Новых связей: ' +
                        result.linked,
                    )
                  }
                })
              }
              onError={setFormError}
            />
          )}
          {formError && (
            <p className="error-text" role="alert">
              {formError}
            </p>
          )}
        </Modal>
      )}
    </div>
  )
}
function WordForm({
  data,
  word,
  folderId,
  onSave,
  onDelete,
  busy,
  path,
  onError,
  onFolder,
}: {
  data: Library
  word?: Card
  folderId?: string
  onSave: (card: Card, ids: string[]) => void
  onDelete?: () => void
  busy: boolean
  path: (folder: Folder) => string
  onError: (error: string) => void
  onFolder: () => void
}) {
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        const values = new FormData(event.currentTarget)
        const ids = values.getAll('folder').map(String)
        if (!ids.length) {
          onError('Выберите хотя бы одну папку.')
          return
        }
        const details = Object.fromEntries(
          fields.map((field) => {
            const value = String(values.get(field)).trim()
            return [field, field.includes('pinyin') ? value.normalize('NFC') : value]
          }),
        ) as Pick<Card, (typeof fields)[number]>
        if (!/\p{Script=Han}/u.test(details.hanzi) || !details.pinyin || !details.translation) {
          onError('Введите иероглифы, пиньинь и перевод.')
          return
        }
        onSave(
          {
            ...details,
            id: word?.id ?? crypto.randomUUID(),
            created_at: word?.created_at ?? new Date().toISOString(),
            difficult: values.has('difficult'),
          },
          ids,
        )
      }}
    >
      <div className="form-grid">
        {fields.map((field, index) => (
          <label key={field}>
            {names[field]}
            <input
              name={field}
              lang={field === 'hanzi' || field === 'example' ? 'zh-Hans' : undefined}
              defaultValue={word?.[field]}
              required={index < 3}
              maxLength={4000}
              placeholder={index < 3 ? undefined : 'Необязательно'}
            />
          </label>
        ))}
      </div>
      <fieldset>
        <legend>Папки и уроки</legend>
        <div className="folder-picker">
          {data.folders.map((folder) => (
            <label className="check" key={folder.id}>
              <input
                type="checkbox"
                name="folder"
                value={folder.id}
                defaultChecked={
                  word
                    ? data.links.some((link) => link.card_id === word.id && link.folder_id === folder.id)
                    : folder.id === folderId
                }
              />
              {path(folder)}
            </label>
          ))}
          {!data.folders.length && (
            <button className="secondary" type="button" onClick={onFolder}>
              Создать папку
            </button>
          )}
        </div>
      </fieldset>
      <label className="check">
        <input type="checkbox" name="difficult" defaultChecked={word?.difficult} /> Трудное слово
      </label>
      {word && <small>Добавлено {new Date(word.created_at).toLocaleDateString('ru-RU')}</small>}
      <div className="actions wrap">
        <button className="primary" disabled={busy}>
          Сохранить слово
        </button>
        {onDelete && (
          <button className="secondary error-text" type="button" disabled={busy} onClick={onDelete}>
            Удалить слово
          </button>
        )}
      </div>
    </form>
  )
}
function Transfer({
  busy,
  onImport,
  onError,
}: {
  busy: boolean
  onImport: (payload: unknown, restore: boolean) => void
  onError: (message: string) => void
}) {
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault()
        const values = new FormData(event.currentTarget)
        const file = values.get('file') as File
        const source = String(values.get('text')).trim()
        const restore = values.has('restore')
        try {
          if (file.size > 20_000_000) throw new Error('Файл превышает 20 МБ.')
          const body = file.size ? await file.text() : source
          if (!body) throw new Error('Выберите файл или вставьте данные.')
          const payload =
            restore || file.name.toLowerCase().endsWith('.json') || /^\s*[\[{]/.test(body)
              ? JSON.parse(body.replace(/^\uFEFF/, ''))
              : parseCSV(body)
          onImport(payload, restore)
        } catch (reason) {
          onError(
            reason instanceof SyntaxError
              ? 'В файле ошибка формата JSON.'
              : reason instanceof Error
                ? reason.message
                : 'Не удалось прочитать файл.',
          )
        }
      }}
    >
      <p>Загрузите CSV или JSON. Для CSV нужны столбцы hanzi, pinyin, translation и folder.</p>
      <label>
        Файл
        <input type="file" name="file" accept=".json,.csv,application/json,text/csv" />
      </label>
      <label>
        Или вставьте данные
        <textarea name="text" rows={4} />
      </label>
      <label className="check">
        <input type="checkbox" name="restore" /> Восстановить полную копию в пустую библиотеку
      </label>
      <button className="primary" disabled={busy}>
        {busy ? 'Импорт…' : 'Импортировать'}
      </button>
    </form>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
