import { useState } from 'react';

export interface HybridGenerateOptions {
  mode: string;
  style: string;
  datasetName?: string;
  intensifyRounds?: number;
  smoothRounds?: number;
}

interface Props {
  datasetName: string;
  disabled: boolean;
  /** 学习数据库是否已训练（决定学习增强生成按钮是否可用） */
  trained: boolean;
  onGenerate(options: HybridGenerateOptions): Promise<void>;
  summary?: Record<string, unknown> | null;
}

const styleOptions = [
  { value: 'balanced', label: '均衡' },
  { value: 'beat_matched', label: '节拍优先' },
  { value: 'energetic', label: '高能' },
  { value: 'smooth', label: '平滑' },
];

export function HybridGeneratePanel({ disabled, trained, datasetName, onGenerate, summary }: Props) {
  const [customStyle, setCustomStyle] = useState('balanced');
  const [intensifyRounds, setIntensifyRounds] = useState(0);
  const [smoothRounds, setSmoothRounds] = useState(0);

  const run = (mode: string, style = 'balanced', extra: Partial<HybridGenerateOptions> = {}) => {
    void onGenerate({ mode, style, ...extra });
  };

  return (
    <section className="learning-card">
      <div className="perception-heading">
        <strong>混合生成器</strong>
        <span>音频定时 · 感知控幅 · 学习模板</span>
      </div>
      <div className="hybrid-buttons">
        <button disabled={disabled} onClick={() => run('hybrid', 'balanced')}>混合生成</button>
        <button disabled={disabled} onClick={()=>run('hybrid_plus3')}>混合模式 +3</button>
        <button disabled={disabled} onClick={() => run('hybrid', 'beat_matched')}>节拍优先</button>
        <button disabled={disabled} onClick={() => run('hybrid', 'energetic')}>高能模式 +2</button>
        <button disabled={disabled} onClick={()=>run('legacy_hybrid')}>旧混合对照</button>
        <button
          disabled={disabled || !trained}
          title={trained ? '使用已训练的学习数据库生成' : '请在风格页的旧样本工作台训练'}
          onClick={() => run('learned_hybrid', 'balanced', { datasetName })}
        >
          学习增强生成{trained ? '' : '（未训练）'}
        </button>
      </div>
      <div className="hybrid-custom">
        <small>自定义模式</small>
        <label>
          风格
          <select value={customStyle} onChange={event => setCustomStyle(event.target.value)}>
            {styleOptions.map(option => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
        <label>
          加剧次数
          <input
            type="number"
            min={0}
            max={5}
            value={intensifyRounds}
            onChange={event => setIntensifyRounds(Math.max(0, Math.min(5, Number(event.target.value) || 0)))}
          />
        </label>
        <label>
          平滑次数
          <input
            type="number"
            min={0}
            max={5}
            value={smoothRounds}
            onChange={event => setSmoothRounds(Math.max(0, Math.min(5, Number(event.target.value) || 0)))}
          />
        </label>
        <button
          disabled={disabled}
          onClick={() => run('hybrid', customStyle, { intensifyRounds, smoothRounds })}
        >
          自定义生成
        </button>
      </div>
      <small>自动分析当前视频，不覆盖原稿。副轴需方向证据或对应学习模板。</small>
      {summary ? <pre>{JSON.stringify(summary, null, 2)}</pre> : null}
    </section>
  );
}
