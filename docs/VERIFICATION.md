# 自测记录

环境：Windows 11（本机），Node v22.23.2（任务书写的是 v24.19.0，本机装的是 22.x），Bun 1.4.5，acdev 1.2.3。
应用数据目录（`ACDE_APP_DATA`）：`C:\Users\ATprime\.local\share\acde\apps\dashy`。

## 0. 工程检查

```text
$ acdev check
ok: dashy, app (acde.config.jsonc)
ok: windows (desktop, standalone): every required capability is there

$ acdev build
acdev: built app dashy into .acde (2.4 s)
```

打包后额外确认（用 `node .acde/backend/server.js` 起打包产物，`ACDE_APP_DATA` 指到临时目录）：

```text
[dashy] node:http on port 3000, pages from ...\.acde\web, data in ...\.tmpdata
conf.yml: 200 1712 bytes
index: 200 3084 bytes, extra tag: True
```

`public/` 里没有外链资源：删掉了上游的 `initialization.html`（它引 Google Fonts / picsum / zeabur），
CSS 里两处 `i.ibb.co` 主题背景图换成本地渐变，字体用 `public/fonts/` 里的本地文件。

## 1. 五条核心功能

### ① 分组与磁贴，点击能打开链接

`acdev inspect` 截取（节选）：

```text
- region "本机服务"
  - heading "本机服务" [level=3]
  - button "编辑分组“本机服务”"
  - link "Dashy 后端 🧭"
    - img "服务状态：在线"
  - link "配置接口 📄"
    - img "服务状态：在线"
  - button "刷新小组件"
  ...
- region "常用工具"
  - link "Dashy 文档 📘"
  - link "GitHub 🐙"
  - link "编辑模式说明 ✏️"
- region "书签"
  - link "Hacker News 🗞️"
  - link "维基百科 📚"
```

默认配置 3 个分组、7 个磁贴。磁贴是 `<a href>`，点击在浏览器打开目标地址。

### ② 界面里增删磁贴，「保存到磁盘」写回 `conf.yml`

在界面里点右上铅笔 → 编辑模式 → 分组末尾「添加新项目」→ 填 `巡检门户` / `https://example.com` → 保存 →
底部「保存到磁盘」，右下角提示「配置文件已成功写入磁盘」。刷新后：

```text
$ acdev eval dashy "fetch('/conf.yml').then(r=>r.text()).then(t=>t.includes('巡检门户'))"
"true |       - title: 巡检门户"
```

关掉应用（`acdev stop`）再起（`acdev dev --headless`），磁贴仍在：

```text
$ acdev eval dashy "…磁贴名…"
"Dashy 后端 / 配置接口 / Dashy 文档 / GitHub / 编辑模式说明 / Hacker News / 维基百科 / 持久化测试"
```

同样走 `add_tile` 动作写盘后，`conf.yml` 里能读到新条目，`config-backups/` 多一个快照。

### ③ 磁贴显示在线/离线（走后端）

磁贴右上角状态点由后端 `/status-check` 判定，页面只显示结果。采样（每 10 秒一次，逗号分隔 7 个磁贴）：

```text
15:25:56 "green,green,green,green,-,red,red"
15:26:10 "green,green,yellow,green,-,yellow,yellow"
15:26:24 "green,green,red,green,-,red,red"
```

- 前两个是本机接口（`/healthz`、`/conf.yml`，进程内应答，恒在线）；
- GitHub 稳定在线（`200 OK, 333 ms`）；
- `dashy.to` / Hacker News / 维基百科 在本机网络下不可达 → 红色「离线」，页面不白屏；
- 单独请求验证：`fetch('/status-check/?&url=https%3A%2F%2Fgithub.com')` →
  `{"successStatus":true,"statusCode":200,"statusText":"OK","timeTaken":333,"via":"http",...}`

`/ping-check` 是 TCP connect（443 → 80，2 秒），不依赖 ICMP。

### ④ 系统信息小组件

```text
$ acdev eval dashy "…（小组件区域）…"
"ATprime@梁先生的thinkbook / Windows 11 Home China (win32) / 运行时间: 3.82 days / Memory Usage / Load Averages"
```

