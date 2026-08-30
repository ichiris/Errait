# Errait

Errait 是一个面向 Git 新手的终端图形客户端。它不会重新实现 Git，而是用清晰的提交拓扑、状态说明和可选择的操作来安全地调用本机 Git。

当前版本：`0.0.1-alpha`

## 特性

- 常驻的全分支提交拓扑，可用方向键浏览提交并查看作者、日期、正文和变更统计
- 克隆、初始化、暂存、提交、拉取、推送和获取远程更新
- 独立的工作区状态页面，可查看逐文件差异，并按文件暂存或取消暂存；也支持全部暂存和全部取消暂存
- 当前目录常驻显示在状态栏，克隆或切换仓库后同步更新
- 提交拓扑支持 Enter 交互：查看完整提交与补丁、与工作区或另一提交比较，以及在指定提交创建标签
- 支持 revert 安全撤销提交，以及 soft、mixed、hard 三种 reset 回退方式；hard reset 会在明确说明数据风险后再次确认
- 标签管理支持创建、查看、工作区比较、分离 HEAD 检出、删除本地标签和推送全部标签
- 切换、创建、重命名和安全删除分支，以及添加、改址和移除远程仓库
- 拉取、推送、初始化和退出前确认，Git 错误会在界面中完整展示
- 以方向键、Enter 和 Esc 为主的交互；提交拓扑、操作和详情均可聚焦，长详情可滚动
- Catppuccin Latte、Frappé、Macchiato 和 Mocha 四套配色；默认使用 Mocha，可在设置菜单切换
- 英文、简体中文、繁体中文和日语界面；首次运行默认英文，可从明确的语言菜单切换
- 调整终端窗口大小或缩放后自动清屏并重新布局
- 设置持久化到用户配置目录（`~/.config/errait/config.json`）

## 环境要求

- Node.js 20 或更新版本
- Git 2.28 或更新版本（需要 `git switch` 和 `git init -b`）
- 支持 Unicode 与真彩色的交互式终端

## 开发运行

```bash
npm install
npm run dev
```

也可以指定要打开的仓库：

```bash
npm run dev -- /path/to/repository
```

## 构建和安装

```bash
npm run check
npm run build
npm link
errait /path/to/repository
```

## 操作方式

- `←` / `→`：在提交拓扑、操作区和详细信息区之间切换
- `↑` / `↓`：选择提交、操作、分支或设置项；在详细信息区滚动内容
- `Enter`：确认当前选择
- 在提交拓扑中按 `Enter`：打开提交操作、比较和回退菜单
- `Esc`：关闭当前页面；在主页面请求退出
- `Ctrl+C`：立即退出

## 项目

开发者：[ichiris](https://github.com/ichiris)  
主页：[github.com/ichiris/errait](https://github.com/ichiris/errait)  
许可证：[MIT](./LICENSE)

---

## English

Errait is a visual terminal Git client for newcomers. It keeps the commit topology visible, explains repository state, and turns common Git workflows into arrow-key-driven choices.

Run `npm install && npm run dev`, or see `errait --help` after installation. The interface language can be changed under Settings & About.
