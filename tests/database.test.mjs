import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { validateImport } from '../src/import-format.mjs'
const sql = await readFile(
  new URL('../supabase/migrations/202612010001_library.sql', import.meta.url),
  'utf8',
)
const scopedWrites = await readFile(
  new URL('../supabase/migrations/202612010002_scope_library_writes.sql', import.meta.url),
  'utf8',
)
const owner = '11111111-1111-4111-8111-111111111111'
const stranger = '22222222-2222-4222-8222-222222222222'
const course = 'Новый практический курс китайского языка'

test('migration secures data and supports import, nested folders, repetition and restoration', async () => {
  const database = new PGlite()
  try {
    await database.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
      $$;
      insert into auth.users values ('${owner}'),('${stranger}');
    `)
    await database.exec(sql)
    await database.exec(scopedWrites)
    for (const name of ['seed_library()', 'save_settings(jsonb)', 'restore_library(jsonb)']) {
      const { rows } = await database.query('select pg_get_functiondef($1::regprocedure) as definition', [
        'public.' + name,
      ])
      assert.match(rows[0].definition, /update library_private\.settings set [^;]+where singleton=true;/i)
    }
    await database.query('insert into library_private.owner_account(user_id) values ($1)', [owner])
    await database.exec('set role anon')
    await assert.rejects(database.query('select public.library_snapshot()'), { code: '42501' })
    await assert.rejects(database.query('select public.seed_library()'), { code: '42501' })
    await database.exec('reset role; set role authenticated')
    const login = async (user) =>
      database.query("select set_config('request.jwt.claim.sub',$1,false)", [user])
    await login(stranger)
    await assert.rejects(database.query('select public.library_snapshot()'), { code: '42501' })
    await assert.rejects(database.query('select public.seed_library()'), { code: '42501' })
    await assert.rejects(database.query("select public.import_words('[]')"), { code: '42501' })
    await login(owner)
    await assert.rejects(database.query('select * from library_private.cards'), { code: '42501' })
    const call = async (statement, args = []) => (await database.query(statement, args)).rows[0].value
    const snapshot = () => call('select public.library_snapshot() as value')
    await database.query('select public.seed_library()')
    const fresh = await snapshot()
    assert.equal(fresh.folders.length, 9)
    assert.equal(fresh.cards.length, 0)
    const courseId = fresh.folders.find((item) => item.name === course).id
    assert.deepEqual(
      fresh.folders.filter((item) => item.parent_id === courseId).map((item) => item.name).sort(),
      Array.from({ length: 8 }, (_, index) => 'Урок ' + (index + 1)),
    )
    await database.query('select public.seed_library()')
    assert.deepEqual(await snapshot(), fresh)
    await database.query('select public.save_settings($1)', [{ reverse: true, hidePinyin: false }])
    assert.deepEqual((await snapshot()).settings, { reverse: true, hidePinyin: false })
    const importCards = (words) =>
      call('select public.import_words($1) as value', [JSON.stringify(words)])
    const make = (hanzi, pinyin, translation, lesson) => ({
      hanzi,
      pinyin,
      translation,
      folders: [[course, lesson]],
    })
    const first = validateImport([make('认识', 'rènshi', 'знакомиться', 'Урок 1')])
    assert.deepEqual(await importCards(first), { added: 1, updated: 0, skipped: 0, linked: 1 })
    const state = await snapshot()
    const card = state.cards[0]
    const folder = state.folders.find((item) => item.name === 'Урок 1')
    const untouched = state.folders.find((item) => item.name === 'Урок 4')
    const child = { id: crypto.randomUUID(), parent_id: folder.id, name: 'Подборка' }
    await database.query('select public.save_folder($1)', [child])
    assert.ok((await snapshot()).folders.some((item) => item.id === child.id))
    const directCard = { ...card, id: crypto.randomUUID(), hanzi: '学习', pinyin: 'xuéxí' }
    await database.query('select public.save_card($1,$2,true)', [directCard, [child.id]])
    assert.ok((await snapshot()).links.some((item) => item.card_id === directCard.id && item.folder_id === child.id))
    await database.query('select public.remove_card($1)', [directCard.id])
    await assert.rejects(
      database.query('select public.save_folder($1)', [{ ...folder, parent_id: child.id }]),
      /внутри себя/,
    )
    await database.query('select public.save_folder($1)', [{ ...child, name: 'Новая подборка' }])
    await database.query('select public.remove_folder($1)', [child.id])
    assert.ok(!(await snapshot()).folders.some((item) => item.id === child.id))
    await database.query('select public.set_difficult($1,true)', [card.id])
    const request = {
      session_id: crypto.randomUUID(),
      completed_at: '2026-02-01T13:00:00.000Z',
      entries: [
        { folder_id: folder.id, card_ids: [card.id] },
        { folder_id: untouched.id, card_ids: [card.id] },
      ],
    }
    assert.equal(await call('select public.record_review($1) as value', [request]), 1)
    assert.equal(await call('select public.record_review($1) as value', [request]), 0)
    const more = validateImport([
      make('认识', 'rènshi', 'знать', 'Урок 2'),
      make('你好', 'nǐ hǎo', 'привет', 'Урок 1'),
    ])
    assert.deepEqual(await importCards(more), { added: 1, updated: 1, skipped: 0, linked: 2 })
    assert.deepEqual(await importCards(more), { added: 0, updated: 0, skipped: 2, linked: 0 })
    const invalid = [
      ...validateImport([make('医生', 'yīshēng', 'врач', 'Урок 2')]),
      { hanzi: '树', pinyin: 'shù', translation: 'дерево', folders: [[]] },
    ]
    await assert.rejects(importCards(invalid), /Некорректный путь/)
    const backup = await snapshot()
    assert.equal(backup.cards.length, 2)
    assert.equal(backup.reviews.length, 1)
    assert.equal(backup.reviews[0].created_at, '2026-02-01T13:00:00+00:00')
    assert.equal(backup.cards.find((item) => item.id === card.id).difficult, true)
    assert.equal(backup.links.filter((item) => item.reviewed).length, 1)
    assert.equal(backup.links.find((item) => item.reviewed).folder_id, folder.id)
    await assert.rejects(
      database.query('select public.restore_library($1)', [backup]),
      /в новой библиотеке/,
    )
    await database.exec(
      'reset role; delete from library_private.cards; delete from library_private.reviews',
    )
    await database.exec('set role authenticated')
    await login(owner)
    await database.query('select public.restore_library($1)', [backup])
    const restored = await snapshot()
    const sortLinks = (links) => links.map((item) => JSON.stringify(item)).sort()
    assert.deepEqual(sortLinks(restored.links), sortLinks(backup.links))
    assert.deepEqual(restored.reviews, backup.reviews)
    assert.deepEqual(restored.cards, backup.cards)
    assert.deepEqual(restored.settings, backup.settings)
    await database.query('select public.save_card($1,$2,false)', [
      { ...card, translation: 'знать человека', difficult: true },
      [untouched.id],
    ])
    const moved = await snapshot()
    assert.deepEqual(
      moved.links.filter((link) => link.card_id === card.id).map((link) => link.folder_id),
      [untouched.id],
    )
    await database.query('select public.remove_card($1)', [card.id])
    assert.equal((await snapshot()).reviews.length, 1)
  } finally {
    await database.close()
  }
})
