const { invoke } = window.__TAURI__.core
const { listen } = window.__TAURI__.event

const $ = (id) => document.getElementById(id)
let token = localStorage.getItem('pj_token') || ''
let email = localStorage.getItem('pj_email') || ''

function show(view) {
  $('login').classList.toggle('hidden', view !== 'login')
  $('app').classList.toggle('hidden', view !== 'app')
  if (view === 'app') $('who').textContent = email
}

show(token ? 'app' : 'login')

$('btnLogin').addEventListener('click', async () => {
  $('loginErr').classList.add('hidden')
  $('btnLogin').disabled = true; $('btnLogin').textContent = 'Entrando…'
  try {
    const data = await invoke('login', { email: $('email').value.trim(), password: $('password').value })
    token = data.token; email = data.user.email
    localStorage.setItem('pj_token', token); localStorage.setItem('pj_email', email)
    show('app')
  } catch (e) {
    $('loginErr').textContent = String(e); $('loginErr').classList.remove('hidden')
  }
  $('btnLogin').disabled = false; $('btnLogin').textContent = 'Entrar'
})

$('btnLogout').addEventListener('click', () => {
  token = ''; localStorage.removeItem('pj_token'); localStorage.removeItem('pj_email'); show('login')
})

listen('scrape-progress', (e) => {
  const p = e.payload || {}
  const pct = p.total ? Math.round((p.cur / p.total) * 100) : 8
  $('progBar').style.width = pct + '%'
  $('status').textContent = p.msg || `${p.cur}/${p.total}`
})

$('btnScrape').addEventListener('click', async () => {
  const niche = $('niche').value.trim(), location = $('location').value.trim()
  if (!niche || !location) { $('status').textContent = 'Preencha nicho e cidade.'; return }
  $('btnScrape').disabled = true; $('btnScrape').textContent = 'Extraindo…'
  $('progWrap').classList.remove('hidden'); $('progBar').style.width = '5%'; $('status').textContent = 'Iniciando…'
  try {
    const r = await invoke('run_scrape', { niche, location, token })
    $('progBar').style.width = '100%'
    $('status').innerHTML = `<span class="ok">✓ ${r.total} leads salvos na sua conta!</span>`
  } catch (e) {
    $('status').innerHTML = `<span class="err">${String(e)}</span>`
  }
  $('btnScrape').disabled = false; $('btnScrape').textContent = 'Extrair leads'
})
