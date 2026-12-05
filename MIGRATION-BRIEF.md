# Dashy → Dopame OS 迁移说明（交给执行 AI 的工作说明）

> 你是执行这次迁移的 AI。读完直接动手，不要回头问背景。
> 目标：把 Dashy 迁移成 Dopame OS 应用，通过 Star Hunter 验收。

---

## 0. 一句话任务

把开源项目 **Dashy v4.10.4**（MIT，GitHub `lissy93/dashy`，Vue 2 + Vite + Express）
打包进 `acdev` 工程，做成在干净 Dopame OS 上装上就能用、5 条核心功能全部可用的应用。

同目录下 `app-linuxdash-ATiprime/` 是**已经通过自测的参考实现**（同一赛事的另一个迁移），
`server.ts`、WebSocket 垫片、`public/` 静态资源、README 结构、CI 都可以照抄思路，别重复造轮子。

---

## 1. 现场信息

| 项 | 值 |
|---|---|
| 工程目录 | `D:\ITEMs\AI作品\李大海C-Linux\app-dashy-ATiprime` |
| Git 远端 | `https://github.com/0x00-Migration/app-dashy-ATiprime.git`（只能推这个仓库） |
| 系统 | Windows，Node v24.19.0，Bun 1.4.5，acdev 1.2.3（`acdev doctor` 应全绿） |
| 截止 | **2026-12-10 23:59:59（北京时间）**；只认截止时 `main` 那一版 |
| 领取保护 | **2026-12-07 14:37 前必须至少 push 一次**，否则项目被收回 |
| 提交方式 | 推到远端 main 即提交，无其他入口 |
| 同赛事参考 | `D:\ITEMs\AI作品\李大海C-Linux\app-linuxdash-ATiprime` |

工程现在是 `acdev new` 空模板（`id: my-app`，Hello 页面），全部要改。

---

## 2. 验收标准（决定你写什么）

### 2.1 三条硬指标

1. **完整打包**：前端、后端、依赖程序都在应用包里，不套远程网页壳。
2. **独立运行**：干净 Dopame OS 上只装这一个应用就能跑。
3. **功能完整**：下面 5 条**逐条**可用，只做到一部分算不通过。

### 2.2 Dashy 的 5 条核心功能（验收就查这些）

- [ ] 按配置显示**服务分组和应用磁贴**，点击能打开链接
- [ ] 在界面里**增删磁贴并选「保存到磁盘」**（写回 `conf.yml`）；清掉本地改动后刷新，改动仍在
- [ ] **状态检查**：磁贴显示在线/离线（必须走后端，不验 ping）
- [ ] **系统信息小组件**显示主机内存、运行时长（来自后端）
- [ ] **切换主题**；**搜索栏能过滤磁贴**

### 2.3 难度与分数

官方给 **C 档 10 分，原始分 1**：`后端形态 0 / 数据层 0 / 外部程序 0 / 进程 0 / 页面 1 / 界面 0 / 功能改造 0 / 规模 0`。
唯一那 1 分在「页面」——因为要处理平台限制（见 3.3）。**不要为了"优化"去做不必要的重构。**

### 2.4 可选加分

| 加分 | 要求 | 分 |
|---|---|---|
| 总管能操作 | 按钮/输入框/列表/对话框有可读名字（文字、`aria-label`、关联 `label`），原生元素或正确 `role` | +10 |
| 总管能调用 | 声明一组可调用功能（名字、用途、参数），覆盖 ≥3 条核心功能 | +15 |
| 新功能 | 原项目没有的功能，README 写清用途和验证方法 | 每个 +5，上限 +20 |

---

## 3. 上游分析（已核实）

```
lissy93/dashy  v4.10.4  MIT
├── server.js              Express 入口：读环境变量 PORT（默认 4000）、启动 HTTPS（可选）
├── services/app.js        Express 应用：静态资源 + 所有 API 路由 + 可选 basic auth
├── services/endpoints/    各个接口
├── src/                   Vue 2 + Vuex 前端源码
└── dist/                  `vite build` 产物（迁移时用它）
```

### 3.1 需要保留的后端接口

