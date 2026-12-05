# Dashy for Dopame OS

自建服务导航面板 Dashy，打包成干净 Dopame OS 上装上就能用的应用：分组与磁贴、界面内编辑并写回 `conf.yml`、磁贴在线状态、主机内存与运行时长、主题与搜索，全部可用。

![首页](docs/screenshots/home.png)

## 原项目

- 上游：https://github.com/lissy93/dashy
- 版本：`4.10.4`（迁移基准 commit `98fc80b765146445d00fd198e2cda0b239345a10`，tag `4.10.4`）
- 许可证：MIT，见 [vendor/dashy/LICENSE](vendor/dashy/LICENSE)
- 技术栈：Vue 3 + Vuex + Vite（前端）、Express（上游后端）

## 改了什么、为什么

1. **Express 换成单文件 `server.ts`。** 平台要求一个后端入口、只 `listen(3000)`（运行时把端口改写成应用私有 socket），且不开额外端口。上游 `server.js` + `services/app.js` + `services/endpoints/*` 的六个接口按原路径重写：`/conf.yml`（也接受 `/config`）、`/config-manager/save`（也接受 `/save-config`）、`/system-info`、`/status-check`、`/ping-check`、`/schema.json`，另加 SPA 回退与 `opensearch.xml`。

2. **配置目录改到 `ACDE_APP_DATA`。** 首次启动把随包的 `public/data/conf.yml` 拷到 `ACDE_APP_DATA/conf.yml`，之后所有读写都在那一份；安装目录保持只读。保存走「先写临时文件再 rename」，写之前把旧版存进 `ACDE_APP_DATA/config-backups/`。

3. **状态检查改成后端判定，且不依赖 ICMP。** 上游 `/status-check` 是后端发 HTTP GET（`pingman` 只用于 `/ping-check`）；干净容器没有 `cap_net_raw`，所以 `/ping-check` 重写为 `net.connect` 到 80/443，2 秒超时。相对路径（如 `/healthz`）指向应用自身，直接进程内应答，不联网也能显示「在线」。HTTP 检查加了墙钟截止时间，DNS 卡住也会在超时后返回「离线」，页面不会一直转圈。

4. **`confirm()` 换成页面内对话框。** 平台里 `window.confirm()` 恒返回 `false`，上游在路由守卫里用它问「离开编辑页会丢弃改动？」，于是导航被拒、用户卡在编辑页。新增 `src/utils/LeaveEditDialog.js`（`role="dialog"`、`aria-modal`、Esc 关闭、焦点在「继续编辑」上），路由守卫改成 `await askLeaveEdit(...)`；同一对话框也接到「放弃修改」按钮上——那个按钮原本一键就丢改动。

5. **前端产物可复现。** `public/` 是上游 tag `4.10.4` 的 `vite build` 产物 + 两处补丁。`frontend/build.mjs` 负责克隆/取上游、打补丁、构建、同步 `public/`，补丁锚点找不到会直接报错，不会静默跳过。

6. **去掉外链。** 删掉上游的首启配置页 `initialization.html`（它引 Google Fonts 和外部背景图），把主题 CSS 里两张 `i.ibb.co` 背景图换成本地渐变，字体全部用 `public/fonts/` 里的本地文件。

## 随包带的 / 现场安装的服务

- 无外部服务、无数据库、无 Docker、无原生模块；后端只用 Node 内置模块（`node:http`/`node:net`/`node:os`/`node:fs`）。
- 配置与快照都写 `ACDE_APP_DATA`，卸载应用不丢用户配置（除非用户删掉该目录）。
- 页面不请求任何第三方 CDN：图标用 emoji，字体在包内。

## 核心功能验证步骤

1. **分组与磁贴**：打开应用，看到「本机服务 / 常用工具 / 书签」三个分组和磁贴；点「GitHub」在浏览器打开 `https://github.com/lissy93/dashy`。
2. **编辑并保存到磁盘**：点右上角铅笔 → 编辑模式 → 点分组末尾「添加新项目」→ 填标题与 URL → 保存 → 点底部「保存到磁盘」→ 刷新（或关掉应用重开），新磁贴还在。`ACDE_APP_DATA/conf.yml` 里能找到它，`config-backups/` 多一个快照。
3. **在线状态**：磁贴右上角有绿/红点，「本机服务」下两个磁贴指向应用自身接口，永远在线；外网磁贴断网时变红并显示「不可达」，页面不白屏。
4. **系统信息**：本机服务分组里的组件显示主机名、系统、运行时长、内存占用环图与负载。
5. **主题与搜索**：右上角「选项 → 主题」切换配色；搜索框输入 `git` 只剩 GitHub。

## 新功能（上游没有）

**① 一键巡检面板**（+5）

面板底部左侧「🛠 维护」→「立即巡检全部磁贴」。后端 `/api/check-batch` 并发检查面板上所有磁贴（每项 2.5 秒上限），返回在线/离线汇总与每项耗时。上游只能等每个磁贴自己按间隔轮询，没有「现在全部检查一次并汇总」的入口。

验证：打开面板 → 点「立即巡检全部磁贴」→ 出现「在线 N / 离线 M（共 K）」和逐项耗时；断开网络再点，全部变离线且不报错。

