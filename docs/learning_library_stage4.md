# 第四阶段：本地学习工作台

本阶段只升级数据与任务管理，不宣称完成第五阶段的学习质量提升。

## 数据边界

- `FUNSCRIPT_STUDIO_DATA_DIR/learning.sqlite3` 为目录唯一事实来源。SQLite WAL、短连接、事务、乐观 revision；旧 JSON 首次访问按库迁移一次，旧文件不删。
- datasets / examples / files / splits / models / tasks 保存目录、内容指纹、全库视频分组、当前模型引用与持久化作业。感知与训练大文件仍为 JSON。
- 重复身份为视频 SHA256 + 脚本 SHA256 + axis；相同内容搬家更新配对路径。files 表保留已见路径与 stat/hash。同路径内容变化需校验后重训。
- 验证用途按视频完整内容哈希跨库、跨轴同步，拟合不使用验证样本。近似视频、转码版本仍需用户手动同组。本阶段没有自动分层拆分、预测模型或验证评分。
- 模型文件写入唯一 run 目录后，一次数据库事务提交目录 revision、活动模型指针和任务成功状态。CAS 冲突、失败、取消均不得覆盖旧模型。中断前写完的孤立 JSON 可能保留，但不会自动成为模型；不自动清理可能有用的旧产物。

## 任务

- HTTP API `/api/library/{catalog,create,submit,cancel,retry,split,remove}` 沿用启动 token 鉴权；preload 只允许白名单操作。
- TaskSupervisor 启动独立 Python worker。worker 以 OS 文件锁串行占有队列，避免两个应用实例同时认领同一作业。拿到锁才能恢复 running 为 interrupted/canceled。
- 取消只终止 worker 自身的进程树；EOF 监控使主后端死亡时 worker 同时退出。关闭 Electron 现有退出逻辑也会终止所属后端树，不使用全局 python/ffmpeg 按名字结束进程。
- 扫描未知总量是活动进度；感知的视觉阶段汇报样本/帧进度；音频阶段仍为阶段级提示，不伪造完成百分比。
- 队列任务取消立即生效；未开始队列重开继续，正在运行任务中断后由用户重试。不是逐帧 checkpoint 恢复，可复用完整且版本匹配的感知文件。
- UI 最近 30 项，目录每页 25 配对；后台轮询 1.5 秒，不挂接 60Hz 视频时钟。

## 备份

逻辑一致的 SQLite 读事务快照 + 被引用的当前派生 JSON，保存为 `.fslearn.zip`。原视频、完整源脚本、任务历史、非当前模型不打包。每个派生文件 SHA256；恢复限制总量/单文件大小、校验固定条目和白名单模型路径，不使用 extractall，不执行包内代码。恢复总是新库，事务提交后可见。源路径不存在时等待重新扫描、校验，不自动搜索用户硬盘。

## 界面与交付

“本地学习工作台”四页：样本库 / 任务进度 / 训练结果 / 备份与说明。当前库保存至应用状态，并传给学习增强生成，避免训练 A 却生成时读取 default。

中文用户说明为 `docs/learning-guide.html`，可在便携目录的 resources/app/docs 下打开。

当前模型以统计基线与片段匹配为主，拟合内指标不代表泛化效果。