| 路由 | 作用 | 备注 |
|---|---|---|
| `GET /config` | 返回 `conf.yml` | 前端启动时读配置 |
| `POST /save-config` | 把配置写回 `conf.yml` | 核心功能 2 依赖它 |
| `GET /system-info` | 主机内存、运行时长等 | 核心功能 4 依赖它（`os` 模块） |
| `GET /status-check?url=...` | 在线/离线检查 | 核心功能 3 |
| `GET /schema.json` | 配置 schema | 编辑器用 |
| `GET /ping-check` | ping 检查 | 可用 TCP 连接替代，见 3.3 |

### 3.2 配置与路径

- 配置文件：`USER_DATA_DIR || 'user-data'` 下的 `conf.yml`
- 迁移后必须指到 **应用数据目录**（`ACDE_APP_DATA`），不能写安装目录
- 首次启动时如果没有 `conf.yml`，从包里自带的默认配置拷一份过去

### 3.3 已知坑（重点）

1. **`confirm()` 恒为 `false`**：Dashy 离开编辑页时会 `confirm()` 询问，平台上会直接返回 false。
   改成页面内的对话框（用现有 UI 组件或自己写一个），这是官方扣的那 1 分"页面"项。
2. **状态检查默认用 `pingman` 走 ICMP**：干净容器里通常没有 `cap_net_raw`，ping 会失败。
   改成 **TCP connect 到目标主机端口**（默认 80/443，可按 URL 取），超时 2s，返回 online/offline。
   验收明确说"不验 ping"，所以 TCP 完全符合要求。
3. **端口**：`server.js` 默认 4000。统一改成 `listen(3000)`，并在 `acde.config.jsonc` 写 `"backend": { "port": 3000 }`。
   平台会把 `listen(3000)` 改写成应用私有 unix socket，页面用同源相对路径访问即可。
4. **SPA 路由**：Vue Router 若是 history 模式，未匹配路径要回退到 `index.html`。
5. **搜索"由后端代理"**：先确认构建产物里搜索走的是本地过滤还是请求后端。
   若验收要求后端代理，就加 `GET /api/suggest?q=` 返回匹配的磁贴名（从 `conf.yml` 里算），
   并在前端把搜索框接上去（改 `src/` 后重新 `vite build` 是允许的）。
6. **别把 `node_modules`、`dist` 源码目录整个乱塞**：`public/` 只放构建产物。

---

## 4. 目标架构

```
app-dashy-ATiprime/
├── acde.config.jsonc          # id dashy、entry "/"、backend.port 3000
├── package.json               # name dashy
├── server.ts                  # 后端：静态资源 + /config + /save-config + /system-info + /status-check + /schema.json + SPA 回退
├── src/                       # 可选：只放你自己写的后端辅助模块
├── public/                    # Dashy 的 dist/ 内容（index.html、assets/、favicon…）
├── vendor/dashy/              # 上游快照：LICENSE、原始 conf.yml 示例、构建说明
├── data/conf.yml              # 随包的默认配置（首次启动拷进 ACDE_APP_DATA）
└── README.md
```

`acde.config.jsonc`：

```jsonc
{
  "$schema": "./acde.config.schema.json",
  "type": "app",
  "id": "dashy",
  "label": "Dashy",
  "icon": "dopame-dash",
  "entry": "/",
  "size": [1200, 800],
  "capabilities": {},
  "backend": { "entry": "server.ts", "port": 3000 }
}
```

**默认配置要求**（验收会按它检查）：至少两个分组、几个磁贴（其中一个配 `siteMonitor`）、开启 `resources` 组件、放两个书签。

---

## 5. 执行步骤

### 第 0 步：环境

```powershell
acdev doctor          # 全绿再动手
bun --version         # 1.4.5
```

### 第 1 步：拉上游并构建

```powershell
cd "D:\ITEMs\AI作品\李大海C-Linux\app-dashy-ATiprime"
git clone --depth 1 https://github.com/lissy93/dashy.git vendor/dashy-src
cd vendor/dashy-src
bun install
bun run build          # 产出 dist/
```

把 `dist/` 的内容复制到工程 `public/`：
`index.html`、`assets/`、`favicon.ico`、`manifest.json` 等。
把 `vendor/dashy-src/LICENSE` 复制到 `vendor/dashy/LICENSE`。
删掉 `vendor/dashy-src`（保留 `vendor/dashy` 里的 LICENSE 和默认 conf.yml 示例）。

### 第 2 步：30 分钟路由验证（别跳过）

