# Funscript Studio

**中文 | [English](#english)**

Funscript Studio 是一个本地优先的桌面端 funscript 编辑器与生成工具，面向视频播放、时间轴精修、感知层分析、混合生成、脚本导出和可选的 OSR2/SR6 设备预览调试。

**6.0.0-personal.1** · 个人版公开预览 · [下载源码](https://github.com/Atani0/funscript-studio/releases/tag/v6.0.0-personal.1) · [版本记录](CHANGELOG.md) · [操作说明](docs/个人版6.0操作说明.md) · [媒体库与本地助手](docs/6.0媒体库与本地助手.md)

**本次只发布源码，不提供 EXE、便携包或安装程序。** Windows 用户请先看[安装与运行](#安装与运行)。首次安装需联网下载开发依赖；日常启动不自动安装依赖。

> 设备输出仅做模拟测试；位置条是命令估计，不是设备回传，软件停止不保证硬件急停。先用「仅预览」和文件副本试用。感知 JSON、缓存、批处理报告和备份可能含本地路径或画面，详见[隐私清单](docs/6.0媒体库与本地助手.md#本地隐私与导出前检查)。

6.0 新增本地目录索引、封面与详情浏览、进度和独立视频星级、可收起到升降单轨的时间轴、播放列表及多选整理。目录按需添加，视频不复制；脚本评分与视频评分各自保存。移动、回收需要二次确认。离线助手仅查询本地索引或按明确 ID 写入新的报告目录。请先完整备份个人数据目录。

- 观影 / 紧凑六轨 / 精修；整稿、单轴和片段星级与标签，按版本保存在本地。评分不自动训练。
- 可导出不含片名与备注的汇总，或用 backend/studio_assistant.py 对指定文件执行离线复核、分析或候选生成。
- 六轴轨道、单一媒体时钟、独立输出进程。候选只预览，采用可撤销，导出保护原稿。
- 频谱瞬态、局部运动、分轴证据；个人收藏和整片留出验证。旧训练页在「风格 → 样本管理与备份恢复」。
- 离线导演：模拟建议或输入 JSON、局部替换、三稿盲比。未接视频大模型或外部 API。
- 在 Windows 上从源码启动时，默认配置根目录为 `%APPDATA%\Funscript Studio Personal 5 Dev`，与自行打包的个人版分开。升级前备份原始文件和配置，不要直接覆盖旧库。

## 中文

### 项目简介

Funscript Studio 使用 Electron + React + TypeScript 构建桌面 UI，并通过本地 Python 后端进行音频、视频、人体动作、互动强度和镜头感知分析。它的目标是把“视频 → 自动生成脚本 → 可视化编辑 → 导出 → 可选设备预览”整合到一个本地工具里。

项目默认本地运行，不会自动上传视频、脚本、训练数据或生成结果。

### 主要功能

- 本地视频导入与播放
- 专业曲线时间轴编辑器
- 播放头同步、缩放、拖动、节点编辑
- funscript 导入与导出
- 同目录同名脚本自动导入
- 多轴脚本基础支持：升降、前后、左右、旋转、侧倾、俯仰
- 快速节拍生成
- 感知层分析
- 混合生成 / Hybrid Generate
- 混合模式 +3、高能模式 +2、节拍优先模式
- 训练集导入、参数拟合、相似片段匹配
- 质量评估指标
- 本地 Python 后端
- 可选 OSR2 / SR6 T-Code USB 串口输出
- 设备轴向限位保存与指令目标估算（不是实机回传）
- 窗口化 / 全屏静音预览镜像
- Windows 便携预览版打包

### 下载与运行

- `FunscriptStudio-Source-Personal-6.0.zip`：内含源码、测试、文档和锁文件，不含运行时、私人媒体和训练数据。完整解压，在包含 `package.json` 的目录执行下方命令。

### 架构概览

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

Funscript Studio is a local-first desktop funscript editor and generation tool for video playback, timeline editing, perception analysis, hybrid generation, script export, and optional OSR2/SR6 device preview/debugging.

Current version: **6.0.0-personal.1**. [Download source](https://github.com/Atani0/funscript-studio/releases/tag/v6.0.0-personal.1) · [Changelog](CHANGELOG.md). **Source-only preview.** No EXE, installer or portable build is provided. For Windows, see [Installation and usage](#installation-and-usage). Initial setup downloads dependencies. The desktop interface is in Simplified Chinese. Browse folders, covers and details, resume playback, save a queue, rate videos separately, collapse the timeline to stroke only, and process selected files. The local CLI reads the library without editing it. Viewing, compact six-track and editing layouts. Rate scripts, axes or clips privately; export aggregate feedback without file names or notes. The offline CLI reviews paired files or generates candidates separately. Ratings never start training. Six tracks, independent output service, protected exports, opt-in preferences, and three-way blind reviews. Director uses offline rules or locally imported suggestions, not a video foundation model.

> Device output was tested in simulation only. Indicators are command estimates, not hardware feedback. Software stop is not a hardware emergency stop. Use preview-only mode and copies first. Perception JSON, backups, caches and batch reports may contain private paths or media.

> This is an Alpha / Preview pre-release. The project is still evolving quickly. Extract and run it in a test folder first.

### Overview

Funscript Studio combines an Electron + React + TypeScript desktop UI with a local Python backend for audio, video, body-motion, interaction, and shot-level perception analysis. The long-term goal is to provide a local workflow for “video → generated script → visual editing → export → optional device preview”.

The project is local-first by default. It does not automatically upload videos, scripts, training data, or generated outputs.

### Features

- Local video import and playback
- Professional curve timeline editor
- Playhead sync, zooming, scrubbing, keyframe editing
- Funscript import and export
- Same-name script auto-import from the video folder
- Basic multi-axis support: stroke, surge, sway, twist, roll, pitch
- Fast beat-based generation
- Perception analysis
- Hybrid Generate
- Hybrid +3, Energetic +2, and beat-matched mode
- Training dataset import, parameter fitting, and similar-segment matching
- Quality metrics
- Local Python backend
- Optional OSR2 / SR6 T-Code USB serial output
- Persistent axis limits and a live display of commanded targets, not hardware telemetry
- Windowed / fullscreen muted preview mirror
- Windows portable preview packaging

### Downloads

- `FunscriptStudio-Source-Personal-6.0.zip`: Source, tests, documentation and lockfiles. No runtime or user data. Extract the archive and run the commands below from the folder containing `package.json`. On Windows, the development profile defaults to `%APPDATA%\Funscript Studio Personal 5 Dev`.

### Architecture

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
