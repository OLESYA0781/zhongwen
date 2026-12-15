import { useEffect, useRef, useState } from 'react'

type Writer = {
  quiz: (options?: Record<string, unknown>) => void
  cancelQuiz: () => void
  hideCharacter: () => void
  showHint: () => void
}
type WriterAPI = {
  create: (element: HTMLElement, character: string, options: Record<string, unknown>) => Writer
}
declare global {
  interface Window { HanziWriter?: WriterAPI }
}
let loading: Promise<WriterAPI> | undefined
function loadWriter(): Promise<WriterAPI> {
  if (window.HanziWriter) return Promise.resolve(window.HanziWriter)
  if (!loading) loading = new Promise<WriterAPI>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://cdn.jsdelivr.net/npm/hanzi-writer@3/dist/hanzi-writer.min.js'
    script.onload = () => window.HanziWriter ? resolve(window.HanziWriter) : reject(new Error('Тренажёр не загрузился'))
    script.onerror = () => reject(new Error('Не удалось загрузить проверку черт. Проверьте подключение к интернету.'))
    document.head.appendChild(script)
  }).catch((error) => { loading = undefined; throw error })
  return loading!
}
const characters = (value: string) => Array.from(value).filter((character) => /\p{Script=Han}/u.test(character))

export function Handwriting({ hanzi, translation, onNext, last }: {
  hanzi: string
  translation: string
  onNext: () => void
  last: boolean
}) {
  const chars = characters(hanzi)
  const [index, setIndex] = useState(0)
  const [done, setDone] = useState(false)
  const [mistakes, setMistakes] = useState(0)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [hints, setHints] = useState(0)
  const host = useRef<HTMLDivElement>(null)
  const writer = useRef<Writer | null>(null)
  useEffect(() => {
    setIndex(0)
    setDone(false)
    setMistakes(0)
    setError('')
    setRetry(0)
    setHints(0)
  }, [hanzi])
  useEffect(() => {
    if (!host.current || !chars[index]) return
    let cancelled = false
    const node = host.current
    node.replaceChildren()
    setError('')
    setDone(false)
    setHints(0)
    writer.current = null
    loadWriter().then((api) => {
      if (cancelled) return
      const size = Math.min(320, Math.max(220, Math.floor(node.getBoundingClientRect().width || 300)))
      const instance = api.create(node, chars[index], {
        width: size, height: size, padding: 14,
        showOutline: false, showCharacter: false,
        showHintAfterMisses: 9999, highlightOnComplete: false,
        drawingWidth: 7, strokeColor: '#923b35',
        drawingColor: '#923b35',
        charDataLoader: (char: string, onLoad: (data: unknown) => void, onError: (reason: unknown) => void) => {
          fetch('https://cdn.jsdelivr.net/npm/hanzi-writer-data@latest/' + encodeURIComponent(char) + '.json')
            .then((response) => { if (!response.ok) throw new Error('Нет данных для этого иероглифа'); return response.json() })
            .then(onLoad).catch(onError)
        },
      })
      writer.current = instance
      instance.quiz({
        showHintAfterMisses: 9999,
        leniency: 1.65,
        onMistake: () => { if (!cancelled) setMistakes((value) => value + 1) },
        onComplete: () => { if (!cancelled) setDone(true) },
      })
    }).catch((reason) => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Ошибка загрузки') })
    return () => { cancelled = true; writer.current?.cancelQuiz(); writer.current = null; node.replaceChildren() }
  }, [hanzi, index, retry])
  return (
    <div className="panel game handwriting">
      <p>Напишите иероглиф по памяти. Порядок и направление черт проверяются автоматически.</p>
      <h2>{translation}</h2>
      <p>Иероглиф {index + 1} из {chars.length}</p>
      <div className="handwriting-paper" aria-label="Поле для письма пальцем или стилусом">
        <div ref={host} className="handwriting-canvas" />
      </div>
      {error ? <p className="error-text" role="alert">{error}</p> :
        <p aria-live="polite">{done ? 'Верно! Все черты написаны в правильном порядке.' :
          mistakes ? 'Неверная черта — попробуйте ещё раз. Ошибок: ' + mistakes : 'Пишите пальцем, стилусом или мышью.'}</p>}
      {hints > 0 && <p>Подсказок использовано: {hints}</p>}
      <div className="actions wrap build-actions">
        <button className="secondary" disabled={done || !!error} onClick={() => {
          writer.current?.showHint()
          setHints((value) => value + 1)
        }}>Подсказать следующую черту</button>
        <button className="secondary" onClick={() => { setMistakes(0); setRetry((value) => value + 1) }}>Начать заново</button>
        {done && <button className="primary" onClick={() => {
          if (index + 1 < chars.length) { setIndex(index + 1); setMistakes(0) }
          else onNext()
        }}>{index + 1 < chars.length ? 'Следующий иероглиф' : last ? 'Завершить' : 'Следующее слово'}</button>}
      </div>
    </div>
  )
}