先写最小 `server.ts`：`GET /` 返回 `public/index.html`、`GET /api/ping` 返回 JSON、静态文件能取到。
配置 `entry: "/"`、`backend.port: 3000`，然后：

```powershell
acdev dev --headless
acdev webs
acdev eval dashy "location.pathname"
acdev console --level errors
```

确认：页面能出、`fetch('/api/ping')` 200、`/assets/...` 200、未知路径回退到 index。
四项都过再继续。

### 第 3 步：实现后端接口

按 3.1 逐个实现，注意：

- 配置读写一律走 `ACDE_APP_DATA`（`process.env.ACDE_APP_DATA`，它也是后端工作目录）
- 首次启动：`data/conf.yml` → `ACDE_APP_DATA/conf.yml`
- `/save-config` 收到 YAML 文本后原子写入（先写临时文件再 rename）
- `/system-info` 用 `os.totalmem/freemem/uptime/hostname`
- `/status-check` 用 `net.connect({host, port})`，2s 超时
- 所有接口出错要返回结构化 JSON，前端不能白屏

### 第 4 步：改 `confirm()` 和搜索

- 用 `acdev dev` 打开编辑页，点返回，确认是否被 `confirm()` 拦住（平台上恒 false → 直接丢弃改动）
- 改成页面内对话框；改 `src/` 后重新 `vite build` 并覆盖 `public/`
- 搜索：输入关键字看是否过滤磁贴；若不走后端，按 3.3 第 5 条处理

### 第 5 步：验收自测

```powershell
acdev dev --headless
acdev inspect                 # 语义树：分组、磁贴、按钮、搜索框
acdev shot dashy -o shot.png  # 截图看效果
acdev console --level errors
acdev network --failed
acdev stop
```

逐条过 2.2 的 5 项。重点：

- 改一个磁贴名字 → 点"保存到磁盘" → 刷新 → 改动还在
- 关掉应用重开 → 改动还在（证明写进了应用数据目录）
- 断网时状态检查显示离线而不是崩溃

### 第 6 步：README（必须）

```markdown
# Dashy for Dopame OS

## 原项目
- 上游：https://github.com/lissy93/dashy
- 版本：v4.10.4（迁移基准 commit: <sha>）
- 许可证：MIT（见 vendor/dashy/LICENSE）

## 改了什么、为什么
1. Express 换成单文件 server.ts（平台要求单入口、不开 TCP 端口）
2. 配置目录改到 ACDE_APP_DATA，首次启动从包内默认配置初始化
3. 状态检查从 ICMP ping 改为 TCP connect（干净环境没有 raw socket）
4. 离开编辑页的 confirm() 改成页面内对话框（平台 confirm() 恒为 false）
5. 搜索联想走后端 /api/suggest（如实现了）

## 随包带的 / 现场安装的服务
- 无外部服务、无数据库；配置与数据写 ACDE_APP_DATA
- 无原生模块

## 核心功能验证步骤
1. 打开 → 看到分组与磁贴，点击磁贴能打开链接
2. 编辑磁贴并"保存到磁盘" → 刷新/重开 → 改动仍在
3. 磁贴显示 online/offline（后端 TCP 检查）
4. 系统信息组件显示内存与运行时长
5. 切换主题；搜索框过滤磁贴

## 用了哪些 AI 工具
- <如实写>
```

### 第 7 步：提交

```powershell
git add -A
git commit -m "feat: migrate Dashy to Dopame OS"
git push origin main
```

---

## 6. 禁止 / 易错

- ❌ iframe 套远程地址
- ❌ 依赖外网 CDN（Dashy 默认字体/图标可能走 CDN，检查 `public/` 里是否有外链，有就本地化）
- ❌ 把配置写到安装目录
- ❌ 引入数据库 / Docker / Redis
- ❌ 用 `better-sqlite3` 之类 Bun 加载不了的 V8 原生扩展
- ⚠️ `confirm()` 恒 false、`prompt()` 恒 null
- ⚠️ 端口统一 3000
- ⚠️ 保留 MIT 许可证和上游署名

---

## 7. 完成定义

1. `acdev check` 无 error、`acdev build` 成功
2. `acdev dev` 下 5 条核心功能全部可用
3. 重启应用后配置改动仍在
4. `public/` 无外网资源
5. README 按模板写全
6. 已推到 main
