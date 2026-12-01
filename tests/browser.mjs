import assert from 'node:assert/strict'
import { chromium } from 'playwright'
const browser = await chromium.launch(
  process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : undefined,
)
const mobile = await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 1,
})
const page = await mobile.newPage()
const failures = []
page.on('pageerror', (error) => failures.push(error.message))
const button = (name, root = page) => root.getByRole('button', { name, exact: true })
const dialog = page.getByRole('dialog')
const wait = (locator) => locator.waitFor({ state: 'visible' })
async function saveFolder(name) {
  await dialog.getByLabel('Название').fill(name)
  await button('Сохранить', dialog).click()
  await dialog.waitFor({ state: 'hidden' })
}
async function learn(mode = 'Карточки', filter = 'Все слова') {
  await button('Учить слова').first().click()
  if (mode !== 'Карточки') await dialog.getByRole('radio', { name: mode }).check()
  await dialog.getByLabel('Набор слов').selectOption({ label: filter })
  await button('Начать', dialog).click()
  await wait(page.getByRole('heading', { name: mode, exact: true }))
}
try {
  await page.goto(process.env.UI_URL || 'http://localhost:3000/')
  await wait(page.getByRole('heading', { name: 'Мой китайский' }))
  assert.equal(await page.locator('.lesson').count(), 8)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  if (process.env.UI_SCREENSHOT) {
    const desktop = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
    await desktop.goto(process.env.UI_URL || 'http://localhost:3000/')
    await wait(desktop.getByRole('heading', { name: 'Мой китайский' }))
    await desktop.evaluate(() => document.fonts.ready)
    await desktop.screenshot({ path: process.env.UI_SCREENSHOT })
    await desktop.close()
  }
  await button('Новая папка').click()
  await saveFolder('Моя коллекция')
  await page.getByRole('button', { name: /Моя коллекция.*0 слов/ }).click()
  await button('Вложенная папка').click()
  await saveFolder('Вложенная')
  await button('Переименовать').click()
  await saveFolder('Проба')
  await wait(page.getByRole('heading', { name: 'Проба' }))
  await button('Удалить папку').click()
  await button('Удалить', dialog).click()
  await dialog.waitFor({ state: 'hidden' })
  await button('Все слова').click()
  await button('Импорт').click()
  const csv =
    'hanzi,pinyin,translation,folder\n人人有责,rénrén yǒuzé,Каждый несёт ответственность,Новый практический курс китайского языка/Урок 1\n你好,nǐ hǎo,Привет,Новый практический курс китайского языка/Урок 1\n水,shuǐ,Вода,Новый практический курс китайского языка/Урок 2'
  await dialog.getByLabel('Или вставьте данные').fill(csv)
  await button('Импортировать', dialog).click()
  await wait(page.getByRole('status').filter({ hasText: 'Добавлено: 3' }))
  await page.getByRole('textbox', { name: 'Поиск слов' }).fill('ni hao')
  assert.equal(await page.locator('.word-row').count(), 1)
  await button('Изменить').click()
  await dialog.getByLabel('Перевод', { exact: true }).fill('Приветствие')
  await dialog.getByLabel('Трудное слово').check()
  await button('Сохранить слово', dialog).click()
  await wait(page.locator('.word-row').getByText('Приветствие'))
  await button('Мои папки').click()
  await page.getByRole('button', { name: /Урок 1.*2 слова/ }).click()
  await learn()
  await button('Перемешать').click()
  await page.locator('.flash').click()
  await wait(page.locator('.pinyin'))
  await button('Следующая').click()
  await button('Предыдущая').click()
  await button('Следующая').click()
  await button('Завершить').click()
  await mobile.setOffline(true)
  await wait(page.getByRole('status').filter({ hasText: 'Нет интернета' }))
  await button('Отметить повторение').click()
  await wait(button('Ожидает синхронизации'))
  await mobile.setOffline(false)
  await wait(button('Повторение отмечено'))
  await button('Вернуться в папку').click()
  await wait(page.getByText('Повторено 1 раз', { exact: true }))
  await learn('Карточки', 'Новые слова')
  await wait(page.getByRole('heading', { name: 'Здесь пока нет подходящих слов' }))
  await button('Вернуться').click()
  await learn('Найди пару')
  const justLeft = page.locator('.pair-grid > div').first()
  const justRight = page.locator('.pair-grid > div').last()
  await button('你好', justLeft).click()
  await button('Каждый несёт ответственность', justRight).click()
  await wait(page.getByText('Попробуйте другую пару'))
  await page.waitForFunction(() => !document.querySelector('.tile.wrong'))
  await button('你好', justLeft).click()
  await button('Приветствие', justRight).click()
  await button('人人有责', justLeft).click()
  await button('Каждый несёт ответственность', justRight).click()
  await button('Завершить').click()
  await wait(page.getByRole('heading', { name: 'Все пары найдены!' }))
  await button('Вернуться в папку').click()
  await learn('Собери слово')
  while (await page.locator('.build-game').isVisible()) {
    const twice = await page.getByRole('heading', { name: 'Каждый несёт ответственность' }).isVisible()
    const chars = twice ? ['人', '人', '有', '责'] : ['你', '好']
    await button(twice ? '责' : '好').click()
    await button('Удалить последний').click()
    for (const char of chars)
      await page
        .getByRole('button', { name: char, exact: true })
        .filter({ visible: true })
        .and(page.locator('button:not(:disabled)'))
        .first()
        .click()
    await wait(page.getByText('Правильно!', { exact: true }))
    const finish = button('Завершить')
    if (await finish.isVisible()) await finish.click()
    else await button('Следующее задание').click()
  }
  await wait(page.getByRole('heading', { name: 'Задания завершены!' }))
  await button('Вернуться в папку').click()
  await button('Повторение').click()
  await page.getByRole('checkbox', { name: /Урок 1 ·/ }).check()
  await page.getByRole('checkbox', { name: /Урок 2 ·/ }).check()
  await learn('Собери слово')
  while (await page.locator('.build-game').isVisible()) {
    const next = button('Следующее задание')
    if (await next.isVisible()) await next.click()
    else await button('Завершить').click()
  }
  await wait(page.getByRole('group', { name: 'Каким папкам засчитать повторение?' }))
  assert.equal(await page.getByRole('checkbox', { name: 'Урок 2', exact: true }).count(), 0)
  assert.equal(await button('Отметить повторение').isEnabled(), false)
  await page.getByRole('checkbox', { name: 'Урок 1', exact: true }).check()
  await button('Отметить повторение').click()
  await wait(button('Повторение отмечено'))
  assert.deepEqual(failures, [])
  console.log(
    'Chromium, 390 px: папки, CSV, поиск, редактирование, три режима, офлайн-очередь и смешанное повторение.',
  )
} finally {
  await browser.close()
}
