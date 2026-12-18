import { axes, axisDescription, axisDisplayName } from '../core/axis_manager';
import type { AxisName } from '../core/types';

interface Props {
  active: AxisName;
  counts: Record<AxisName, number>;
  enabled: Record<AxisName, boolean>;
  onChange(axis: AxisName): void;
  onToggleEnabled(axis: AxisName): void;
}

export function AxisPanel({ active, counts, enabled, onChange, onToggleEnabled }: Props) {
  return (
    <section className="axis-panel" aria-label="轴选择">
      {axes.map(axis => (
        <div
          key={axis}
          className={`axis-button${active === axis ? ' active' : ''}${enabled[axis] ? '' : ' disabled-axis'}`}
          onClick={() => onChange(axis)}
          onKeyDown={event => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              onChange(axis);
            }
          }}
          title={axisDescription(axis)}
          role="button"
          tabIndex={0}
          aria-current={active === axis ? 'true' : undefined}
        >
          <button
            className="axis-enable-toggle"
            type="button"
            aria-pressed={enabled[axis]}
            title={enabled[axis] ? `点击屏蔽${axisDisplayName(axis)}轴（固定当前位置）` : `点击启用${axisDisplayName(axis)}轴`}
            onClick={event => {
              event.stopPropagation();
              onToggleEnabled(axis);
            }}
          >
            {axisDisplayName(axis)}
          </button>
          <small>{counts[axis]} 个节点 · {enabled[axis] ? '已启用' : '已屏蔽'}</small>
        </div>
      ))}
      <span
        className="axis-note"
        title="支持导入 MultiFunPlayer / OSR 多轴文件：主文件、.surge、.sway、.twist、.roll、.pitch。快速生成默认仍只生成主轴。"
      >
        支持多轴导入：前后 / 左右 / 旋转 / 侧倾 / 俯仰
      </span>
    </section>
  );
}
