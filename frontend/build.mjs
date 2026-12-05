/**
 * Rebuilds the Dashy front end that ships in `public/`.
 *
 * `public/` is the upstream `dist/` output plus two small patches, so this
 * script keeps the patched build reproducible:
 *
 *   node frontend/build.mjs            # clone (if needed), patch, build, sync
 *   node frontend/build.mjs --keep     # skip `bun install` when node_modules is there
 *
 * 1. upstream `lissy93/dashy` at tag 4.10.4 goes into `.cache/dashy-src`
 * 2. `frontend/files/**` is copied over its `src/`, and the edits below are
 *    applied (each one asserts its anchor is still there, so a silent miss
 *    cannot slip through)
 * 3. `bun install && bun run build`
 * 4. `dist/` replaces `public/`, minus the first-run page and the bundled
 *    conf.yml (this app serves its own), plus the app's own `extra/` scripts
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const UPSTREAM = join(ROOT, 'vendor', 'dashy-src')
const WORK = join(ROOT, '.cache', 'dashy-src')
const PUBLIC = join(ROOT, 'public')
const TAG = '4.10.4'

const run = (cmd, args, cwd) => {
  console.log(`$ ${cmd} ${args.join(' ')}`)
  execFileSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' })
}

/* 1. upstream source ------------------------------------------------------ */

const src = existsSync(join(UPSTREAM, 'package.json')) ? UPSTREAM : WORK
if (!existsSync(join(src, 'package.json'))) {
  mkdirSync(dirname(WORK), { recursive: true })
  run('git', ['clone', '--depth', '1', '--branch', TAG, 'https://github.com/lissy93/dashy.git', WORK], ROOT)
}
console.log(`using upstream source in ${src}`)

/* 2. patches -------------------------------------------------------------- */

// `cpSync` trips over existing files on this path shape (non-ASCII directory),
// so every copy goes through read/write instead.
const copyFile = (from, to) => {
  mkdirSync(dirname(to), { recursive: true })
  writeFileSync(to, readFileSync(from))
}

const copyTree = (from, to) => {
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const fromPath = join(from, entry.name)
    const toPath = join(to, entry.name)
    if (entry.isDirectory()) copyTree(fromPath, toPath)
    else {
      copyFile(fromPath, toPath)
      console.log(`  patched file ${toPath.slice(src.length + 1)}`)
    }
  }
}

copyTree(join(HERE, 'files', 'src'), join(src, 'src'))

// Start every patched file from the pristine clone, so changing a patch below
// never has to be reconciled with the previous run.
const PATCHED = ['src/router.js', 'src/main.js', 'src/components/InteractiveEditor/EditModeSaveMenu.vue']
if (existsSync(join(src, '.git'))) {
  execFileSync('git', ['checkout', '--', ...PATCHED], { cwd: src, stdio: 'ignore' })
}

const edit = (relative, replacements) => {
  const file = join(src, relative)
  // A Windows checkout is CRLF; patch against LF so multi-line anchors match.
  let text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
  let applied = 0
  for (const [from, to] of replacements) {
    // Re-running the script must not double-apply a patch.
    if (text.includes(to)) continue
    if (!text.includes(from)) {
      throw new Error(`patch anchor missing in ${relative}:\n${from}`)
    }
    text = text.replace(from, to)
    applied += 1
  }
  if (!applied) {
    console.log(`  ${relative} already patched`)
    return
  }
  writeFileSync(file, text, 'utf8')
  console.log(`  edited ${relative} (${applied} change${applied > 1 ? 's' : ''})`)
}

// The router guard asks before dropping unsaved edits; `confirm()` answers
// false on Dopame OS, so it becomes an awaitable in-page dialog.
edit('src/router.js', [
  [
    "import ErrorHandler from '@/utils/logging/ErrorHandler';",
    "import ErrorHandler from '@/utils/logging/ErrorHandler';\nimport { askLeaveEdit } from '@/utils/LeaveEditDialog';",
  ],
  [
    '      const ok = confirm(i18n.global.t(\'interactive-editor.menu.leave-while-editing-confirm\'));',
    "      // `confirm()` always answers false on Dopame OS: ask in the page instead.\n"
      + "      const ok = await askLeaveEdit(i18n.global.t('interactive-editor.menu.leave-while-editing-confirm'));",
  ],
])

// The agent scripts (public/extra/*.js) drive the same store and router the
// user does, so the app hands them over once instead of duplicating state.
edit('src/main.js', [
  [
    "import Toast from '@/utils/Toast';",
    "import Toast from '@/utils/Toast';\nimport { dump as yamlDump } from '@/utils/yaml';",
  ],
  [
    'app.use(Toast);',
    'app.use(Toast);\n\n'
      + '// Handed to public/extra/agent-panel.js, which answers the `actions` declared in\n'
      + '// acde.config.jsonc with the live store and router of this page.\n'
      + 'window.__dashy = { app, store, router, i18n, yamlDump, keys: Keys };',
  ],
])

