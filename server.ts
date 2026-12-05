/**
 * Dashy backend for Dopame OS.
 *
 * Replaces upstream `server.js` + `services/app.js` (Express) with one file:
 *  - serves the built front end from `public/` (`web/` in a package)
 *  - `GET /conf.yml` reads the user's config from ACDE_APP_DATA, seeding it from
 *    the copy that ships in `data/conf.yml` on first start
 *  - `POST /config-manager/save` writes it back atomically (plus a snapshot)
 *  - `GET /system-info`, `GET /status-check`, `GET /ping-check` answer the
 *    widgets and the per-tile status dots
 *  - `GET /schema.json` hands the editor the same schema upstream served
 *  - `GET /api/snapshots` / `POST /api/restore` / `POST /api/check-batch` back
 *    the two panels this app adds (see README)
 *
 * Everything the front end requests is same-origin, so the page never needs a
 * TCP port: `listen(3000)` is rewritten by the runtime into the app's private
 * socket. The network checks themselves are done here, server side: HTTP GET
 * for `/status-check` and a plain TCP connect for `/ping-check`, because a
 * clean container has no `cap_net_raw` for ICMP.
 */
import { existsSync } from 'node:fs'
import {
  copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile,
} from 'node:fs/promises'
import { createServer, request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { connect } from 'node:net'
import {
  freemem, hostname, loadavg, platform, totalmem, uptime, userInfo, version,
} from 'node:os'
import { basename, dirname, extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PORT = 3000
const APP_VERSION = '4.10.4'
const MAX_CONFIG_BYTES = 256 * 1024
const MAX_SNAPSHOTS = 30

/* ------------------------------------------------------------------ paths */

/** `public/` in the project, `web/` in a built package. */
function resolveWebRoot(): string {
  const candidates = [
    join(HERE, 'public'), // dev: server.ts sits at the project root
    join(HERE, '..', 'web'), // built: .acde/backend -> .acde/web
    join(HERE, 'web'),
    join(HERE, '..', 'public'),
    join(process.cwd(), 'public'),
  ]
  for (const dir of candidates) {
    if (existsSync(join(dir, 'index.html'))) return dir
  }
  return candidates[0]
}

const WEB = resolveWebRoot()

/**
 * Where the user's own data lives. The platform gives every app a private,
 * persistent directory in ACDE_APP_DATA; the app's install directory must stay
 * read-only, so nothing is ever written next to the code.
 */
const DATA = process.env.ACDE_APP_DATA || join(HERE, '.data')
const CONF_PATH = join(DATA, 'conf.yml')
const BACKUP_DIR = join(DATA, 'config-backups')

const SEED_CONF = join(WEB, 'data', 'conf.yml')

/** Minimal config, only used if the shipped seed file is somehow missing. */
const FALLBACK_CONF = `---
pageInfo:
  title: Dashy
appConfig:
  theme: default
sections:
  - name: 开始
    items:
      - title: Dashy 文档
        url: https://dashy.to/docs
`

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject',
  '.txt': 'text/plain; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
}

/* --------------------------------------------------------------- replies */

interface Reply {
  status: number
  type: string
  body: string | Uint8Array
}

function text(status: number, body: string): Reply {
  return { status, type: 'text/plain; charset=utf-8', body }
}

function json(status: number, value: unknown): Reply {
  return { status, type: 'application/json; charset=utf-8', body: JSON.stringify(value) }
}

function yaml(body: string): Reply {
  return { status: 200, type: 'text/yaml; charset=utf-8', body }
}

/* ------------------------------------------------------------------ data */

let ready: Promise<void> | null = null

/** Creates the data directory and seeds conf.yml from the shipped copy once. */
function prepareData(): Promise<void> {
  if (ready) return ready
  ready = (async () => {
    await mkdir(BACKUP_DIR, { recursive: true })
    if (existsSync(CONF_PATH)) return
    try {
      const seed = await readFile(SEED_CONF, 'utf8')
      await writeFile(CONF_PATH, seed, 'utf8')
    } catch {
      await writeFile(CONF_PATH, FALLBACK_CONF, 'utf8')
    }
  })()
  return ready
}

async function readConf(): Promise<string> {
  await prepareData()
  return readFile(CONF_PATH, 'utf8')
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-')
}

/** Copies the current conf.yml into the snapshot folder, pruning old ones. */
async function snapshotCurrent(): Promise<string | null> {
  if (!existsSync(CONF_PATH)) return null
  await mkdir(BACKUP_DIR, { recursive: true })
  const name = `conf-${stamp()}.yml`
  await copyFile(CONF_PATH, join(BACKUP_DIR, name))
  const kept = (await readdir(BACKUP_DIR)).filter((f) => f.endsWith('.yml')).sort().reverse()
  for (const old of kept.slice(MAX_SNAPSHOTS)) {
    await rm(join(BACKUP_DIR, old), { force: true })
  }
  return name
}

async function listSnapshots() {
  await prepareData()
  let names: string[] = []
  try {
    names = (await readdir(BACKUP_DIR)).filter((f) => f.endsWith('.yml')).sort().reverse()
  } catch {
    names = []
  }
  const items = []
  for (const name of names) {
    try {
      const info = await stat(join(BACKUP_DIR, name))
      items.push({
        name,
        size: info.size,
        savedAt: info.mtime.toISOString(),
        restorable: true,
      })
    } catch {
      /* vanished between readdir and stat */
    }
  }
  let current: { path: string; size: number; savedAt: string } | null = null
  try {
    const info = await stat(CONF_PATH)
    current = { path: CONF_PATH, size: info.size, savedAt: info.mtime.toISOString() }
  } catch {
    current = null
  }
  return { current, snapshots: items }
}

/* ------------------------------------------------------------ net checks */

interface StatusResult {
  successStatus: boolean
  message: string
  statusCode?: number
  statusText?: string
  timeTaken?: number
  via?: string
}

/** True for URLs that point back at this app, which needs no network at all. */
function isSelfTarget(url: string): boolean {
  if (url.startsWith('/')) return true
  try {
    const target = new URL(url)
    const local = ['localhost', '127.0.0.1', '::1', '0.0.0.0', 'acde.local']
    if (!local.includes(target.hostname)) return false
    // Only the app's own origin-ish target counts as "self".
    return target.port === '' || target.port === String(PORT)
  } catch {
    return false
  }
}

function selfCheck(url: string): StatusResult {
  return {
    successStatus: true,
    statusCode: 200,
    statusText: 'OK',
    timeTaken: 0,
    via: 'in-process',
    message: `✅ 应用自身接口 ${url} 可用（进程内应答，未走网络）`,
  }
}

/** One HTTP GET, no body kept, redirects followed, hard timeout. */
function httpCheck(rawUrl: string, timeoutMs = 4000, acceptCodes?: string): Promise<StatusResult> {
  const started = Date.now()
  let url = rawUrl.trim()
  if (isSelfTarget(url)) return Promise.resolve(selfCheck(url))
  if (!/^https?:\/\//i.test(url)) url = `http://${url}`

  const validCodes = (acceptCodes || '')
    .split(',')
    .map((code) => Number.parseInt(code.trim(), 10))
    .filter((code) => Number.isFinite(code))

  const succeeded = (code: number): boolean => {
    if (validCodes.includes(code)) return true
    return code >= 200 && code <= 302
  }

  const attempt = (target: string, hops: number): Promise<StatusResult> => new Promise((resolve) => {
    let parsed: URL
    try {
      parsed = new URL(target)
    } catch {
      resolve({ successStatus: false, message: `❌ 地址无效：${rawUrl}` })
      return
    }
    const secure = parsed.protocol === 'https:'
    const go = secure ? httpsRequest : httpRequest
    let settled = false
    const finish = (result: StatusResult) => {
      if (settled) return
      settled = true
      clearTimeout(deadline)
      resolve(result)
    }
    const req = go(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || (secure ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        headers: {
          'User-Agent': `Dashy/${APP_VERSION} (Dopame OS)`,
          Accept: '*/*',
          Connection: 'close',
        },
        timeout: timeoutMs,
        rejectUnauthorized: false,
      },
      (res) => {
        const code = res.statusCode ?? 0
        res.resume()
        const location = res.headers.location
        if ([301, 302, 303, 307, 308].includes(code) && location && hops < 3) {
          const next = new URL(location, target).toString()
          req.destroy()
          attempt(next, hops + 1).then(finish)
          return
        }
        const timeTaken = Date.now() - started
        const ok = succeeded(code)
        finish({
          successStatus: ok,
          statusCode: code,
          statusText: res.statusMessage || '',
          timeTaken,
          via: 'http',
          message: `${ok ? '✅' : '⚠️'} ${parsed.hostname} 响应 ${code} ${res.statusMessage || ''}（${timeTaken} ms）`,
        })
      },
    )
    // A socket timeout only fires once a socket exists: DNS stalls and black
    // holed connections need a wall-clock deadline of their own.
    const deadline = setTimeout(() => {
      req.destroy()
      finish({
        successStatus: false,
        timeTaken: Date.now() - started,
        via: 'http',
        message: `❌ ${parsed.hostname} 在 ${timeoutMs} ms 内没有响应`,
      })
    }, timeoutMs)
    req.on('timeout', () => {
      req.destroy()
      finish({
        successStatus: false,
        timeTaken: Date.now() - started,
        via: 'http',
        message: `❌ ${parsed.hostname} 连接超时（${timeoutMs} ms）`,
      })
    })
    req.on('error', (error: NodeJS.ErrnoException) => {
      const timeTaken = Date.now() - started
      finish({
        successStatus: false,
        timeTaken,
        via: 'http',
        message: `❌ ${parsed.hostname} 不可达：${error.message || error.code || '网络错误'}（${timeTaken} ms）`,
      })
    })
    req.end()
  })

  return attempt(url, 0)
}

/** TCP connect to the first port that answers; stands in for `ping`. */
function tcpCheck(rawHost: string, timeoutMs = 2000, port?: number): Promise<StatusResult> {
  const started = Date.now()
  const target = rawHost.trim().replace(/^https?:\/\//i, '').split('/')[0]
  const [host, inlinePort] = target.includes(':') ? target.split(':') : [target, '']
  const numeric = Number.parseInt(String(port ?? inlinePort ?? ''), 10)
  const ports = Number.isFinite(numeric) && numeric > 0 ? [numeric] : [443, 80]

  /** Resolves `null` when this port failed and another one is worth trying. */
  const once = (candidate: number, hasNext: boolean): Promise<StatusResult | null> => new Promise((resolve) => {
    const socket = connect({ host, port: candidate })
    let settled = false
    socket.setTimeout(timeoutMs)
    const done = (result: StatusResult | null) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(result)
    }
    socket.on('connect', () => {
      const timeTaken = Date.now() - started
      done({ successStatus: true, timeTaken, via: 'tcp', message: `✅ ${host}:${candidate} 可连接（${timeTaken} ms）` })
    })
    socket.on('timeout', () => {
      done(hasNext ? null : {
        successStatus: false,
        timeTaken: Date.now() - started,
        via: 'tcp',
        message: `❌ ${host}:${candidate} 连接超时（${timeoutMs} ms）`,
      })
    })
    socket.on('error', () => {
      done(hasNext ? null : {
        successStatus: false,
        timeTaken: Date.now() - started,
        via: 'tcp',
        message: `❌ ${host} 的 ${ports.join(' / ')} 端口都连不上`,
      })
    })
  })

  const sequential = async (): Promise<StatusResult> => {
    for (let i = 0; i < ports.length; i += 1) {
      const result = await once(ports[i], i < ports.length - 1)
      if (result) return result
    }
    return {
      successStatus: false,
      timeTaken: Date.now() - started,
      via: 'tcp',
      message: `❌ ${host} 的 ${ports.join(' / ')} 端口都连不上`,
    }
  }

  if (!host) return Promise.resolve({ successStatus: false, message: '❌ 缺少主机名 host 参数' })
  return sequential()
}

/* ---------------------------------------------------------------- routes */

const OPEN_SEARCH = '<?xml version="1.0" encoding="UTF-8"?>\n'
  + '<OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/">\n'
  + '  <ShortName>Dashy</ShortName>\n'
  + '  <Description>Dashy 面板</Description>\n'
  + '  <InputEncoding>UTF-8</InputEncoding>\n'
  + '  <Url type="text/html" method="get" template="http://localhost:3000/?q={searchTerms}"/>\n'
  + '</OpenSearchDescription>\n'

function systemInfo(): Reply {
  const total = totalmem()
  const free = freemem()
  const load = loadavg()
  return json(200, {
    success: true,
    meta: {
      timestamp: new Date(),
      uptime: Math.round(uptime()),
      hostname: hostname(),
      username: userInfo().username,
      system: `${version()} (${platform()})`,
    },
    memory: {
      total: `${Math.round(total / 1024 / 1024 / 1024)} GB`,
      freePercent: ((free / total) * 100).toFixed(2),
    },
    load: { one: load[0], five: load[1], fifteen: load[2] },
  })
}

async function saveConfig(body: string): Promise<Reply> {
  let payload: { config?: unknown; filename?: unknown }
  try {
    payload = JSON.parse(body || '{}')
  } catch {
    return json(200, { success: false, message: '请求体不是合法 JSON' })
  }
  const incoming = typeof payload.config === 'string' ? payload.config : ''
  if (!incoming.trim()) {
    return json(200, { success: false, message: '缺少 config 字段，没有内容可写' })
  }
  if (incoming.length > MAX_CONFIG_BYTES) {
    return json(200, { success: false, message: `配置超过 ${MAX_CONFIG_BYTES / 1024} KB 上限` })
  }
  await prepareData()
  let snapshot: string | null = null
  try {
    snapshot = await snapshotCurrent()
  } catch (error) {
    return json(200, {
      success: false,
      message: `写入前备份失败：${error instanceof Error ? error.message : String(error)}`,
    })
  }
  const temp = `${CONF_PATH}.${Date.now()}.tmp`
  try {
    await writeFile(temp, incoming, 'utf8')
    await rename(temp, CONF_PATH)
  } catch (error) {
    await rm(temp, { force: true })
    return json(200, {
      success: false,
      message: `写入 ${CONF_PATH} 失败：${error instanceof Error ? error.message : String(error)}`,
    })
  }
  return json(200, {
    success: true,
    message: `配置已写入 ${CONF_PATH}${snapshot ? `，改动前的版本已存为 ${snapshot}` : ''}`,
    path: CONF_PATH,
    snapshot,
  })
}

async function restoreSnapshot(body: string): Promise<Reply> {
  let payload: { name?: unknown }
  try {
    payload = JSON.parse(body || '{}')
  } catch {
    return json(200, { ok: false, error: { code: 'bad-body', message: '请求体不是合法 JSON' } })
  }
  const name = typeof payload.name === 'string' ? basename(payload.name) : ''
  if (!/^conf-[\w.\-:]+\.yml$/.test(name)) {
    return json(200, { ok: false, error: { code: 'bad-name', message: '快照名不合法' } })
  }
  const source = join(BACKUP_DIR, name)
  if (!existsSync(source)) {
    return json(200, { ok: false, error: { code: 'not-found', message: `没有快照 ${name}` } })
  }
  await prepareData()
  let previous: string | null = null
  try {
    previous = await snapshotCurrent()
    const content = await readFile(source, 'utf8')
    const temp = `${CONF_PATH}.${Date.now()}.tmp`
    await writeFile(temp, content, 'utf8')
    await rename(temp, CONF_PATH)
  } catch (error) {
    return json(200, {
      ok: false,
      error: { code: 'restore-failed', message: error instanceof Error ? error.message : String(error) },
    })
  }
  return json(200, {
    ok: true,
    output: { restored: name, replaced: previous, path: CONF_PATH },
  })
}

async function checkBatch(body: string): Promise<Reply> {
  let payload: { urls?: unknown }
  try {
    payload = JSON.parse(body || '{}')
  } catch {
    return json(200, { ok: false, error: { code: 'bad-body', message: '请求体不是合法 JSON' } })
  }
  const raw = Array.isArray(payload.urls) ? payload.urls : []
  const targets = raw
    .map((entry) => {
      if (typeof entry === 'string') return { title: entry, url: entry }
      const item = entry as { title?: unknown; url?: unknown }
      return {
        title: typeof item.title === 'string' ? item.title : String(item.url ?? ''),
        url: typeof item.url === 'string' ? item.url : '',
      }
    })
    .filter((entry) => entry.url)
    .slice(0, 32)
  const results = await Promise.all(
    targets.map(async (target) => {
      const result = await httpCheck(target.url, 2500)
      return {
        title: target.title,
        url: target.url,
        online: result.successStatus,
        ms: result.timeTaken ?? 0,
        detail: result.message,
      }
    }),
  )
  const online = results.filter((row) => row.online).length
  return json(200, {
    ok: true,
    output: {
      checked: results.length,
      online,
      offline: results.length - online,
      checkedAt: new Date().toISOString(),
      items: results,
    },
  })
}

async function serveStatic(pathname: string): Promise<Reply> {
  let rel = pathname
  try {
    rel = decodeURIComponent(pathname)
  } catch {
    /* keep the raw path */
  }
  if (rel === '/' || rel === '') rel = '/index.html'
  const file = normalize(join(WEB, rel))
  if (!file.startsWith(WEB + sep)) return text(403, 'forbidden')
  try {
    const info = await stat(file)
    if (!info.isFile()) return text(404, 'not found')
    const body = await readFile(file)
    return {
      status: 200,
      type: MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
      body: new Uint8Array(body),
    }
  } catch {
    return text(404, 'not found')
  }
}

async function indexes(): Promise<Reply> {
  const fallback = join(WEB, 'index.html')
  try {
    const body = await readFile(fallback)
    return { status: 200, type: 'text/html; charset=utf-8', body: new Uint8Array(body) }
  } catch {
    return text(500, 'index.html missing from the package')
  }
}

async function route(method: string, rawUrl: string, body: string): Promise<Reply> {
  const url = new URL(rawUrl, 'http://localhost')
  const path = url.pathname.replace(/\/+$/, '') || '/'

  if (path === '/healthz' || path === '/api/ping') {
    return json(200, { status: 'ok', ok: true, uptime: Math.round(uptime()), version: APP_VERSION })
  }

  if (path === '/conf.yml' || path === '/conf.yaml' || path === '/config') {
    try {
      return yaml(await readConf())
    } catch (error) {
      return text(500, `无法读取配置：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  if (path === '/schema.json') {
    try {
      const schema = await readFile(join(WEB, 'schema.json'), 'utf8')
      return { status: 200, type: 'application/json; charset=utf-8', body: schema }
    } catch {
      return json(404, { success: false, message: 'schema.json 未随包发布' })
    }
  }

  if (path === '/opensearch.xml') {
    return { status: 200, type: 'application/opensearchdescription+xml; charset=utf-8', body: OPEN_SEARCH }
  }

  if (path === '/system-info') return systemInfo()

  if (path === '/status-check' || path === '/status-ping') {
    const target = url.searchParams.get('url') || ''
    if (!target || target === 'undefined') {
      return json(200, { successStatus: false, message: '❌ 缺少 url 参数' })
    }
    try {
      return json(200, await httpCheck(target, 4000, url.searchParams.get('acceptCodes') || undefined))
    } catch (error) {
      return json(200, {
        successStatus: false,
        message: `❌ 检查失败：${error instanceof Error ? error.message : String(error)}`,
      })
    }
  }

  if (path === '/ping-check') {
    const host = url.searchParams.get('host') || ''
    const port = Number.parseInt(url.searchParams.get('port') || '', 10)
    const timeout = Number.parseInt(url.searchParams.get('timeout') || '', 10)
    try {
      return json(200, await tcpCheck(
        host,
        Number.isFinite(timeout) && timeout > 0 ? Math.min(timeout, 5000) : 2000,
        Number.isFinite(port) ? port : undefined,
      ))
    } catch (error) {
      return json(200, {
        successStatus: false,
        message: `❌ 连接检查失败：${error instanceof Error ? error.message : String(error)}`,
      })
    }
  }

  if (path === '/config-manager/save' || path === '/save-config') {
    if (method !== 'POST') return json(405, { success: false, message: '只接受 POST' })
    return saveConfig(body)
  }

  if (path === '/get-user') return json(200, {})
  if (path === '/cors-proxy') return json(501, { success: false, message: '本应用未启用 CORS 代理' })

  if (path === '/api/snapshots') {
    try {
      return json(200, { ok: true, output: await listSnapshots() })
    } catch (error) {
      return json(500, { ok: false, error: { code: 'snapshots', message: String(error) } })
    }
  }

  if (path === '/api/restore') {
    if (method !== 'POST') return json(405, { ok: false, error: { code: 'method', message: '只接受 POST' } })
    return restoreSnapshot(body)
  }

  if (path === '/api/check-batch') {
    if (method !== 'POST') return json(405, { ok: false, error: { code: 'method', message: '只接受 POST' } })
    return checkBatch(body)
  }

  if (path.startsWith('/api/')) return json(404, { ok: false, error: { code: 'not-found', message: path } })

  if (method !== 'GET' && method !== 'HEAD') return text(405, 'method not allowed')

  const file = await serveStatic(path)
  if (file.status === 200) return file
  // Anything else is a client-side route: hand the SPA its index.html.
  if (extname(path) && extname(path) !== '.html') return file
  return indexes()
}

/* ------------------------------------------------- Bun (Dopame OS runtime) */

/** `Bun.serve` — the runtime rewrites the port into the app's own socket. */
function startOnBun(bun: any): void {
  bun.serve({
    port: PORT,
    idleTimeout: 60,
    async fetch(request: Request) {
      const url = new URL(request.url)
      let body = ''
      if (request.method === 'POST' || request.method === 'PUT') {
        body = await request.text().catch(() => '')
      }
      try {
        const reply = await route(request.method, url.pathname + url.search, body)
        return new Response(reply.body, {
          status: reply.status,
          headers: { 'Content-Type': reply.type, 'Cache-Control': 'no-store' },
        })
      } catch (error) {
        return new Response(
          JSON.stringify({ ok: false, error: String(error) }),
          { status: 500, headers: { 'Content-Type': 'application/json' } },
        )
      }
    },
  })
  console.log(`[dashy] bun.serve on port ${PORT}, pages from ${WEB}, data in ${DATA}`)
}

/* ------------------------------------------------------- Node.js fallback */

function startOnNode(): void {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8')
      route(req.method ?? 'GET', req.url ?? '/', body)
        .then((reply) => {
          res.writeHead(reply.status, {
            'Content-Type': reply.type,
            'Content-Length': typeof reply.body === 'string' ? Buffer.byteLength(reply.body) : reply.body.length,
            'Cache-Control': 'no-store',
          })
          res.end(reply.body)
        })
        .catch((error: unknown) => {
          try {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' })
            res.end(JSON.stringify({ ok: false, error: String(error) }))
          } catch {
            /* response already gone */
          }
        })
    })
  })

  server.on('error', (error: NodeJS.ErrnoException) => {
    console.error('[dashy] server error', error.message)
  })

  server.listen(PORT, () => {
    console.log(`[dashy] node:http on port ${PORT}, pages from ${WEB}, data in ${DATA}`)
  })
}

/* ------------------------------------------------------------------ start */

prepareData()
  .then(() => {
    const runtime = (globalThis as { Bun?: { serve?: unknown } }).Bun
    if (runtime && typeof runtime.serve === 'function') startOnBun(runtime)
    else startOnNode()
  })
  .catch((error) => {
    console.error('[dashy] could not prepare the data directory', error)
    process.exit(1)
  })
