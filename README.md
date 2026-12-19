# ![Funscript Studio](docs/showcase/header.svg)

<p align="center">
  <a href="#中文">中文</a> · <a href="#english">English</a> ·
  <a href="https://github.com/Atani0/funscript-studio/releases/tag/v6.0.0-personal.1">下载源码 / Source</a> ·
  <a href="AGENTS.md">Agent 安装指南 / Agent setup</a> ·
  <a href="docs/个人版6.0操作说明.md">操作说明</a> · <a href="CHANGELOG.md">版本记录 / Changelog</a>
</p>

<p align="center">
  在同一个窗口里播放视频、生成脚本、精修六轴曲线。视频和脚本都留在本机。<br>
  Play a video, generate a draft and fine-tune six tracks in one desktop app. Your files stay local.
</p>

**6.0.0-personal.1 · 仅发布源码 / Source only**　不提供安装包或 EXE。 [安装与运行](#安装与运行) · [Run from source](#installation-and-usage)

[![播放器：视频与六轴曲线共用同一个播放头 / Video and six synchronized tracks](docs/showcase/player.png)](docs/showcase/player.png)

| [![按封面浏览本地目录 / Browse local folders](docs/showcase/library.png)](docs/showcase/library.png) | [![对照原稿和混合生成候选稿 / Compare a generated draft with the original](docs/showcase/candidate.png)](docs/showcase/candidate.png) | [![离线模拟设备输出 / Simulate output without hardware](docs/showcase/output.png)](docs/showcase/output.png) |
| :---: | :---: | :---: |
| 媒体库 · Library | 候选稿对比 · Compare drafts | 离线模拟 · Simulation |

<sub>点击截图查看原图。演示视频和脚本均为合成样例，未连接实体设备。 / Click to enlarge. Screenshots use synthetic media and scripts, with no hardware connected.</sub>

**作者寄语**

> 自己动手，丰衣足食

## 中文

### 项目简介

Funscript Studio 从一个简单的想法开始：播放时发现动作和画面对不上，停在那一秒就能改，不必切换软件再找一遍进度。

把视频拖进播放器，软件会自动查找同目录下的同名 funscript。已有脚本可以直接编辑；没有脚本时，可以先生成候选稿。原稿和候选稿共用同一条时间轴，方便来回对照。只有点击「采用此稿」才会修改当前脚本，采用后也可以撤销。

### 在 6.0 里可以做什么

- **整理媒体库**：按需添加目录，浏览封面或详细信息、恢复进度、保存播放列表。索引不复制视频，批量移动或移入回收站前需要二次确认。
- **看画面、调曲线**：在观影、紧凑六轨和精修布局间切换，或只显示升降轨。升降、前后、左右、旋转、侧倾、俯仰共用一个播放头，支持缩放、拖动和关键帧编辑。窗口化与全屏镜像不重复播放声音。
- **生成与复核**：快速生成跟随节拍；混合生成结合音频事件与画面运动，可选混合模式 +3、高能模式 +2 或节拍优先。可以查看质量指标、替换局部片段、盲比三份候选稿，导出时默认保护原稿。离线导演使用本地规则或导入的 JSON，未接入视频大模型或外部 API。
- **记录个人偏好**：影片和脚本分开评分。整稿、单轴和片段的星级与标签按版本保存在本地。评分不会自动训练。要导入样本、拟合参数或匹配相似片段，请打开「风格 → 样本管理与备份恢复」。
- **模拟与输出**：无需连接设备就能检查各轴限位和命令目标。可选用独立输出进程，通过 USB 串口向 OSR2 / SR6 发送 T-Code 指令。

[媒体库与本地助手](docs/6.0媒体库与本地助手.md)介绍了如何导出不含片名与备注的评分汇总，以及如何使用 `backend/studio_assistant.py` 按指定路径复核视频与脚本。查询索引不会修改媒体库；离线复核和候选生成会将结果写入新报告目录。

> 设备输出仅做模拟测试；位置条是命令估计，不是设备回传，软件停止不保证硬件急停。先用「仅预览」和文件副本试用。感知 JSON、缓存、批处理报告和备份可能含本地路径或画面，详见[隐私清单](docs/6.0媒体库与本地助手.md#本地隐私与导出前检查)。

### 下载与运行

**交给本机 Agent 安装**：如果你的助手能在 Windows 电脑上运行命令，可以把下面这段话发给它。[AGENTS.md](AGENTS.md) 在仓库的 `main` 分支中，早期 6.0 发布附件不含这份指南。

> 请从 https://github.com/Atani0/funscript-studio 的 main 分支获取源码，先读 AGENTS.md。检查环境，缺少系统工具时先征得我同意。安装项目依赖、编译并完成离线自检，然后帮我启动软件，告诉我下次怎么打开。不要连接实体设备或使用我的私人文件。

[下载 6.0 源码](https://github.com/Atani0/funscript-studio/releases/tag/v6.0.0-personal.1)，选择 `FunscriptStudio-Source-Personal-6.0.zip`。内含源码、测试、文档和锁文件，不含运行时、私人媒体和训练数据。完整解压后，在包含 `package.json` 的目录按[安装与运行](#安装与运行)操作。首次安装需要联网下载依赖，日常启动不自动安装。

Windows 从源码启动时，默认配置目录为 `%APPDATA%\Funscript Studio Personal 5 Dev`，与自行打包的个人版分开。升级前请备份原始文件和完整配置目录，不要直接覆盖旧库。

### 架构概览

桌面界面使用 Electron、React 和 TypeScript。本地 Python 后端分析声音、画面运动、人体动作、互动强度和镜头变化。

```text
Video + Audio
  -> Python Perception Engine
  -> Hybrid Generator / Learning Module
  -> React Timeline Editor
  -> Exported Funscript
  -> Optional local T-Code device bridge
```

主要目录：

- `electron/`：Electron 主进程和 preload 桥接
- `src/`：React + TypeScript 前端界面
- `backend/`：本地 Python HTTP 后端
- `backend/perception/`：感知层时间线生成
- `backend/generation/`：事件提取、运动规划、动作合成、质量评估
- `backend/learning/`：训练集、学习配置、相似片段索引
- `backend/director/`：建议协议、离线规则、帧时间与盲比评估
- `electron/engine/`：输出进程与高精度时钟
- `scripts/`：安装、启动、便携版打包脚本

### 安装与运行

推荐环境：

- Windows 10 / 11
- Node.js 24 (x64)
- pnpm 11.25.0
- Python 3.12+
- FFmpeg，或项目中的 `ffmpeg-static` 依赖

安装依赖：

```powershell
.\install.bat
```

启动预览版：

```powershell
.\start.bat
```

完成安装后，开发启动只检查本地依赖，缺失时请重新运行安装脚本。开发模式：

```powershell
pnpm run dev
```

运行检查：

```powershell
pnpm run typecheck
pnpm run build
.\.venv\Scripts\python.exe -m pytest tests
```

本次验证环境为 Windows x64、Node 24.17、pnpm 11.25、Python 3.12。开发模式需要允许 Electron、esbuild 与 ffmpeg-static 获取二进制文件。运行 `pnpm run compile` 后可测试：

```powershell
.\.venv\Scripts\python.exe -m pytest tests
node --test tests/device_output_test.cjs tests/media_preview_test.cjs tests/media_files_test.cjs tests/project_test.cjs tests/scheduler_test.cjs
```

可选：如果只在本机自行构建 Windows 便携版，请自备独立的 Python 运行时（含 cv2、numpy、sqlite3 和完整标准库），设置 `PYTHON_RUNTIME_DIR` 指向它，不能指向输出目录。从源码启动不需要此步骤。再次分发前请核对[第三方组件](docs/third-party.md)及对应源码。

```powershell
.\build-preview.bat
```

输出文件会生成在 `outputs/` 目录下。源码包用 `pnpm run package:source`。不要用 NSIS 构建代替已验收的便携流程。

### 隐私说明

- 软件默认本地优先。
- 不会自动上传用户视频、funscript、训练集、感知层 JSON、学习配置或生成结果。
- 用户数据目录不应提交到 GitHub。
- 如果未来加入外部 API，用户必须手动配置并理解隐私风险。

### 设备控制安全说明

设备输出仍是实验功能，请谨慎使用。

- 连接实体设备前，请先设置轴向限位、振幅、速度和频率范围。
- 建议先用预览模式检查脚本。
- 项目不对外部设备或不安全限位造成的风险负责。
- 默认限位较保守，用户可以在设备调试面板中调整。

### 当前状态

状态：**Alpha**

已知限制：

- 自动生成脚本质量仍可能不稳定。
- 感知层对真人、3D 动画、2D 动画、剪辑视频的识别效果不同。
- 当前学习模块以参数拟合和相似片段匹配为主，尚未内置深度学习模型。
- 默认不包含示例视频、样本脚本或训练数据。
- 设备支持取决于系统串口、硬件和用户授权。
- 部分视频格式会通过 FFmpeg 转换为本地临时 MP4 预览。

路线图：

- 更好的感知层特征验证工具
- 更稳定的混合生成配置
- 更安全的设备模拟和校准流程
- 更清晰的插件 / 模型扩展接口
- 保持本地优先的前提下，预留未来深度模型接入能力

### 安全与贡献

- 安全说明请阅读 [SECURITY.md](SECURITY.md)
- 贡献指南请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)
- 许可证：MIT，见 [LICENSE](LICENSE)；[第三方组件](docs/third-party.md)

---

## English

Funscript Studio started with a simple idea: if a movement looks out of sync, pause the video and fix it right there, without hunting for the same frame in another app.

Drop a video into the player to load matching funscript files from its folder. Edit an existing script or generate a draft. Compare the two at the same playhead position before you decide. A draft stays in preview until you accept it, and you can undo that choice.

### What's in 6.0

- **Media library** — Browse folders by cover or details, resume playback and save queues. The index does not copy your videos. Moving files or sending them to the recycle bin requires confirmation.
- **Six synchronized tracks** — View stroke, surge, sway, twist, roll and pitch together, collapse to stroke only or switch to detailed keyframe editing. Zoom and scrub the timeline. Windowed and fullscreen mirrors stay muted.
- **Generation and review** — Start with beat-based generation or combine audio events with visual motion. Try Hybrid +3, Energetic +2 or beat-matched mode. Review quality metrics, replace a section, compare three drafts blind and export without overwriting the original by default. The offline director uses local rules or imported JSON, not an external API or a video language model.
- **Personal preferences** — Rate videos separately from scripts. Keep versioned ratings and tags for a whole script, one axis or a clip. Ratings never start training. Sample import, parameter fitting and similar-segment matching are separate tools.
- **Output** — Check command targets and axis limits in simulation. An independent output process can optionally send T-Code to an OSR2 or SR6 over USB serial.

The [local assistant guide](docs/6.0媒体库与本地助手.md) (Chinese) covers aggregate feedback exports without file names or notes. The offline CLI can query the library, review selected files and generate drafts in a separate report directory without changing the library.

> Device output was tested in simulation only. Indicators are command estimates, not hardware feedback. Software stop is not a hardware emergency stop. Use preview-only mode and copies first. Perception JSON, backups, caches and batch reports may contain private paths or media.

### Downloads

**Setup with a local agent**: if your assistant can run commands on your Windows PC, send it the prompt below. [AGENTS.md](AGENTS.md) is on `main` and is not in the original 6.0 release archive.

> Get the main branch of https://github.com/Atani0/funscript-studio and read AGENTS.md first. Check prerequisites and ask before installing system tools. Install project dependencies, build, run the offline smoke test, then launch the app and tell me how to reopen it. Do not connect hardware or use personal files.

[6.0.0-personal.1](https://github.com/Atani0/funscript-studio/releases/tag/v6.0.0-personal.1) is a **source-only preview** with a Simplified Chinese interface. No EXE, installer or portable build is provided. Extract `FunscriptStudio-Source-Personal-6.0.zip` into a test folder, then follow [Installation and usage](#installation-and-usage) from the directory containing `package.json`. The archive includes source, tests, documentation and lockfiles, but no runtime or user data. Initial setup downloads dependencies.

On Windows, the development profile defaults to `%APPDATA%\Funscript Studio Personal 5 Dev`, separate from local packaged builds. Back up your original files and profile before upgrading.

### Architecture

The desktop UI uses Electron, React and TypeScript. A local Python backend analyzes audio, visual motion, body movement, interaction intensity and shot changes. Videos, scripts and results are not automatically uploaded.

```text
Video + Audio
  -> Python Perception Engine
  -> Hybrid Generator / Learning Module
  -> React Timeline Editor
  -> Exported Funscript
  -> Optional local T-Code device bridge
```

Main directories:

- `electron/`: Electron main process and preload bridge
- `src/`: React + TypeScript renderer UI
- `backend/`: local Python HTTP backend
- `backend/perception/`: perception timeline generation
- `backend/generation/`: event extraction, motion planning, action synthesis, and quality metrics
- `backend/learning/`: training datasets, learned profiles, and similarity index
- `backend/director/`: offline suggestions, frame timing and blind comparisons
- `electron/engine/`: output process and high-resolution clock
- `scripts/`: install, start, and portable packaging helpers

### Installation and usage

Recommended environment:

- Windows 10 / 11
- Node.js 24 (x64)
- pnpm 11.25.0
- Python 3.12+
- FFmpeg, or the bundled `ffmpeg-static` dependency

Install dependencies:

```powershell
.\install.bat
```

Start preview build:

```powershell
.\start.bat
```

Run the installer first. The development launcher checks local dependencies without installing packages. Development mode:

```powershell
pnpm run dev
```

Run checks:

```powershell
pnpm run typecheck
pnpm run build
.\.venv\Scripts\python.exe -m pytest tests
```

Optional local packaging: provide a standalone Python runtime with OpenCV, NumPy, SQLite and the standard library and point `PYTHON_RUNTIME_DIR` to it, outside the output directory. This is not required to run from source. Check [third-party notices](docs/third-party.md) and corresponding sources before redistributing binaries.

```powershell
.\build-preview.bat
```

Build outputs are written under `outputs/`.

### Data privacy

- The software is local-first by default.
- It does not automatically upload user videos, funscripts, training datasets, perception JSON, learned profiles, or generated outputs.
- User data directories should not be committed to GitHub.
- If external API integrations are added in the future, users must configure them explicitly and understand the privacy risks.

### Device-control safety note

Device output is experimental and should be used carefully.

- Set axis limits, amplitude, speed, and frequency ranges before testing with physical devices.
- Verify scripts in preview mode first.
- The project is not responsible for risks caused by external devices or unsafe limits.
- Default limits are intentionally conservative and can be adjusted in the device panel.

### Development status

Status: **Alpha**

Known limitations:

- Generated script quality can still be unstable.
- Perception accuracy varies across live-action, 3D animation, 2D animation, and heavily edited videos.
- The current learning module uses parameter fitting and similar-segment matching rather than a built-in deep learning model.
- No default sample videos, sample scripts, or training datasets are included.
- Device support depends on serial availability, hardware, and user permission.
- Some media formats are converted to temporary local MP4 previews using FFmpeg.

Roadmap:

- Better perception feature validation tools
- More robust hybrid generation profiles
- Safer device simulation and calibration workflows
- Cleaner plugin / model extension points
- Future deep-model integration while keeping the local-first default

### Security and contributing

- Read [SECURITY.md](SECURITY.md) for security notes.
- Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening issues or pull requests.
- License: MIT. See [LICENSE](LICENSE) and [third-party notices](docs/third-party.md).
