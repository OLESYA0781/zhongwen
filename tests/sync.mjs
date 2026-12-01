import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { chromium } from 'playwright'

const site = 'https://zhongwen.test'
const api = 'https://api.zhongwen.test'
const owner = '11111111-1111-4111-8111-111111111111'
const expires = Math.floor(Date.now() / 1000) + 3600
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
const session = {
  access_token: [
    encode({ alg: 'HS256', typ: 'JWT' }),
    encode({ sub: owner, exp: expires, role: 'authenticated' }),
    'dGVzdA',
  ].join('.'),
  refresh_token: 'local-test-only',
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: expires,
  user: {
    id: owner,
    email: 'owner@example.test',
    aud: 'authenticated',
    role: 'authenticated',
    app_metadata: {},
    user_metadata: {},
    created_at: '2026-01-01T00:00:00Z',
  },
}
const out = await mkdtemp(join(tmpdir(), 'zhongwen-sync-'))
const db = new PGlite()
let browser
try {
  execFileSync(
    process.execPath,
    ['node_modules/vite/bin/vite.js', 'build', '--logLevel', 'error', '--outDir', out],
    {
      env: {
        ...process.env,
        VITE_SUPABASE_URL: api,
        VITE_SUPABASE_PUBLISHABLE_KEY: 'test-publishable-key',
      },
    },
  )
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
    $$;
    insert into auth.users values ('${owner}');
  `)
  await db.exec(
    await readFile(new URL('../supabase/migrations/202612010001_library.sql', import.meta.url), 'utf8'),
  )
  await db.query('insert into library_private.owner_account(user_id) values ($1)', [owner])
  await db.exec('set role authenticated')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [owner])
  await db.exec('select public.seed_library()')
  await db.query('select public.import_words($1)', [
    JSON.stringify([
      {
        hanzi: '认识',
        pinyin: 'rènshi',
        translation: 'Знакомиться',
        folders: [['Новый практический курс китайского языка', 'Урок 1']],
      },
    ]),
  ])
  browser = await chromium.launch(
    process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : undefined,
  )
  const headers = {
    'access-control-allow-origin': site,
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
  }
  const statements = {
    seed_library: 'select public.seed_library() as value',
    library_snapshot: 'select public.library_snapshot() as value',
    record_review: 'select public.record_review($1) as value',
  }
  let failMutation = true
  let reviewAttempts = 0
  async function connect(device) {
    await device.route(site + '/**', async (route) => {
      const path = new URL(route.request().url()).pathname
      await route.fulfill({ path: join(out, path === '/' ? 'index.html' : path) })
    })
    await device.route(api + '/**', async (route) => {
      const req = route.request()
      const path = new URL(req.url()).pathname
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
      if (path === '/auth/v1/token') return route.fulfill({ headers, json: session })
      if (path === '/auth/v1/user') return route.fulfill({ headers, json: session.user })
      const name = path.split('/').pop()
      const sql = statements[name]
      if (!sql || req.headers().authorization !== 'Bearer ' + session.access_token)
        return route.fulfill({ status: 403, headers, json: { message: 'Доступ запрещён' } })
      const args = []
      if (name === 'record_review') {
        reviewAttempts++
        if (failMutation) return route.abort('failed')
        args.push(req.postDataJSON().request)
      }
      const result = await db.query(sql, args)
      return route.fulfill({ headers, json: result.rows[0].value ?? null })
    })
  }
  async function login(page) {
    await page.goto(site)
    await page.getByLabel('Электронная почта').fill('owner@example.test')
    await page.getByLabel('Пароль').fill('local-test-only')
    await page.getByRole('button', { name: 'Войти', exact: true }).click()
    await page.getByRole('heading', { name: 'Мой китайский' }).waitFor()
  }
  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  const computer = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  await connect(phone)
  await connect(computer)
  const mobile = await phone.newPage()
  const desktop = await computer.newPage()
  await desktop.goto(site)
  await desktop.getByRole('heading', { name: 'Личный вход' }).waitFor()
  assert.equal(await desktop.getByRole('heading', { name: 'Мой китайский' }).count(), 0)
  await login(mobile)
  await mobile.getByRole('button', { name: /Урок 1.*1 слово/ }).click()
  await mobile.getByRole('button', { name: 'Учить слова', exact: true }).click()
  await mobile.getByRole('button', { name: 'Начать', exact: true }).click()
  await mobile.locator('.flash').click()
  await mobile.getByText('rènshi', { exact: true }).waitFor()
  await mobile.reload()
  await mobile.getByRole('button', { name: /Урок 1.*1 слово/ }).click()
  await mobile.getByRole('button', { name: 'Учить слова', exact: true }).click()
  await mobile.getByRole('button', { name: 'Начать', exact: true }).click()
  await mobile.getByText('rènshi', { exact: true }).waitFor()
  await mobile.getByRole('button', { name: 'Завершить', exact: true }).click()
  await mobile.getByRole('button', { name: 'Отметить повторение', exact: true }).click()
  await mobile.getByRole('button', { name: 'Ожидает синхронизации', exact: true }).waitFor()
  assert.ok(reviewAttempts >= 1)
  await mobile.reload()
  await mobile.getByRole('button', { name: 'Повторить отправку', exact: true }).waitFor()
  failMutation = false
  await mobile.getByRole('button', { name: 'Повторить отправку', exact: true }).click()
  const phoneLesson = mobile
    .locator('.lesson')
    .filter({ has: mobile.getByRole('button', { name: /Урок 1.*1 слово/ }) })
  await phoneLesson.getByText('Повторено 1 раз', { exact: true }).waitFor()
  assert.equal(await phoneLesson.locator('.filled').count(), 1)
  await login(desktop)
  const desktopLesson = desktop
    .locator('.lesson')
    .filter({ has: desktop.getByRole('button', { name: /Урок 1.*1 слово/ }) })
  await desktopLesson.getByText('Повторено 1 раз', { exact: true }).waitFor()
  await desktop.reload()
  await desktopLesson.getByText('Повторено 1 раз', { exact: true }).waitFor()
  console.log(
    'Два браузерных профиля и локальная SQL-база: личный вход, восстановление карточки, повторная отправка очереди, синхронизация и сохранение после перезагрузки.',
  )
} finally {
  await browser?.close()
  await db.close()
  await rm(out, { force: true, recursive: true })
}
