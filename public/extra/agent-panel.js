/*
 * Two things Dashy does not ship with:
 *
 *  1. a maintenance panel — check every tile at once from the backend, and roll
 *     conf.yml back to any snapshot the saves left behind;
 *  2. the handlers for the `actions` declared in acde.config.jsonc, so the
 *     Dopame OS agent can read the tiles, search, switch themes, add a tile,
 *     save to disk, check a link and read the host info.
 *
 * Both go through the app's own store, router and save endpoint (handed over as
 * `window.__dashy` by src/main.js), so an action does exactly what clicking
 * would do. `acde:actions` only exists inside Dopame OS; in a plain browser the
 * panel still works and only the action registration is skipped.
 */
const RUNTIME = await import('acde:actions').then((module) => module.default ?? module, () => null)

const EMPTY_TILE_URLS = []

const STYLE = `
.dshy-fab {
  position: fixed;
  left: 1rem;
  bottom: 1rem;
  z-index: 40;
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.45rem 0.8rem;
  border-radius: 999px;
  border: 1px solid var(--outline-color, #5a5468);
  background: var(--background-darker, #16141c);
  color: var(--primary, #ece9f4);
  font: 500 13px/1 system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  cursor: pointer;
  box-shadow: 0 0.4rem 1.2rem rgba(0, 0, 0, 0.35);
}
.dshy-fab:hover { border-color: var(--primary, #ece9f4); }
.dshy-panel {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1rem;
  background: rgba(0, 0, 0, 0.5);
}
.dshy-card {
  box-sizing: border-box;
  width: min(40rem, 100%);
  max-height: min(36rem, 90vh);
  overflow: auto;
  padding: 1.2rem 1.3rem;
  border-radius: 0.8rem;
  border: 1px solid var(--outline-color, #4a4558);
  background: var(--background, #1f1d26);
  color: var(--primary, #ece9f4);
  font: 14px/1.55 system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
}
.dshy-card h2 { margin: 0 0 0.25rem; font-size: 1.1rem; }
.dshy-card h3 { margin: 1.1rem 0 0.4rem; font-size: 0.95rem; }
.dshy-card p.dshy-hint { margin: 0; opacity: 0.7; font-size: 0.85rem; }
.dshy-row { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; margin: 0.5rem 0; }
.dshy-card button {
  font: inherit;
  padding: 0.4rem 0.8rem;
  border-radius: 0.45rem;
  border: 1px solid var(--outline-color, #6b6480);
  background: transparent;
  color: var(--primary, #ece9f4);
  cursor: pointer;
}
.dshy-card button:hover { border-color: var(--primary, #ece9f4); }
.dshy-card button.primary { background: var(--primary, #ece9f4); color: var(--background, #1f1d26); font-weight: 600; }
.dshy-card ul { list-style: none; margin: 0.3rem 0 0; padding: 0; }
.dshy-card li {
  display: flex; gap: 0.6rem; align-items: center; justify-content: space-between;
  padding: 0.3rem 0; border-bottom: 1px dashed var(--outline-color, #3a3548);
}
.dshy-card li:last-child { border-bottom: none; }
.dshy-card .dshy-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dshy-card .dshy-ok { color: #3ddc97; }
.dshy-card .dshy-bad { color: #ff7a85; }
.dshy-card .dshy-meta { opacity: 0.65; font-size: 0.8rem; }
.dshy-card .dshy-close { float: right; }
`

function injectStyle() {
  if (document.getElementById('dshy-style')) return
  const style = document.createElement('style')
  style.id = 'dshy-style'
  style.textContent = STYLE
  document.head.appendChild(style)
}

async function fetchJson(url, options) {
  const response = await fetch(url, { cache: 'no-store', ...options })
  const text = await response.text()
  try {
    return JSON.parse(text)
  } catch {
    return { ok: false, error: { code: 'bad-json', message: text.slice(0, 200) } }
  }
}

