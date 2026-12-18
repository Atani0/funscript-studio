import type { AxisName, AxisScripts, Funscript } from './types';
import { emptyScript } from './funscript_model';

export const axes: AxisName[] = ['stroke', 'surge', 'sway', 'twist', 'roll', 'pitch'];

export const axisSuffixes: Partial<Record<AxisName, string>> = {
  surge: 'surge',
  sway: 'sway',
  twist: 'twist',
  roll: 'roll',
  pitch: 'pitch',
};

export const createAxisScripts = (): AxisScripts => ({
  stroke: emptyScript(),
  surge: emptyScript(),
  sway: emptyScript(),
  twist: emptyScript(),
  roll: emptyScript(),
  pitch: emptyScript(),
});

export const updateAxisScript = (scripts: AxisScripts, axis: AxisName, script: Funscript): AxisScripts => ({
  ...scripts,
  [axis]: script,
});

export const axisDisplayName = (axis: AxisName) => ({
  stroke: '升降',
  surge: '前后',
  sway: '左右',
  twist: '旋转',
  roll: '侧倾',
  pitch: '俯仰',
}[axis]);

export const axisDescription = (axis: AxisName) => ({
  stroke: '主轴：标准 .funscript 文件，通常对应设备主升降/往复轴。',
  surge: '前后轴：识别 *.surge.funscript，多轴设备中的前后位移。',
  sway: '左右轴：识别 *.sway.funscript，多轴设备中的左右位移。',
  twist: '旋转轴：识别 *.twist.funscript，多轴设备中的绕主轴旋转。',
  roll: '侧倾轴：识别 *.roll.funscript，多轴设备中的左右侧倾。',
  pitch: '俯仰轴：识别 *.pitch.funscript，多轴设备中的前后俯仰。',
}[axis]);

export const inferAxisFromFunscriptName = (fileName: string): AxisName => {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.surge.funscript')) return 'surge';
  if (lower.endsWith('.sway.funscript')) return 'sway';
  if (lower.endsWith('.twist.funscript')) return 'twist';
  if (lower.endsWith('.roll.funscript')) return 'roll';
  if (lower.endsWith('.pitch.funscript')) return 'pitch';
  return 'stroke';
};
