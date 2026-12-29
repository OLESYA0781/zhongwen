import { useEffect, useRef, useState } from 'react'
import { Handwriting } from './Handwriting'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Shuffle,
  Star,
  Undo2,
} from 'lucide-react'
import {
  assembled,
  hanLayout,
  hanTokens,
  matches,
  pairDeck,
  reviewEntries,
  shuffle,
  tiles,
  type Card,
  type Library,
  type ReviewRequest,
  type Settings,
} from './model'

export type Mode = 'flash' | 'pair' | 'build' | 'handwrite'
export type StudySpec = {
  ids: string[]
  scope: string[]
  name: string
  mode: Mode
  filter: string
  size: number
  cards: Card[]
}
type Run = {
  id: string
  order: string[]
  right: string[]
  index: number
  flipped: boolean
  completed: boolean
  found: string[]
  selected: number[]
  tileOrder: number[]
  seen: string[]
  credited: string[]
}
const keyFor = (owner: string, spec: StudySpec) =>
  'zhongwen:study:' + owner + ':' + JSON.stringify([spec.ids, spec.mode, spec.filter, spec.size])
function initialize(spec: StudySpec): Run {
  const pair = spec.mode === 'pair' ? pairDeck(spec.cards, spec.size) : null
  const order =
    pair?.left.map((card) => card.id) ??
    (spec.mode === 'build' ? shuffle(spec.cards) : spec.cards).map((card) => card.id)
  const first = spec.cards.find((card) => card.id === order[0])
  return {
    id: crypto.randomUUID(),
    order,
    right: pair?.right.map((card) => card.id) ?? [],
    index: 0,
    flipped: false,
    completed: false,
    found: [],
    selected: [],
    tileOrder:
      first && spec.mode === 'build' ? tiles(hanTokens(first.hanzi)).map((tile) => tile.id) : [],
    seen: order.slice(0, 1),
    credited: [],
  }
}