function store() {
  return window.__dashy?.store
}

/* Every tile that can be reached over HTTP, in config order. */
function tileUrls() {
  const sections = store()?.state?.config?.sections
  if (!Array.isArray(sections)) return EMPTY_TILE_URLS
  const out = []
  for (const section of sections) {
    for (const item of section.items || []) {
      if (!item || !item.url) continue
      out.push({ title: item.title || item.url, url: item.url })
    }
  }
  return out
}

function tileList() {
  const sections = store()?.state?.config?.sections || []
  return sections.map((section) => ({
    section: section.name || '',
    items: (section.items || []).map((item) => ({
      title: item.title || '',
      url: item.url || '',
      description: item.description || '',
      statusCheck: item.statusCheck ?? Boolean(store()?.state?.config?.appConfig?.statusCheck),
    })),
  }))
}

function serializeConfig() {
  const dashy = window.__dashy
  if (!dashy || typeof dashy.yamlDump !== 'function') throw new Error('页面未就绪，拿不到配置序列化器')
  const source = dashy.store.state.configSource || {}
  const clean = {
    ...source,
    sections: (source.sections || []).map(({ filteredItems, ...section }) => section),
  }
  return dashy.yamlDump(JSON.parse(JSON.stringify(clean)))
}

async function saveToDisk() {
  const config = serializeConfig()
  const result = await fetchJson('/config-manager/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ config, filename: '' }),
  })
  if (result.success) {
    const dashy = window.__dashy
    dashy.store.commit('SET_EDIT_MODE', false)
    // The quick pickers write to localStorage; the disk copy wins from now on.
    for (const key of ['theme', 'layout', 'iconSize', 'language']) localStorage.removeItem(key)
  }
  return result
}

/* ------------------------------------------------------------- the panel */

let panelOpen = false
let lastFocused = null

function el(tag, className, content) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (content !== undefined) node.textContent = content
  return node
}