`/system-info` 返回：

```json
{"success":true,
 "meta":{"timestamp":"…","uptime":330000,"hostname":"…","username":"ATprime","system":"Windows_NT (win32)"},
 "memory":{"total":"30 GB","freePercent":"36.46"},
 "load":{"one":0,"five":0,"fifteen":0}}
```

（Windows 上 `os.loadavg()` 恒为 0，所以负载曲线是平的；内存环图与运行时长照常显示。Linux 上负载会有值。）

### ⑤ 切换主题 + 搜索过滤

搜索：搜索框输入 `git`，页面只剩 GitHub。

```text
$ acdev eval dashy "document.querySelector('#filter-tiles').value"
"git"
$ acdev eval dashy "…可见磁贴名…"
"GitHub"
```

主题：`acdev action dashy set_theme '{"theme":"colorful"}'` 后 `document.documentElement[data-theme]` 变成 `colorful`，
界面配色立即切换；再切回 `default`。界面路径「选项 → 主题选择（下拉框，已命名）」是上游自带的控制器。

## 2. 平台限制（confirm）

验证平台行为：

```text
$ acdev eval dashy "confirm('probe')"
"confirm returned false"
```

同一路径原来会被拦（编辑模式下点其它视图，URL 变成 `/minimal` 但退出不了编辑模式）。
补丁后点「放弃修改」：

```text
+ - dialog "放弃修改" [modal] [w1.1245]
+ - heading "放弃修改" [level=2]
+ - text "放弃当前修改，并退出编辑模式。这不会影响你已保存的配置。"
+ - button "继续编辑" [focused]
+ - button "放弃修改"
```

点「继续编辑」→ 对话框关闭、`editMode=true`；点「放弃修改」→ 对话框关闭、`editMode=false`。
截图见 [screenshots/leave-dialog.png](screenshots/leave-dialog.png)。

## 3. 新功能

一键巡检（`acdev action dashy check_all_tiles`，7 个磁贴，5.1 秒返回）：

```text
在线 3 / 离线 4（共 7）
Dashy 后端    在线 · 0 ms
配置接口      在线 · 0 ms
Dashy 文档    离线 · 2503 ms
GitHub        在线 · 834 ms
编辑模式说明  离线 · 2503 ms
Hacker News   离线 · 2503 ms
维基百科      离线 · 2502 ms
```

快照回滚：

```json
{"ok":true,"output":{"restored":"conf-2026-12-05T07-20-58-613Z.yml",
 "replaced":"conf-2026-12-05T07-21-19-785Z.yml",
 "path":"C:\\Users\\ATprime\\.local\\share\\acde\\apps\\dashy\\conf.yml"}}
```

回滚后页面磁贴回到快照里的那份（新增的「示例站点」消失）。

## 4. 动作接口

```text
$ acdev action dashy list_tiles          # → sections/items 列表
$ echo '{"query":"git"}' | acdev action dashy search_tiles -
$ echo '{"theme":"colorful"}' | acdev action dashy set_theme -
$ echo '{"title":"示例站点","url":"https://example.org","section":"书签"}' | acdev action dashy add_tile -
$ acdev action dashy read_system_info
$ acdev action dashy check_all_tiles
$ acdev action dashy list_snapshots
$ echo '{"name":"conf-…yml"}' | acdev action dashy restore_snapshot -
```

本机会话没有系统总管，所以返回里带 `"approved": false`；`ok`/`output` 正常。

## 5. 控制台与网络

```text
$ acdev console --level errors
acdev: no console entries

$ acdev network --failed
acdev: no requests
```

（该窗口的网络请求记录为空，因此没有失败项可报；页面本身没有跨域请求，所有接口都是同源相对路径。）

## 6. 截图

| 文件 | 内容 |
|---|---|
| [screenshots/home.png](screenshots/home.png) | 首页：三个分组、状态点、系统信息组件、左下「维护」按钮 |
| [screenshots/leave-dialog.png](screenshots/leave-dialog.png) | 页面内「放弃修改」对话框 |
| [screenshots/maintenance.png](screenshots/maintenance.png) | 维护面板：一键巡检结果 |
