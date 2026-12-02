# Markdown 中文翻译 · DSH 插件

[![validate](https://github.com/hrz-x/dsh-md-zh-translate/actions/workflows/validate.yml/badge.svg)](https://github.com/hrz-x/dsh-md-zh-translate/actions/workflows/validate.yml)

在 DeepSeek Harness Web GUI 的右侧面板里，用中文读 Markdown 文件。

插件会在文件预览的标题栏加一个 **中文** 按钮。点一下，就在文档旁边新建标签页，显示整篇文档的中文机翻结果，按 Markdown 排版渲染；原文件不会被修改。

[English](README.md) | 中文

## 功能

- **一个按钮，无需配置**：只对 `.md` / `.markdown` / `.mdx` 出现，位置在预览自带控件之后。
- **保留文档结构**：标题、列表、表格、引用、链接、图片、代码块以及文件头部的 YAML 信息都保持原样；围栏代码不会送去翻译。
- **保护 Markdown 语法**：送翻前把行内代码与链接/图片目标换成令牌，翻完再还原——机翻会把反引号变成引号、把 `()` 变成全角括号，直接翻会把代码和链接弄坏。
- **边译边读**：长文档按块切分、依次翻译，读到一半就能看；翻译过程中有 **停止**，已译内容保留。
- **不会白译**：标签页正文常驻，切换标签、移动窗格、折叠右栏都不会丢掉已完成的译文或重复上传文档。
- **失败可恢复**：每个主机请求 60 秒超时；失败时保留已译部分，并给出本地化的原因与重试按钮。

## 环境要求

- DeepSeek Harness `0.2.x`（声明在 `engines.dsh`，在 `0.2.2-rc.5` 上验证）。
- Web GUI（`dsh web` 或桌面版）。
- 主机组合里挂载了翻译服务：`translator` 插件。它随实验性的 CoT 翻译 bundle 提供，多数配置已自带；没有时标签页会明确提示"未启用翻译服务"，而不是静默失败。

## 安装

图形界面：**Plugins → 添加插件**，粘贴

```
git+https://github.com/hrz-x/dsh-md-zh-translate.git
dsh-md-zh-translate            # 发布到 npm 之后
```

命令行：

```sh
dsh plugin --profile desktop add git+https://github.com/hrz-x/dsh-md-zh-translate.git
```

对桌面版 profile 执行 CLI 前请先完全退出应用。装好后刷新页面（Ctrl+R）让新的浏览器包加载，并在 **Plugins** 里确认该 bundle 已启用。

用分支或标签的 Git 规格可以安装，但 **Plugins** 里不会出现可升级状态；自动升级需要 npm 包，或把 Git 规格钉到完整 commit。

## 使用

1. 在右侧面板打开一个 Markdown 文件（**Files** 面板、聊天里的文件链接或任意预览都行）。
2. 点标题栏的 **中文**；悬停提示会说明"正文会发送到已配置的翻译服务"。
3. 译文以 `中文 · <文件名>` 为标题在旁边打开；用面板的拆分按钮可以左右对照。
4. **停止** 中止本次翻译；**从头重试** 重新开始；**重新翻译** 重跑已完成的译文。检测到文档本来就是中文时会直接显示原文，除非你坚持翻译。

## 实现方式

| 部分 | 位置 |
|---|---|
| 标题栏按钮 | 插槽 `sidebar.right.tab.document.actions` |
| 翻译标签页 | 标签类型 `markdown-zh`，正文注册在 `sidebar.right.pane.tab` |
| 读取源文件 | `POST /dsh-md-zh-translate/source` → `ctx.fs` |
| 翻译 | `POST /dsh-md-zh-translate/translate` → `ctx.translator` |
| 渲染 | 插件自带的 Markdown 渲染器（React 元素，不用 `innerHTML`） |

主机路由只接受来自 GUI 页面的同源请求，源文件上限 4 MiB，返回带稳定 `code` 的 JSON，页面据此显示本地化原因。

## 什么会离开本机

文档正文会发送到主机的翻译服务——即 profile 里的 `translator` 插件，默认 Bing，或该插件配置的提供方。请只翻译允许交给该服务的文档。译文中的图片按其自身 URL 加载，或走已鉴权的 `api/file` 路由；不会写入会话日志。

## 限制

- 机翻结果仅供参考，不是可编辑的译文。
- 每个标签页一次只发一个请求；很长的文档即使边译边显示也需要一些时间。
- 源码里的 HTML 按文本显示；`javascript:`、`data:` 等非 Web 协议的链接只显示为文字。
- 刷新页面会重新挂载已打开的翻译标签并再翻一次。

## 开发

没有构建步骤：`client.js` 是 Web 客户端的懒加载 CJS 格式浏览器包，`index.js` 是主机半。

```sh
node scripts/check.mjs      # 校验清单、语言文件、bundle id、补丁与打包文件
```

这些检查也会在每次 push 时由 CI 执行。

## 许可证

[MIT](LICENSE)