function buildPanel() {
  const panel = el('div', 'dshy-panel')
  panel.id = 'dshy-panel'
  panel.setAttribute('role', 'dialog')
  panel.setAttribute('aria-modal', 'true')
  panel.setAttribute('aria-labelledby', 'dshy-panel-title')

  const card = el('div', 'dshy-card')

  const close = el('button', 'dshy-close', '关闭')
  close.type = 'button'
  close.setAttribute('aria-label', '关闭维护面板')

  const title = el('h2', null, '面板维护')
  title.id = 'dshy-panel-title'
  const hint = el('p', 'dshy-hint', '巡检从后端发请求，不依赖浏览器直接访问外部站点；快照来自每次“保存到磁盘”。')

  /* check all */
  const checkHeading = el('h3', null, '一键巡检')
  const checkRow = el('div', 'dshy-row')
  const checkButton = el('button', 'primary', '立即巡检全部磁贴')
  checkButton.type = 'button'
  const checkStatus = el('span', 'dshy-meta', '尚未巡检')
  checkStatus.setAttribute('aria-live', 'polite')
  checkRow.append(checkButton, checkStatus)
  const checkList = el('ul')
  checkList.setAttribute('aria-label', '巡检结果')

  /* snapshots */
  const snapHeading = el('h3', null, '配置快照')
  const snapRow = el('div', 'dshy-row')
  const snapButton = el('button', null, '刷新快照列表')
  snapButton.type = 'button'
  const snapStatus = el('span', 'dshy-meta', '')
  snapStatus.setAttribute('aria-live', 'polite')
  snapRow.append(snapButton, snapStatus)
  const snapList = el('ul')
  snapList.setAttribute('aria-label', '配置快照')

  card.append(close, title, hint, checkHeading, checkRow, checkList, snapHeading, snapRow, snapList)
  panel.append(card)

  const runCheck = async () => {
    const urls = tileUrls()
    if (!urls.length) {
      checkStatus.textContent = '面板上没有可巡检的磁贴'
      return
    }
    checkButton.disabled = true
    checkStatus.textContent = `正在检查 ${urls.length} 个磁贴…`
    try {
      const result = await fetchJson('/api/check-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ urls }),
      })
      const output = result.output || { items: [] }
      checkStatus.textContent = `在线 ${output.online ?? 0} / 离线 ${output.offline ?? 0}（共 ${output.checked ?? 0}）`
      checkList.textContent = ''
      for (const item of output.items || []) {
        const row = el('li')
        const name = el('span', 'dshy-name', item.title)
        const verdict = el('span', item.online ? 'dshy-ok' : 'dshy-bad',
          `${item.online ? '在线' : '离线'} · ${item.ms} ms`)
        verdict.title = item.detail || ''
        row.append(name, verdict)
        checkList.append(row)
      }
    } catch (error) {
      checkStatus.textContent = `巡检失败：${error.message}`
    } finally {
      checkButton.disabled = false
    }
  }

  const loadSnapshots = async () => {
    snapButton.disabled = true
    snapStatus.textContent = '读取中…'
    try {
      const result = await fetchJson('/api/snapshots')
      const output = result.output || {}
      const snapshots = output.snapshots || []
      snapStatus.textContent = snapshots.length
        ? `${snapshots.length} 个快照，当前配置 ${output.current?.size ?? '?'} 字节`
        : '还没有快照，先在编辑模式里“保存到磁盘”一次'
      snapList.textContent = ''
      for (const snapshot of snapshots) {
        const row = el('li')
        const name = el('span', 'dshy-name', snapshot.name)
        const restore = el('button', null, '恢复')
        restore.type = 'button'
        restore.setAttribute('aria-label', `恢复快照 ${snapshot.name}`)
        restore.addEventListener('click', async () => {
          restore.disabled = true
          snapStatus.textContent = `正在恢复 ${snapshot.name}…`
          const restored = await fetchJson('/api/restore', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: snapshot.name }),
          })
          if (restored.ok) {
            snapStatus.textContent = `已恢复 ${snapshot.name}，正在重新载入配置`
            await window.__dashy?.store.dispatch('INITIALIZE_CONFIG')
            await loadSnapshots()
          } else {
            snapStatus.textContent = `恢复失败：${restored.error?.message || '未知错误'}`
            restore.disabled = false
          }
        })
        row.append(name, restore)
        snapList.append(row)
      }
    } catch (error) {
      snapStatus.textContent = `读取快照失败：${error.message}`
    } finally {
      snapButton.disabled = false
    }
  }

  checkButton.addEventListener('click', runCheck)
  snapButton.addEventListener('click', loadSnapshots)
  close.addEventListener('click', () => closePanel())
  panel.addEventListener('mousedown', (event) => {
    if (event.target === panel) closePanel()
  })
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      closePanel()
    }
  })

  return { panel, loadSnapshots, runCheck }
}

let panelNode = null

function openPanel() {
  if (panelOpen) return
  injectStyle()
  lastFocused = document.activeElement
  if (!panelNode) panelNode = buildPanel()
  document.body.appendChild(panelNode.panel)
  panelOpen = true
  fab.setAttribute('aria-expanded', 'true')
  panelNode.panel.querySelector('button').focus()
  panelNode.loadSnapshots()
}

function closePanel() {
  if (!panelOpen || !panelNode) return
  panelNode.panel.remove()
  panelOpen = false
  fab.setAttribute('aria-expanded', 'false')
  if (lastFocused instanceof HTMLElement) lastFocused.focus()
}

injectStyle()
const fab = el('button', 'dshy-fab', '🛠 维护')
fab.type = 'button'
fab.id = 'dshy-open'
fab.setAttribute('aria-label', '打开维护面板：一键巡检与配置快照')
fab.setAttribute('aria-expanded', 'false')
fab.setAttribute('aria-controls', 'dshy-panel')
fab.addEventListener('click', openPanel)