**② 配置快照与一键回滚**（+5）

每次「保存到磁盘」都把改动前的 `conf.yml` 存进 `ACDE_APP_DATA/config-backups/conf-<时间>.yml`（保留最近 30 个）。同一面板列出快照，点「恢复」即回滚，回滚前的版本也会先存成快照。上游只有导出/导入文件，没有版本历史。

验证：改一个磁贴标题 → 保存到磁盘 → 面板里出现新快照 → 点「恢复」→ 页面重新载入，标题回到改之前。

## 总管能操作（无障碍）

`public/extra/a11y.js` 在运行时给上游那些只有 tooltip 的图标按钮补名字，并整理语义：

- 每个分组变成 `role="region"`，由自己的 `h3` 命名；
- 分组头部的「打开 / 编辑 / 更多」图标按钮 → `role="button"` + 「编辑分组“本机服务”」这样的名字，支持 Enter/Space；
- 右上角配置图标 → 「打开配置编辑器」「进入编辑模式」；
- 小组件刷新按钮 → 「刷新小组件」；
- 磁贴状态点 → `role="img"` + 「服务状态：在线 / 离线 / 检查中」；
- 编辑弹窗里裸 `<input>` 按前面的字段标题补 `aria-label`；
- `html lang` 设成 `zh-CN`。

对话框（`LeaveEditDialog`）与维护面板都自带 `role="dialog"`、`aria-modal`、标题关联、按钮文字名。

## 总管能调用（`acde.config.jsonc` 的 actions）

`public/extra/agent-panel.js` 用页面的 store/router 实现（和用户点按走同一条路径）：

| 动作 | 覆盖的核心功能 | 作用 |
|---|---|---|
| `list_tiles` | ① 分组/磁贴 | 列出分组与磁贴 |
| `search_tiles` | ⑤ 搜索 | 按关键字过滤磁贴 |
| `set_theme` | ⑤ 主题 | 切换主题 |
| `add_tile` | ① ② | 分组内新增磁贴并写回 `conf.yml` |
| `save_config` | ② 写回配置 | 把界面里的配置写盘并留快照 |
| `check_tile_status` | ③ 状态检查 | 后端检查单个链接 |
| `read_system_info` | ④ 系统信息 | 内存、负载、运行时长 |
| `list_snapshots` | 新功能 ② | 列出快照 |
| `restore_snapshot` | 新功能 ② | 回滚到某个快照 |
| `check_all_tiles` | 新功能 ① | 全量巡检 |

调用示例（`acdev action`，参数从 stdin 传可以避开 shell 引号问题）：

```powershell
echo '{"query":"git"}' | acdev action dashy search_tiles -
echo '{"title":"示例","url":"https://example.org","section":"书签"}' | acdev action dashy add_tile -
acdev action dashy read_system_info
```

## 目录结构

```
app-dashy-ATiprime/
├── acde.config.jsonc        # id dashy、entry "/"、backend.port 3000、actions
├── package.json
├── server.ts                # 单文件后端：静态资源 + 六个上游接口 + 巡检/快照 API + SPA 回退
├── public/                  # 上游 dist 产物（含 data/conf.yml 默认配置、schema.json、extra/ 本应用脚本）
├── frontend/                # 前端补丁与可复现构建脚本
│   ├── build.mjs
│   └── files/               # 补丁文件（src/utils/LeaveEditDialog.js、public/extra/*.js）
├── vendor/dashy/            # 上游 LICENSE 与配置样例
├── docs/VERIFICATION.md     # 自测记录
└── MIGRATION-BRIEF.md       # 任务说明（原样保留）
```

## 构建与运行

```powershell
acdev check          # 校验配置
acdev build          # 打包到 .acde/
acdev dev            # 本地起窗口（需要窗口时去掉 --headless）
node frontend/build.mjs   # 改了前端补丁后重建 public/（首次会自动克隆上游，需要 bun 1.4.5）
```

`frontend/build.mjs` 会把上游放到 `.cache/dashy-src`（已 gitignore），构建后只同步 `public/`，不动 `public/data/` 与 `public/extra/`。

## 已知取舍

- **任务书里的 `siteMonitor` / `resources` 是 Dashy 早期（v1/v2）的组件名。** v4.10.4 里对应的实现是：按磁贴的 `statusCheck` + `statusCheckUrl` 判定在线状态（相当于原来的 siteMonitor），以及 `type: system-info` 小组件（相当于原来的 resources，显示内存、负载、运行时长）。默认配置用的是 v4.10.4 的真实键名，否则 Dashy 会把未知组件渲染成「不受支持的组件」。
- 默认配置是单页（`sections` 直接写在 `conf.yml`），没有用 `pages` 多页结构：多页需要额外的子配置文件和网络请求，验收用不到。
- `public/` 里的 `simple-icons` 数据包约 5 MB（上游原样），不加载就只是静态体积。

## 用了哪些 AI 工具

- 迁移、后端重写、前端补丁、无障碍与动作实现：Claude（本会话）。
- 上游源码分析、构建与验收：`acdev` 命令行 + 本地 `bun`/`node`。
- 未使用其它第三方服务。