export function Study({
  spec,
  library,
  owner,
  onBack,
  onSave,
  onSettings,
  onDifficult,
  queued,
}: {
  spec: StudySpec
  library: Library
  owner: string
  onBack: () => void
  onSave: (request: ReviewRequest) => Promise<void>
  onSettings: (settings: Settings) => void
  onDifficult: (id: string, value: boolean) => void
  queued: string[]
}) {
  const key = keyFor(owner, spec)
  const [run, setRun] = useState<Run>(() => {
    try {
      const raw = owner === 'demo' ? null : localStorage.getItem(key)
      if (raw) {
        const saved = JSON.parse(raw) as Run
        if (
          !saved.completed &&
          saved.order.length &&
          saved.order.every((id) => spec.cards.some((card) => card.id === id))
        )
          return saved
      }
    } catch {
      /* Start a fresh session if the local draft cannot be read. */
    }
    return initialize(spec)
  })
  const [left, setLeft] = useState('')
  const [wrong, setWrong] = useState('')
  const [credit, setCredit] = useState<string[]>([])
  const autoSaved = useRef<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  useEffect(() => {
    if (owner !== 'demo')
      try {
        localStorage.setItem(key, JSON.stringify(run))
      } catch {
        /* The active session remains available in memory. */
      }
  }, [key, owner, run])
  useEffect(() => {
    if (!wrong) return
    const timer = setTimeout(() => {
      setWrong('')
      setLeft('')
    }, 460)
    return () => clearTimeout(timer)
  }, [wrong])
  const words = new Map(
    spec.cards.map((card) => [card.id, library.cards.find((item) => item.id === card.id) ?? card]),
  )
  const word = words.get(run.order[run.index])
  const tokens = spec.mode === 'build' && word ? hanTokens(word.hanzi) : []
  const answer = run.selected.map((id) => ({ text: tokens[id], id }))
  const correct = !!word && answer.length === tokens.length && assembled(answer, tokens.join(''))
  const full = answer.length === tokens.length
  const seen = spec.mode === 'pair' ? run.found : run.seen
  const eligible = reviewEntries(library, spec.ids, seen, spec.scope, 'all')
  const saved =
    run.credited.length > 0 ||
    queued.includes(run.id) ||
    library.reviews.some((review) => review.session_id === run.id)
  function jump(index: number) {
    if (index === run.order.length) {
      setRun({ ...run, completed: true })
      return
    }
    const id = run.order[index]
    const next = words.get(id)
    setRun({
      ...run,
      index,
      flipped: false,
      selected: [],
      tileOrder:
        next && spec.mode === 'build' ? tiles(hanTokens(next.hanzi)).map((tile) => tile.id) : [],
      seen: [...new Set([...run.seen, id])],
    })
  }
  function reset() {
    setRun(initialize(spec))
    setCredit([])
    setLeft('')
    setWrong('')
    setSaveError('')
    autoSaved.current = null
  }
  function choose(right: string) {
    if (!left || wrong || run.found.includes(right)) return
    if (!matches(left, right)) {
      setWrong(right)
      return
    }
    const found = [...run.found, left]
    setLeft('')
    setRun({ ...run, found })
  }
  async function save() {
    setSaving(true)
    setSaveError('')
    const entries = eligible.filter((entry) => spec.ids.length === 1 || credit.includes(entry.folder_id))
    try {
      await onSave({ session_id: run.id, completed_at: new Date().toISOString(), entries })
      setRun((previous) => ({ ...previous, credited: entries.map((entry) => entry.folder_id) }))
    } catch (error) {
      autoSaved.current = null
      setSaveError(error instanceof Error ? error.message : 'Повторение не сохранено.')
    } finally {
      setSaving(false)
    }
  }
  // A finished single-folder session is saved automatically, once per session.
  useEffect(() => {
    if (!run.completed || spec.ids.length !== 1 || !eligible.length || saved ||
        saving || autoSaved.current === run.id) return
    autoSaved.current = run.id
    void save().catch(() => { autoSaved.current = null })
  }, [run.completed, run.id, spec.ids.length, eligible.length, saved, saving])
  const title = { flash: 'Карточки', pair: 'Найди пару', build: 'Собери слово', handwrite: 'Ручной ввод' }[spec.mode]
  const count = spec.mode === 'pair' ? run.found.length : run.index + 1
  const completed = run.completed
  return (
    <section className="study">
      <button className="text-button back" onClick={onBack}>
        <ArrowLeft size={17} /> {spec.name}
      </button>
      <div className="page-heading">
        <div>
          <h1>{title}</h1>
          <p>{spec.name}</p>
        </div>
        {!completed && (
          <span className="badge">
            {run.order.length ? count : 0} / {run.order.length}
          </span>
        )}
      </div>
      {!run.order.length ? (
        <div className="panel empty">
          <h2>Здесь пока нет подходящих слов</h2>
          <p>
            {spec.mode === 'build'
              ? 'Для игры нужны слова из двух или более иероглифов.'
              : 'Добавьте слова в папку или выберите другой набор.'}
          </p>
          <button className="secondary" onClick={onBack}>
            Вернуться
          </button>
        </div>
      ) : completed ? (
        <div className="panel empty completion">
          <span className="completion-mark">
            <Check />
          </span>
          <h2>
            {spec.mode === 'pair'
              ? 'Все пары найдены!'
              : spec.mode === 'build'
                ? 'Задания завершены!'
                : 'Все карточки просмотрены'}
          </h2>
          {spec.ids.length > 1 && eligible.length > 0 && !saved && (
            <fieldset>
              <legend>Каким папкам засчитать повторение?</legend>
              {eligible.map((entry) => (
                <label className="check" key={entry.folder_id}>
                  <input
                    type="checkbox"
                    checked={credit.includes(entry.folder_id)}
                    onChange={(event) =>
                      setCredit(
                        event.target.checked
                          ? [...credit, entry.folder_id]
                          : credit.filter((id) => id !== entry.folder_id),
                      )
                    }
                  />
                  {library.folders.find((folder) => folder.id === entry.folder_id)?.name}
                </label>
              ))}
            </fieldset>
          )}
          {spec.ids.length === 1 && <p>После завершения повторение автоматически сохраняется в истории урока.</p>}
          {saveError && <p role="alert">{saveError}</p>}
          <div className="actions wrap">
            {eligible.length > 0 && (
              <button
                className="primary"
                disabled={saving || saved || (spec.ids.length > 1 && !credit.length)}
                onClick={save}
              >
                <Check size={17} />
                {queued.includes(run.id)
                  ? 'Ожидает синхронизации'
                  : saved
                    ? 'Повторение отмечено'
                    : saving
                      ? 'Сохранение…'
                      : 'Отметить повторение'}
              </button>
            )}
            <button className="secondary" onClick={reset}>
              <RotateCcw size={16} /> {spec.mode === 'pair' ? 'Сыграть ещё раз' : 'Повторить ещё раз'}
            </button>
            <button className="text-button" onClick={onBack}>
              Вернуться в папку
            </button>
          </div>
        </div>
      ) : (
        <>
          {spec.mode === 'flash' && word && (
            <>
              <div className="actions wrap study-controls">
                <label className="select-label">
                  Направление{' '}
                  <select
                    aria-label="Направление"
                    value={String(library.settings.reverse)}
                    onChange={(event) => {
                      onSettings({ ...library.settings, reverse: event.target.value === 'true' })
                      setRun({ ...run, flipped: false })
                    }}
                  >
                    <option value="false">Китайский → русский</option>
                    <option value="true">Русский → китайский</option>
                  </select>
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={library.settings.hidePinyin}
                    onChange={(event) =>
                      onSettings({ ...library.settings, hidePinyin: event.target.checked })
                    }
                  />
                  Скрывать пиньинь
                </label>
                <button
                  className="secondary"
                  onClick={() => {
                    const order = shuffle(run.order)
                    setRun({ ...run, index: 0, order, seen: [order[0]], flipped: false })
                  }}
                >
                  <Shuffle size={16} /> Перемешать
                </button>
              </div>
              <div className="flash-shell">
                <button
                  aria-pressed={word.difficult}
                  className={'icon-button star ' + (word.difficult ? 'starred' : '')}
                  aria-label="Трудное слово"
                  title="Трудное слово"
                  onClick={() => onDifficult(word.id, !word.difficult)}
                >
                  <Star size={23} />
                </button>
                <button className="flash" onClick={() => setRun({ ...run, flipped: !run.flipped })}>
                  {library.settings.reverse === run.flipped && (
                    <span className="hanzi flash-hanzi" lang="zh-Hans">
                      {word.hanzi}
                    </span>
                  )}
                  {(run.flipped || (!library.settings.reverse && !library.settings.hidePinyin)) && (
                    <span className="pinyin">{word.pinyin}</span>
                  )}
                  {!library.settings.reverse === run.flipped && (
                    <span className="translation">{word.translation}</span>
                  )}
                  {run.flipped && word.extra && <span>{word.extra}</span>}
                  {run.flipped && word.example && (
                    <span className="example">
                      <strong className="hanzi" lang="zh-Hans">
                        {word.example}
                      </strong>
                      {word.example_pinyin && <span>{word.example_pinyin}</span>}
                      {word.example_translation && <span>{word.example_translation}</span>}
                    </span>
                  )}
                  <small>
                    <RotateCcw size={15} /> Нажмите, чтобы перевернуть
                  </small>
                </button>
              </div>
              <div className="actions between">
                <button className="secondary" disabled={!run.index} onClick={() => jump(run.index - 1)}>
                  <ChevronLeft size={18} /> Предыдущая
                </button>
                <button className="primary" onClick={() => jump(run.index + 1)}>
                  {run.index === run.order.length - 1 ? 'Завершить' : 'Следующая'}{' '}
                  <ChevronRight size={18} />
                </button>
              </div>
            </>
          )}
          {spec.mode === 'pair' && (
            <div className="panel game">
              <p>Выберите иероглиф слева и его перевод справа.</p>
              <div
                className="pair-grid"
                style={{ gridTemplateRows: 'auto repeat(' + run.order.length + ', minmax(59px, auto))' }}
              >
                <div style={{ gridRow: 'span ' + (run.order.length + 1) }}>
                  <h3>Китайский</h3>
                  {run.order.map((id) => (
                    <button
                      key={id}
                      disabled={run.found.includes(id) || !!wrong}
                      aria-pressed={left === id}
                      className={
                        'tile hanzi ' +
                        (run.found.includes(id)
                          ? 'found'
                          : left === id
                            ? wrong
                              ? 'wrong'
                              : 'selected'
                            : '')
                      }
                      lang="zh-Hans"
                      onClick={() => setLeft(id)}
                    >
                      {words.get(id)?.hanzi}
                    </button>
                  ))}
                </div>
                <div style={{ gridRow: 'span ' + (run.order.length + 1) }}>
                  <h3>Русский</h3>
                  {run.right.map((id) => (
                    <button
                      key={id}
                      disabled={run.found.includes(id) || !!wrong}
                      className={
                        'tile ' + (run.found.includes(id) ? 'found' : wrong === id ? 'wrong' : '')
                      }
                      onClick={() => choose(id)}
                    >
                      {words.get(id)?.translation}
                    </button>
                  ))}
                </div>
              </div>
              <p aria-live="polite">
                {wrong
                  ? 'Попробуйте другую пару'
                  : run.found.length === run.order.length
                    ? 'Все пары найдены!'
                    : ''}
              </p>
              {run.found.length === run.order.length && (
                <button className="primary" onClick={() => setRun({ ...run, completed: true })}>
                  Завершить <Check size={17} />
                </button>
              )}
            </div>
          )}
          {spec.mode === 'handwrite' && word && (
            <Handwriting key={word.id} hanzi={word.hanzi} translation={word.translation} last={run.index === run.order.length - 1} onNext={() => jump(run.index + 1)} />
          )}
          {spec.mode === 'build' && word && (
            <div className="panel game build-game">
              <p>Соберите слово из иероглифов.</p>
              <h2>{word.translation}</h2>
              <div className="build-slots" aria-label="Ваш ответ">
                {hanLayout(word.hanzi).map(({ han, text }, index, parts) => (
                  <span className={han ? 'hanzi slot' : 'hanzi literal'} key={index}>
                    {han ? answer[parts.slice(0, index).filter((part) => part.han).length]?.text : text}
                  </span>
                ))}
              </div>
              <p className={correct ? 'success' : full ? 'error-text' : ''} aria-live="polite">
                {correct ? 'Правильно!' : full ? 'Попробуй ещё раз' : 'Выберите иероглифы по порядку'}
              </p>
              <div className="build-slots">
                {run.tileOrder
                  .filter((id) => id < tokens.length)
                  .map((id) => (
                    <button
                      className="tile hanzi"
                      key={id}
                      disabled={run.selected.includes(id) || full}
                      onClick={() => setRun({ ...run, selected: [...run.selected, id] })}
                    >
                      {tokens[id]}
                    </button>
                  ))}
              </div>
              <div className="actions wrap build-actions">
                <button
                  className="secondary"
                  disabled={!answer.length}
                  onClick={() => setRun({ ...run, selected: run.selected.slice(0, -1) })}
                >
                  <Undo2 size={17} /> Удалить последний
                </button>
                <button
                  className="secondary"
                  disabled={!answer.length}
                  onClick={() => setRun({ ...run, selected: [] })}
                >
                  <RotateCcw size={17} /> Сбросить
                </button>
                <button className="primary" onClick={() => jump(run.index + 1)}>
                  {run.index === run.order.length - 1 ? 'Завершить' : 'Следующее задание'}{' '}
                  <ArrowRight size={17} />
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}