const mountFab = () => {
  if (!document.getElementById('dshy-open')) document.body.appendChild(fab)
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountFab)
else mountFab()

/* ---------------------------------------------------------- the actions */

if (RUNTIME && typeof RUNTIME.handle === 'function') {
  RUNTIME.handle('list_tiles', () => ({ ok: true, output: { sections: tileList() } }))

  RUNTIME.handle('search_tiles', ({ query }) => {
    const needle = String(query || '').toLowerCase()
    const hits = []
    for (const section of tileList()) {
      // A section name matches on its own, the same way the search box behaves.
      const sectionMatches = needle.length > 0 && section.section.toLowerCase().includes(needle)
      const items = section.items.filter((item) => sectionMatches
        || item.title.toLowerCase().includes(needle)
        || item.url.toLowerCase().includes(needle)
        || (item.description || '').toLowerCase().includes(needle))
      if (items.length) hits.push({ section: section.section, items })
    }
    return { ok: true, output: { query, matches: hits.length, sections: hits } }
  })

  RUNTIME.handle('set_theme', ({ theme }) => {
    const dashy = window.__dashy
    if (!dashy) return { error: { code: 'not-ready', message: '页面还没加载完' } }
    dashy.store.commit('SET_THEME', String(theme))
    return { ok: true, output: { theme: dashy.store.state.config.appConfig.theme } }
  })

  RUNTIME.handle('add_tile', async ({ section, title, url, description, icon }) => {
    const dashy = window.__dashy
    if (!dashy) return { error: { code: 'not-ready', message: '页面还没加载完' } }
    const sections = dashy.store.state.config.sections || []
    const target = section ? sections.find((s) => s.name === section) : sections[0]
    if (!target) return { error: { code: 'no-section', message: `没有分组“${section}”` } }
    const newItem = { title: String(title), url: String(url) }
    if (description) newItem.description = String(description)
    if (icon) newItem.icon = String(icon)
    dashy.store.commit('INSERT_ITEM', { newItem, targetSection: target.name })
    const saved = await saveToDisk()
    if (!saved.success) return { error: { code: 'save-failed', message: saved.message || '写盘失败' } }
    return { ok: true, output: { section: target.name, added: newItem, path: saved.path } }
  })

  RUNTIME.handle('save_config', async () => {
    const saved = await saveToDisk()
    if (!saved.success) return { error: { code: 'save-failed', message: saved.message || '写盘失败' } }
    return { ok: true, output: { path: saved.path, message: saved.message } }
  })

  RUNTIME.handle('check_tile_status', async ({ url }) => {
    const result = await fetchJson(`/status-check/?&url=${encodeURIComponent(String(url))}`)
    return { ok: true, output: result }
  })

  RUNTIME.handle('read_system_info', async () => {
    const info = await fetchJson('/system-info')
    return { ok: true, output: info }
  })

  RUNTIME.handle('list_snapshots', async () => {
    const result = await fetchJson('/api/snapshots')
    if (!result.ok) return { error: { code: 'snapshots', message: result.error?.message || '读取失败' } }
    return { ok: true, output: result.output }
  })

  RUNTIME.handle('restore_snapshot', async ({ name }) => {
    const result = await fetchJson('/api/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: String(name) }),
    })
    if (!result.ok) return { error: { code: result.error?.code || 'restore-failed', message: result.error?.message || '恢复失败' } }
    await window.__dashy?.store.dispatch('INITIALIZE_CONFIG')
    return { ok: true, output: result.output }
  })

  RUNTIME.handle('check_all_tiles', async () => {
    const urls = tileUrls()
    const result = await fetchJson('/api/check-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls }),
    })
    if (!result.ok) return { error: { code: 'check-failed', message: result.error?.message || '巡检失败' } }
    return { ok: true, output: result.output }
  })
}
