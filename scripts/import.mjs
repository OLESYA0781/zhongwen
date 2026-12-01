import { readFile } from 'node:fs/promises'
import { createClient } from '@supabase/supabase-js'
import { validateImport } from '../src/import-format.mjs'

async function main() {
  const args = process.argv.slice(2)
  const check = args.includes('--check')
  const paths = args.filter((arg) => arg !== '--check')
  if (paths.length !== 1) throw new Error('npm run import -- [--check] путь-к-файлу.json')
  const words = validateImport(JSON.parse((await readFile(paths[0], 'utf8')).replace(/^\uFEFF/, '')))
  if (check) {
    console.log('Проверено карточек:', words.length)
    return
  }
  const {
    SUPABASE_URL: url,
    SUPABASE_PUBLISHABLE_KEY: key,
    IMPORT_EMAIL: email,
    IMPORT_PASSWORD: password,
  } = process.env
  if (!url || !key || !email || !password)
    throw new Error('Укажите параметры отдельного проекта и владельца в .env.import.')
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  const { error: authError } = await client.auth.signInWithPassword({ email, password })
  if (authError) throw new Error('Не удалось войти в Supabase с учётной записью владельца.')
  try {
    const { data, error } = await client.rpc('import_words', { words })
    if (error)
      throw new Error(
        'Supabase не подтвердил импорт. Код: ' +
          (error.code || 'network') +
          '. Проверьте соединение и права владельца. Повторный запуск безопасен.',
      )
    console.log(
      'Добавлено:',
      data.added,
      'Обновлено:',
      data.updated,
      'Пропущено:',
      data.skipped,
      'Новых связей:',
      data.linked,
    )
  } finally {
    await client.auth.signOut({ scope: 'local' }).catch(() => {})
  }
}
main().catch((error) => {
  console.error(error instanceof SyntaxError ? 'Некорректный JSON.' : error.message)
  process.exitCode = 1
})
