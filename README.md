# Gemini 自动选择默认模型与思考强度

一个油猴（Tampermonkey / Violentmonkey）用户脚本：打开网页版 [Gemini](https://gemini.google.com/) 或新建对话时，自动切换到你指定的**模型**与**思考强度（Thinking level）**，省去每次手动点选的麻烦。

[![Greasy Fork](https://img.shields.io/badge/Greasy%20Fork-安装脚本-670000?logo=greasyfork)](https://greasyfork.org/zh-CN/scripts/613055)

## ✨ 功能

- 打开 Gemini 新对话页（`/app`）时，自动切换到目标模型
- 自动调整思考强度（低 / 中 / 高，支持中英文界面）
- 监听 SPA 路由变化，点击「新对话」后也会自动生效
- 默认只在新对话页触发，不会在打开历史对话时强行切换模型
- 在油猴菜单中提供「立即应用默认模型与思考强度」手动触发入口

## 📦 安装

1. 先安装用户脚本管理器，例如 [Tampermonkey](https://www.tampermonkey.net/) 或 [Violentmonkey](https://violentmonkey.github.io/)。
2. 任选一种方式安装脚本：
   - **Greasy Fork（推荐，可自动更新）**：<https://greasyfork.org/zh-CN/scripts/613055>
   - **GitHub**：直接打开 [`gemini-auto-select.user.js`](./gemini-auto-select.user.js) 的 Raw 链接，脚本管理器会弹出安装页面。

## ⚙️ 配置

编辑脚本顶部的 `CONFIG` 对象：

```js
const CONFIG = {
  targetModel: 'Argon',           // 目标模型名称（部分匹配，不区分大小写）
  targetThinking: ['高', 'High'], // 目标思考强度（中英文别名，命中其一即可；不需要调整设为 null）
  onlyOnNewChat: true,            // 仅在新建空白对话页触发
  debug: false,                   // 设为 true 后可在控制台查看匹配日志
  timeoutMs: 10000,               // 等待页面元素渲染的最大超时（毫秒）
};
```

| 选项 | 说明 |
| --- | --- |
| `targetModel` | 常见值：`Auto`、`Helium`、`Neon`、`Argon`、`Carbon`（Ultra） |
| `targetThinking` | 常见档位：`['低', 'Low']` / `['中', 'Medium']` / `['高', 'High']` |
| `onlyOnNewChat` | `true` 时只在 `/app`、`/u/0/app` 等新对话路径触发 |
| `debug` | 打开后在 F12 → Console 中输出 `[Gemini Auto-Select]` 日志 |
| `timeoutMs` | 页面加载较慢时可适当调大 |

> 提示：通过 Greasy Fork 安装并修改配置后，脚本更新可能会覆盖你的修改，请在更新后重新检查配置。

## 🛠️ 故障排查

Gemini 网页界面经常改版，如果脚本失效：

1. 将 `debug` 设为 `true`，刷新页面，在控制台查看日志定位哪一步没有匹配到。
2. 确认 `targetModel` / `targetThinking` 的文案与当前界面上显示的一致。
3. 欢迎在 [Issues](../../issues) 中反馈，附上控制台日志与界面语言。

## 📄 许可证

[MIT](./LICENSE)
