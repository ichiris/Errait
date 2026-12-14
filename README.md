# Errait

Errait 是一个在终端中运行的可视化 Git 客户端，主要面向刚开始使用 Git、记不住命令，或者更喜欢通过菜单完成日常操作的开发者。

它会持续显示仓库的提交拓扑，并把常用 Git 操作整理成可以用方向键选择的流程。Errait 不会替代 Git，也不会把代码上传到其他服务；所有操作最终都由本机 Git 完成。

> 当前版本：`0.0.5-alpha`。这是早期预览版本，建议先在有备份或可恢复的仓库中使用。

## 你可以用它做什么

- 查看所有分支的提交拓扑、提交作者、日期、说明和变更统计
- 查看工作区中未暂存和已暂存的文件，并逐个暂存、取消暂存或查看差异
- 创建提交，拉取、推送和获取远程更新
- 克隆仓库，或者在当前目录初始化新仓库
- 创建、切换、重命名和安全删除分支
- 添加、修改和移除远程仓库
- 创建、查看、检出、删除和推送标签
- 比较提交、查看完整补丁，以及使用 revert 撤销提交
- 使用 soft、mixed 或 hard reset 回退历史；危险操作会再次说明风险并要求确认

## 运行要求

- Git 2.28 或更高版本
- 支持 Unicode 的交互式终端
- 使用独立可执行文件时不需要安装 Node.js
- 从源码运行时需要 Node.js 20 或更高版本

如果系统中没有 Git，Errait 仍然可以启动。请在“操作”中选择“安装 Git”，使用自动安装或查看适合当前系统的手动安装命令。

## 安装

### Windows（PowerShell）

```powershell
irm https://raw.githubusercontent.com/ichiris/errait/main/scripts/install.ps1 | iex
```

### Linux x64

```bash
curl -fsSL https://raw.githubusercontent.com/ichiris/errait/main/scripts/install.sh | sh
```

安装器会在交互式终端显示 Errait 点阵开场和目标版本，确认后开始下载并显示进度。再次运行相同命令即可更新。自动化可设置 `ERRAIT_INSTALL_YES=1` 跳过确认。

## 第一次使用

在仓库目录中运行：

```bash
errait
```

也可以直接指定仓库路径：

```bash
errait /path/to/repository
```

如果目标目录还不是 Git 仓库，操作区会提供“初始化仓库”和“克隆仓库”。初始化只会在当前目录建立 Git 仓库，不会自动创建提交或上传文件。

## 基本操作

| 按键 | 作用 |
| --- | --- |
| `←` / `→` | 在提交拓扑、操作区和详细信息区之间切换 |
| `↑` / `↓` | 选择项目，或在详细信息中滚动 |
| `Enter` | 打开当前项目或确认操作 |
| `Space` | 在工作区状态中暂存或取消暂存当前文件 |
| `Esc` | 返回上一页；在主界面请求退出 |
| `Ctrl+C` | 立即退出 Errait |

需要输入文字时，例如提交说明、分支名称或远程地址，可以用 `←` / `→`、`Home` 和 `End` 移动光标；输入完成后按 `Enter` 提交，按 `Esc` 取消。

## 常见使用流程

### 设置提交署名和 GitHub 账户

在操作区打开「账户管理」，可以分别设置 Git 提交记录中的姓名和邮箱。全局设置用于本机账号下的仓库。当前仓库的设置优先，清空它即可移除该仓库的覆盖。修改只影响之后创建的提交。若希望 GitHub 将提交关联到你的个人资料，请使用账户已验证的邮箱，或 GitHub 提供的 `noreply` 地址。[GitHub 提交邮箱说明](https://docs.github.com/en/account-and-profile/how-tos/email-preferences/setting-your-commit-email-address)

在「操作 → 账户管理 → GitHub 账户」选择浏览器登录。若 Git 已为 GitHub 配置 Git Credential Manager，Errait 会打开浏览器并等待你完成授权，然后显示已保存的账号。Git 访问 GitHub 的 HTTPS 远程时会通过凭据助手使用这些账号。Git for Windows 自带 Git Credential Manager，安装时可选择启用。[GitHub 凭据说明](https://docs.github.com/en/get-started/git-basics/caching-your-github-credentials-in-git?platform=windows)

也可以使用 GitHub CLI（`gh`）登录、切换或退出账号。Windows 和 Linux 的 x64、ARM64 用户可以在菜单选择「安装 GitHub CLI 并登录」。Errait 会下载并校验官方版本，将它安装到自己的用户配置目录，然后继续授权。按 GitHub CLI 的提示在浏览器完成授权，回到 Errait 后可确认启用 GitHub HTTPS 凭据。SSH 远程使用 SSH 密钥。[GitHub CLI 凭据配置说明](https://cli.github.com/manual/gh_auth_setup-git)

### 查看并提交改动

1. 在操作区选择“查看工作区状态”。
2. 用 `←` / `→` 在“未暂存”和“已暂存”之间切换。
3. 用 `↑` / `↓` 选择文件。
4. 按 `Enter` 查看该文件的差异，按 `Space` 暂存或取消暂存。
5. 返回主界面，选择“创建提交”并输入提交说明。

也可以使用“暂存所有改动”或“取消暂存所有改动”一次处理全部文件。

### 浏览提交历史

把焦点切换到提交拓扑，使用 `↑` / `↓` 选择提交。右下角会显示当前提交的详细信息；在详细信息区按 `Enter` 可以最大化查看。

在提交拓扑中按 `Enter`，可以查看完整提交、比较历史、创建标签、revert 或选择 reset 模式。

### 同步远程仓库

- “获取远程更新”只更新远程引用，不合并当前分支。
- “拉取远程更新”会执行 Git pull。
- “推送到远程”会执行 Git push。

拉取和推送前会显示确认提示。身份验证、分支保护或合并冲突仍由 Git 和远程托管服务决定，失败时 Errait 会显示 Git 返回的错误。

## 设置

在“设置与关于”中可以修改：

- 界面语言
- Catppuccin 配色
- 提交拓扑最多读取的提交数量

设置保存在用户配置目录的 `errait/config.json` 中。Windows 通常位于用户配置目录，Linux 通常位于 `~/.config/errait/config.json`。

## 安全说明

- Errait 调用本机 Git，不会自行同步、托管或上传仓库内容。
- pull、push、初始化、分支/标签删除以及历史回退等操作会先要求确认。
- `hard reset` 会丢弃指定提交之后的提交以及工作区改动，请只在确认数据可以丢失时使用。
- 删除分支默认采用 Git 的安全删除方式；尚未合并的分支不会被强制删除。
- 如果不确定某项操作的影响，可以按 `Esc` 返回，不会执行命令。

## 遇到问题

- **提示找不到 Git**：从操作区选择“安装 Git”，或者先在终端确认 `git --version` 可以运行。
- **字符或边框显示异常**：换用支持 Unicode 的现代终端，并选择包含完整符号的等宽字体。
- **颜色不清楚**：在“设置与关于”中切换 Latte、Frappé、Macchiato 或 Mocha。
- **拉取或推送失败**：检查远程地址、网络、凭据和当前分支是否设置了上游。
- **窗口内容太拥挤**：适当增大终端窗口；列表会自动滚动以保持当前选择可见。

## 项目信息

- 开发者：[ichiris](https://github.com/ichiris)
- 项目主页：[github.com/ichiris/errait](https://github.com/ichiris/errait)
- 许可证：[MIT](./LICENSE)
