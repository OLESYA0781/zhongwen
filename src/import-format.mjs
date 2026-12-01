const required = ['hanzi', 'pinyin', 'translation']
const optional = ['extra', 'example', 'example_pinyin', 'example_translation']
export function validateImport(payload) {
  const words = Array.isArray(payload) ? payload : payload?.cards
  if (!Array.isArray(words) || !words.length || words.length > 10000)
    throw new Error('В файле должно быть от 1 до 10 000 карточек.')
  return words.map((word, index) => {
    const error = (message) => new Error('Карточка ' + (index + 1) + '. ' + message)
    if (!word || typeof word !== 'object') throw error('Ожидается объект.')
    const result = {}
    for (const field of [...required, ...optional]) {
      const value = word[field] ?? ''
      if (typeof value !== 'string' || value.length > 4000) throw error('Некорректное поле ' + field)
      result[field] = field.includes('pinyin') ? value.trim().normalize('NFC') : value.trim()
      if (required.includes(field) && !result[field]) throw error('Заполните поле ' + field)
    }
    if (!/\p{Script=Han}/u.test(result.hanzi)) throw error('Нужны китайские иероглифы.')
    const paths = word.folders ?? (typeof word.folder === 'string' ? [word.folder.split('/')] : [])
    if (
      !Array.isArray(paths) ||
      !paths.length ||
      paths.some(
        (path) =>
          !Array.isArray(path) ||
          !path.length ||
          path.length > 20 ||
          path.some((name) => typeof name !== 'string' || !name.trim() || name.trim().length > 150),
      )
    )
      throw error('Укажите папку или путь к уроку.')
    result.folders = paths.map((path) => path.map((name) => name.trim().normalize('NFC')))
    return result
  })
}
export function parseCSV(source) {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const rows = []
  let row = [],
    field = '',
    quoted = false,
    closed = false
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"'
        index++
      } else if (char === '"') {
        quoted = false
        closed = true
      } else field += char
    } else if (char === ',' || char === '\n') {
      row.push(field)
      field = ''
      closed = false
      if (char === '\n') {
        rows.push(row)
        row = []
      }
    } else if (char === '"' && !field && !closed) quoted = true
    else if (closed || char === '"') throw new Error('Проверьте кавычки в CSV.')
    else field += char
  }
  if (quoted) throw new Error('В CSV не закрыта кавычка.')
  if (row.length || field || closed) rows.push([...row, field])
  const header = rows.shift()?.map((value) => value.trim()) ?? []
  return rows
    .filter((values) => values.some((value) => value.trim()))
    .map((values) => {
      if (values.length !== header.length)
        throw new Error('Количество столбцов CSV должно совпадать с заголовком.')
      return Object.fromEntries(header.map((name, index) => [name, values[index]]))
    })
}
