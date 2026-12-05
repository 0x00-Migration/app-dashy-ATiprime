# 上游快照

- 上游：https://github.com/lissy93/dashy
- 版本：`4.10.4`，commit `98fc80b765146445d00fd198e2cda0b239345a10`
- 许可证：MIT，见 [LICENSE](LICENSE)
- 版权归 Alicia Sykes 与 Dashy 贡献者所有

这里只留许可证和一份配置样例（`conf.example.yml`，与 `public/data/conf.yml` 相同）。
完整源码不随仓库提交：`frontend/build.mjs` 会按 tag `4.10.4` 重新克隆到 `.cache/dashy-src` 再打补丁构建，
产物同步进 `public/`。补丁内容见 `frontend/files/` 与 `frontend/build.mjs` 里的 `edit(...)` 锚点。
