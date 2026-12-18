# 设备输出与插值参考

以下说明用于理解曲线与串口命令的关系，不是硬件标定记录，也不是设备参数建议。

- MFP 兼容插值使用分段三次 Hermite 插值（PCHIP），在端点使用平坦外推。数值测试使用参考值；插值一致不表示机械行程、负载或输出效果一致。
- TCode 通道对应升降 L0、前后 L1、左右 L2、旋转 R0、侧倾 R1、俯仰 R2。变化轴按帧组合，单次写入；积压时保留最新目标而非重放旧帧。
- 恢复播放、跳转和变更输出配置后，过渡过程会暂时改变振幅。限位和轴开关由 Studio 自己管理，不读取其他播放器的个人配置。
- 位置指示是命令目标估计，不是传感器反馈。公开预览仅做模拟测试，软件停止不等于硬件急停。默认先使用仅预览模式。
- 诊断记录可能包括行程、命令、时间和轴设置。请勿把个人诊断文件放入源码树或公开附件。

## 参考来源

- MFP 1.31.3 串口策略：https://github.com/Yoooi0/MultiFunPlayer/blob/1.31.3/Source/MultiFunPlayer/OutputTarget/ViewModels/SerialOutputTarget.cs
- 插值定义：https://github.com/Yoooi0/MultiFunPlayer/blob/1.31.3/Source/MultiFunPlayer/Common/Utils/MathUtils.cs
- 端点处理：https://github.com/Yoooi0/MultiFunPlayer/blob/1.31.3/Source/MultiFunPlayer/Common/KeyframeCollection.cs
- TCode 格式：https://github.com/Yoooi0/MultiFunPlayer/blob/1.31.3/Source/MultiFunPlayer/Common/DeviceAxis.cs

这里采用标准数学算法的 TypeScript 独立实现，并用上述版本的运行结果校验兼容行为，没有打包或分发 MultiFunPlayer 二进制。
