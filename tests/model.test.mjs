import test from 'node:test'
import assert from 'node:assert/strict'
import {
  assembled,
  deck,
  hanTokens,
  importLocal,
  initialLibrary,
  matches,
  pairDeck,
  recordReview,
  reviewEntries,
  shuffle,
  tiles,
} from '../src/model.ts'
import { parseCSV, validateImport } from '../src/import-format.mjs'

const word = (
  hanzi,
  pinyin,
  translation,
  folders = [['Новый практический курс китайского языка', 'Урок 1']],
) => ({ hanzi, pinyin, translation, folders })

test('CSV accepts BOM, embedded commas, quotes and multiline text', () => {
  const parsed = parseCSV(
    '\uFEFFhanzi,pinyin,translation,folder,example\r\n认识,rènshi,"знать, ""быть знакомым""",Курс/Урок,"第一行\r\n第二行"',
  )
  assert.equal(parsed[0].translation, 'знать, "быть знакомым"')
  assert.equal(parsed[0].example, '第一行\n第二行')
  assert.deepEqual(validateImport(parsed)[0].folders, [['Курс', 'Урок']])
  assert.throws(() => parseCSV('a,b\n1,"2'), /кавычка/)
  assert.throws(
    () => validateImport([{ hanzi: 'test', pinyin: 'a', translation: 'т', folder: 'Курс' }]),
    /иероглифы/,
  )
  assert.throws(
    () => validateImport([{ hanzi: '你', pinyin: '', translation: 'т', folder: 'Курс' }]),
    /pinyin/,
  )
})

test('idempotent import merges meanings and links with stable card and untouched progress', () => {
  const original = validateImport([word('认识', 'rènshi', 'знакомиться')])
  const first = importLocal(initialLibrary(), original)
  const id = first.next.cards[0].id
  first.next.cards[0].difficult = true
  const reviewed = recordReview(first.next, {
    session_id: 'one',
    entries: [{ folder_id: 'lesson-1', card_ids: [id] }],
  })
  const additions = validateImport([
    word('认识', 'rènshi', 'знать', [['Новый практический курс китайского языка', 'Урок 2']]),
  ])
  const second = importLocal(reviewed, additions)
  assert.deepEqual(second.result, { added: 0, updated: 1, skipped: 0, linked: 1 })
  assert.deepEqual(importLocal(second.next, additions).result, {
    added: 0,
    updated: 0,
    skipped: 1,
    linked: 0,
  })
  assert.equal(second.next.cards[0].id, id)
  assert.equal(second.next.cards[0].difficult, true)
  assert.equal(second.next.reviews.length, 1)
  assert.equal(deck(second.next, ['lesson-1'], 'new').length, 0)
  assert.equal(deck(second.next, ['lesson-2'], 'new').length, 1)
  assert.equal(deck(second.next, ['course', 'lesson-1']).length, 1)
})

test('repeat credits require participating cards and count once per session and folder', () => {
  const { next } = importLocal(initialLibrary(), validateImport([word('学习', 'xuéxí', 'учиться')]))
  const id = next.cards[0].id
  const entries = reviewEntries(next, ['lesson-1', 'lesson-2'], [id], ['lesson-1', 'lesson-2'], 'all')
  assert.deepEqual(entries, [{ folder_id: 'lesson-1', card_ids: [id] }])
  const request = { session_id: 'one', entries, completed_at: '2026-03-01T10:00:00Z' }
  const once = recordReview(next, request)
  assert.equal(recordReview(once, request).reviews.length, 1)
  assert.equal(once.reviews[0].created_at, request.completed_at)
  let current = once
  for (let index = 0; index < 7; index++)
    current = recordReview(current, { session_id: 'repeat-' + index, entries })
  assert.equal(current.reviews.length, 8)
})

test('pair game uses a small set, avoids ambiguous choices and scores by IDs', () => {
  const { next } = importLocal(
    initialLibrary(),
    validateImport([
      word('学习', 'xuéxí', 'учиться'),
      word('学', 'xué', 'учиться'),
      word('学习', 'xuéxí a', 'изучать'),
      word('医生', 'yīshēng', 'врач'),
    ]),
  )
  for (let index = 0; index < 20; index++) {
    const { left, right } = pairDeck(next.cards, 15)
    assert.equal(left.length, 3)
    assert.deepEqual(left.map((card) => card.id).sort(), right.map((card) => card.id).sort())
    assert.equal(new Set(left.map((card) => card.hanzi)).size, 3)
    assert.equal(new Set(left.map((card) => card.translation)).size, 3)
    assert.equal(matches(left[0].id, left[0].id), true)
    assert.equal(matches(left[0].id, left[1].id), false)
  }
  assert.deepEqual(
    shuffle([1, 2, 3], () => 0),
    [2, 3, 1],
  )
})

test('word-building retains whole Han characters and independent repeated tiles', () => {
  assert.deepEqual(hanTokens('人'), [])
  assert.deepEqual(hanTokens('你好！'), ['你', '好'])
  assert.deepEqual(hanTokens('𠀀人'), ['𠀀', '人'])
  assert.deepEqual(hanTokens('人\u{E0100}山'), ['人\u{E0100}', '山'])
  const target = '人人有责'
  const mixed = tiles(hanTokens(target))
  assert.equal(new Set(mixed.map((tile) => tile.id)).size, 4)
  assert.equal(mixed.filter((tile) => tile.text === '人').length, 2)
  assert.equal(assembled(mixed, target), false)
  assert.equal(
    assembled(
      [...mixed].sort((a, b) => a.id - b.id),
      target,
    ),
    true,
  )
  assert.equal(assembled(tiles(hanTokens('人人')), '人人'), true)
})
