// Scraper sidecar do ProspectaJob Desktop.
// Usa o Chrome do PRÓPRIO usuário (IP residencial dele = ilimitado, sem bloqueio).
// Uso: recebe {niche, location} por argv[2] (JSON). Emite progresso (JSON lines) no
// stderr e o resultado final {results:[...]} no stdout.
import puppeteer from 'puppeteer-core'
import fs from 'fs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const emit = (obj) => process.stderr.write(JSON.stringify(obj) + '\n')

// Detecta o executável do Chrome por SO
function findChrome() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH
  const plat = process.platform
  const cands = plat === 'darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
       '/Applications/Chromium.app/Contents/MacOS/Chromium',
       '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']
    : plat === 'win32'
    ? ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
       'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
       process.env.LOCALAPPDATA + '\\Google\\Chrome\\Application\\chrome.exe',
       'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe']
    : ['/usr/bin/google-chrome', '/usr/bin/chromium-browser', '/usr/bin/chromium']
  return cands.find((p) => { try { return fs.existsSync(p) } catch { return false } })
}

async function scrollFeed(page) {
  await page.evaluate(async () => {
    const feed = document.querySelector('div[role="feed"]') || document.querySelector('[aria-label*="Resultados"]')
    if (!feed) return
    let last = 0, same = 0
    for (let i = 0; i < 40 && same < 6; i++) {
      feed.scrollTo(0, feed.scrollHeight)
      await new Promise((r) => setTimeout(r, 1200))
      const n = document.querySelectorAll('a[href*="/maps/place/"]').length
      if (n === last) same++; else { same = 0; last = n }
    }
  })
}

async function main() {
  let input
  try { input = JSON.parse(process.argv[2] || '{}') } catch { input = {} }
  const { niche, location } = input
  if (!niche || !location) { emit({ error: 'niche e location são obrigatórios' }); process.exit(1) }

  const chrome = findChrome()
  if (!chrome) { emit({ error: 'CHROME_NAO_ENCONTRADO' }); console.log(JSON.stringify({ results: [], error: 'CHROME_NAO_ENCONTRADO' })); process.exit(0) }
  emit({ progress: { cur: 0, total: 0, msg: 'Abrindo o Google Maps…' } })

  const browser = await puppeteer.launch({
    headless: true, executablePath: chrome,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--lang=pt-BR'],
  })
  try {
    const page = await browser.newPage()
    await page.setViewport({ width: 1400, height: 900 })
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' })
    const query = encodeURIComponent(`${niche} ${location}`)
    await page.goto(`https://www.google.com/maps/search/${query}?hl=pt-BR`, { waitUntil: 'networkidle2', timeout: 45000 })
    await sleep(3500)
    // dismiss consent
    try {
      for (const s of ['button[aria-label*="Aceitar"]', 'button[aria-label*="Accept"]', 'form[action*="consent"] button']) {
        const b = await page.$(s); if (b) { await b.click(); break }
      }
    } catch {}
    emit({ progress: { cur: 0, total: 0, msg: 'Carregando resultados…' } })
    await scrollFeed(page)

    const links = await page.evaluate(() => {
      const seen = new Set(), out = []
      document.querySelectorAll('a[href*="/maps/place/"]').forEach((el) => {
        const name = el.getAttribute('aria-label') || '', href = el.getAttribute('href') || ''
        if (name && name.length > 1 && href && !seen.has(name)) { seen.add(name); out.push({ name, href }) }
      })
      return out
    })
    emit({ progress: { cur: 0, total: links.length, msg: `${links.length} lugares encontrados. Extraindo…` } })

    const results = []
    for (let i = 0; i < links.length; i++) {
      try {
        await page.goto(links[i].href, { waitUntil: 'networkidle2', timeout: 20000 })
        await sleep(1500)
        const d = await page.evaluate(() => {
          const name = document.querySelector('h1')?.textContent?.trim() || ''
          let address = '', phone = '', website = ''
          document.querySelectorAll('[data-item-id]').forEach((el) => {
            const id = el.getAttribute('data-item-id') || '', label = el.getAttribute('aria-label') || ''
            if (id === 'address' || id === 'laddress') address = label.replace(/^Endereço:\s*/i, '').replace(/^Address:\s*/i, '').trim()
            if (id.startsWith('phone:')) phone = label.replace(/^Telefone:\s*/i, '').replace(/^Phone:\s*/i, '').trim()
            if (id === 'authority') { const a = el.tagName === 'A' ? el : el.querySelector('a'); website = a?.getAttribute('href') || '' }
          })
          let rating = null, totalReviews = 0
          const rEl = document.querySelector('div[role="img"][aria-label*="estrela"], div[role="img"][aria-label*="star"]')
          if (rEl) { const m = (rEl.getAttribute('aria-label') || '').match(/(\d[.,]\d)/); if (m) rating = parseFloat(m[1].replace(',', '.')) }
          const rev = document.querySelector('button[aria-label*="avaliação"], button[aria-label*="review"]')
          if (rev) { const m = (rev.getAttribute('aria-label') || '').match(/([\d.,]+)\s*(avaliaç|review)/i); if (m) totalReviews = parseInt(m[1].replace(/[.,]/g, '')) }
          return { name, address, phone, website, rating, totalReviews }
        })
        if (d.name && d.name !== 'Patrocinado' && d.name !== 'Sponsored') {
          if (d.website && !/^https?:/.test(d.website)) d.website = 'https://' + d.website
          results.push({ name: d.name, address: d.address, phone: d.phone || null, website: d.website || null, rating: d.rating, totalReviews: d.totalReviews })
        }
      } catch {}
      emit({ progress: { cur: i + 1, total: links.length, msg: `Extraindo ${i + 1}/${links.length}` } })
    }
    console.log(JSON.stringify({ results }))
  } finally {
    await browser.close()
  }
}
main().catch((e) => { emit({ error: String(e).slice(0, 200) }); console.log(JSON.stringify({ results: [] })); process.exit(0) })