// "放弃修改" throws away everything edited since edit mode was entered, and it
// used to do so on a single click. It asks first now — through the same in-page
// dialog, which is also the only place the question is safe to ask.
edit('src/components/InteractiveEditor/EditModeSaveMenu.vue', [
  [
    "import StoreKeys from '@/utils/StoreMutations';",
    "import StoreKeys from '@/utils/StoreMutations';\nimport { askLeaveEdit } from '@/utils/LeaveEditDialog';",
  ],
  [
    '    reset() {\n'
      + '      this.$store.dispatch(StoreKeys.INITIALIZE_CONFIG, this.$store.state.currentConfigInfo.confId);\n'
      + '      this.$store.commit(StoreKeys.SET_EDIT_MODE, false);\n'
      + '    },',
    '    async reset() {\n'
      + '      const confirmed = await askLeaveEdit(\n'
      + "        this.$t('interactive-editor.menu.cancel-changes-tooltip'),\n"
      + "        { title: this.$t('interactive-editor.menu.cancel-changes-btn'), stayLabel: '继续编辑', leaveLabel: this.$t('interactive-editor.menu.cancel-changes-btn') },\n"
      + '      );\n'
      + '      if (!confirmed) return;\n'
      + '      this.$store.dispatch(StoreKeys.INITIALIZE_CONFIG, this.$store.state.currentConfigInfo.confId);\n'
      + '      this.$store.commit(StoreKeys.SET_EDIT_MODE, false);\n'
      + '    },',
  ],
])

/* 3. build --------------------------------------------------------------- */

if (!existsSync(join(src, 'node_modules'))) {
  run('bun', ['install'], src)
}
run('bun', ['run', 'build'], src)

/* 4. sync into public/ --------------------------------------------------- */

const dist = join(src, 'dist')
if (!existsSync(join(dist, 'index.html'))) throw new Error('the build produced no dist/index.html')

// Generated trees are replaced wholesale; `extra/` and `data/` are ours.
for (const dir of ['assets', 'fonts', 'web-icons', 'widget-resources', 'item-icons']) {
  rmSync(join(PUBLIC, dir), { recursive: true, force: true })
}
for (const file of ['index.html', 'favicon.ico', 'loading-screen.css', 'theme-fonts.css', 'manifest.json',
  'manifest.webmanifest', 'sw.js', 'workbox-e97c6ee1.js', '.nojekyll', 'schema.json']) {
  rmSync(join(PUBLIC, file), { force: true })
}

// `dist/` replaces the generated files; `extra/` and `data/` are ours and stay.
const SKIP = new Set(['initialization.html', 'conf.yml', 'robots.txt'])
const syncDist = (from, to, relative = '') => {
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const rel = relative ? `${relative}/${entry.name}` : entry.name
    // The first-run setup page talks to external services; this app ships a
    // working conf.yml instead. `conf.yml` in dist would shadow the user's copy.
    if (SKIP.has(rel)) continue
    const fromPath = join(from, entry.name)
    const toPath = join(to, entry.name)
    if (entry.isDirectory()) {
      mkdirSync(toPath, { recursive: true })
      syncDist(fromPath, toPath, rel)
    } else {
      copyFile(fromPath, toPath)
    }
  }
}

syncDist(dist, PUBLIC)

// Two theme backgrounds pointed at image hosts; a local gradient keeps the
// package free of outside requests.
for (const file of readdirSync(join(PUBLIC, 'assets')).filter((f) => f.endsWith('.css'))) {
  const path = join(PUBLIC, 'assets', file)
  let css = readFileSync(path, 'utf8')
  const before = css
  css = css
    .replace(/url\(https:\/\/i\.ibb\.co\/JqcJcGK\/vaporwave-sunset-wallpaper\.jpg\)/g,
      'linear-gradient(160deg,#2b1055,#7597de)')
    .replace(/url\(https:\/\/i\.ibb\.co\/FnLH6bj\/dashy-glass\.jpg\)/g,
      'linear-gradient(160deg,#1b2735,#090a0f)')
    .replace(/url\(https:\/\/i\.ibb\.co\/wdqSsGh\/adventure-bg\.jpg\)/g,
      'linear-gradient(160deg,#35524a,#c3d9c9)')
    .replace(/url\(https:\/\/picsum\.photos\/1920\/1080\)/g,
      'linear-gradient(160deg,#232526,#414345)')
    .replace(/url\(https:\/\/zeabur\.com\/images\/bg\.png\)/g,
      'linear-gradient(160deg,#0f2027,#203a43)')
  if (css !== before) {
    writeFileSync(path, css, 'utf8')
    console.log(`  localised backgrounds in assets/${file}`)
  }
}

// The app's own scripts, and the tag that loads them.
const extraDir = join(PUBLIC, 'extra')
mkdirSync(extraDir, { recursive: true })
for (const file of readdirSync(join(HERE, 'files', 'public', 'extra'))) {
  copyFile(join(HERE, 'files', 'public', 'extra', file), join(extraDir, file))
  console.log(`  copied extra/${file}`)
}

// The editor fetches this to validate YAML; upstream serves the same file.
copyFile(join(src, 'src', 'utils', 'config', 'ConfigSchema.json'), join(PUBLIC, 'schema.json'))

const indexPath = join(PUBLIC, 'index.html')
let index = readFileSync(indexPath, 'utf8')
if (!index.includes('/extra/a11y.js')) {
  index = index.replace(
    '</body>',
    '  <!-- 本应用补充的界面脚本：可读名字、总管 AI 的操作入口、巡检与快照面板 -->\n'
      + '  <script src="/extra/a11y.js" defer></script>\n'
      + '  <script type="module" src="/extra/agent-panel.js"></script>\n'
      + '</body>',
  )
  writeFileSync(indexPath, index, 'utf8')
}

console.log(`\npublic/ synced: ${readdirSync(PUBLIC).length} entries, index.html ${statSync(indexPath).size} bytes`)
