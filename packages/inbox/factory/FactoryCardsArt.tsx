/**
 * 猫头鹰重工 · 放大版插画（2026-12-29 指挥舱改版，自原型 Illustrations 转正）：
 * 工人机器人与按阶段长大的树，按 88–136px 的大尺寸绘制。
 *
 * 机器人：胶囊机身 + 深色面罩暖金眼 + 头顶竹蜻蜓（哆啦A梦同款小电风扇） + 带关节的手臂/脚；
 * 干活时弹跳、摆臂、头顶竹蜻蜓呼呼转 + 冒星点；闲置眨眼；打盹闭眼飘 z。
 * 树：1–2 嫩芽 / 3–4 小树 / 5 开花 / 6 完工插旗结果。
 * 颜色全走 CSS 变量（--fc-bot-* / --fc-tree-*），昼夜主题在 FactoryCards.css 里换肤。
 * 纯 SVG + CSS 动画，不依赖 Tailwind。
 */
import type { CSSProperties } from 'react';

export type RobotMood = 'working' | 'idle' | 'dozing';

export function Robot({ mood, size = 120, className, style }: { mood: RobotMood; size?: number; className?: string; style?: CSSProperties }) {
  const label = mood === 'working' ? '在干活的机器人' : mood === 'dozing' ? '打盹的机器人' : '闲置的机器人';
  return (
    <svg
      className={`fc-robot is-${mood}${className ? ` ${className}` : ''}`}
      viewBox="0 0 120 150"
      width={size}
      height={(size * 150) / 120}
      role="img"
      aria-label={label}
      style={style}
    >
      <ellipse className="fc-r-shadow" cx="60" cy="141" rx="34" ry="6" />
      {/* 头顶竹蜻蜓（ko 2026-12-31「把干活机器人头顶的小草换成哆啦A梦的小电风扇」）：
          小杆 + 金色旋翼；干活时旋翼呼呼转（scaleX 摆动 + 半透明转影），闲置/打盹静止。 */}
      <g className="fc-r-copter">
        <path className="fc-r-copter-stem" d="M60 46V32" />
        <circle className="fc-r-copter-hub" cx="60" cy="32" r="4.4" />
        <ellipse className="fc-r-copter-disc" cx="60" cy="26.5" rx="36" ry="4.6" />
        <g className="fc-r-copter-rotor">
          <path className="fc-r-copter-blade" d="M60 26.5c-11-4.2-25-5.6-35-2.8 10 4.8 24 5.6 35 2.8Z" />
          <path className="fc-r-copter-blade" d="M60 26.5c11-4.2 25-5.6 35-2.8-10 4.8-24 5.6-35 2.8Z" />
        </g>
      </g>
      {/* 脚 */}
      <rect className="fc-r-foot" x="38" y="123" width="18" height="15" rx="6.5" />
      <rect className="fc-r-foot" x="64" y="123" width="18" height="15" rx="6.5" />
      {/* 机身 */}
      <rect className="fc-r-body" x="30" y="42" width="60" height="88" rx="30" />
      <path className="fc-r-sheen" d="M40 58c2-7 7-11 13-12" />
      {/* 肚兜 */}
      <rect className="fc-r-belly" x="43" y="93" width="34" height="22" rx="9" />
      <circle className="fc-r-led" cx="60" cy="104" r="3.4" />
      {/* 面罩与眼睛 */}
      <rect className="fc-r-visor" x="37" y="55" width="46" height="27" rx="13.5" />
      <path className="fc-r-glint" d="M43 62c2-3 5-4 8-4" />
      <g className="fc-r-eyes">
        <rect className="fc-r-eye" x="47.5" y="61.5" width="9" height="14" rx="4.5" />
        <rect className="fc-r-eye" x="63.5" y="61.5" width="9" height="14" rx="4.5" />
      </g>
      <path className="fc-r-mouth" d="M54 87h12" />
      {/* 手臂（肩关节处旋转） */}
      <g className="fc-r-arm fc-r-arm-l">
        <rect className="fc-r-limb" x="16.5" y="72" width="14.5" height="31" rx="7.2" />
        <circle className="fc-r-hand" cx="23.7" cy="105" r="7" />
      </g>
      <g className="fc-r-arm fc-r-arm-r">
        <rect className="fc-r-limb" x="89" y="72" width="14.5" height="31" rx="7.2" />
        <circle className="fc-r-hand" cx="96.3" cy="105" r="7" />
        {/* 浇水壶：只在干活时出现 */}
        <g className="fc-r-tool">
          <path className="fc-r-can-spout" d="M88 121 77 113" />
          <rect className="fc-r-can" x="87" y="110" width="24" height="18" rx="5" />
          <path className="fc-r-can-handle" d="M111 113c7 0 7 11 0 11" />
          <path className="fc-r-drop" d="M75 117c-2 3-2 5 0 6.5 2-1.5 2-3.5 0-6.5Z" />
        </g>
      </g>
      {/* 打盹的 z */}
      <g className="fc-r-zzz" aria-hidden="true">
        <text x="90" y="44" fontSize="15" fontWeight="700">z</text>
        <text x="101" y="29" fontSize="11" fontWeight="700">z</text>
      </g>
      {/* 干活的星点 */}
      <g className="fc-r-sparks" aria-hidden="true">
        <path className="fc-r-spark fc-r-spark-1" d="M104 34l2.2 5.3 5.3 2.2-5.3 2.2-2.2 5.3-2.2-5.3-5.3-2.2 5.3-2.2Z" />
        <path className="fc-r-spark fc-r-spark-2" d="M17 48l1.5 3.6 3.6 1.5-3.6 1.5-1.5 3.6-1.5-3.6-3.6-1.5 3.6-1.5Z" />
      </g>
    </svg>
  );
}

/** 花圃的树：按阶段步数长大（1–2 嫩芽 / 3–4 小树 / 5 开花 / 6 完工插旗结果）。 */
export function Tree({ step, done, size = 120, className, style }: { step: number; done: boolean; size?: number; className?: string; style?: CSSProperties }) {
  const sprout = step <= 2 && !done;
  const grown = done || step >= 5;
  return (
    <svg className={`fc-tree${grown ? ' is-grown' : ''}${className ? ` ${className}` : ''}`} viewBox="0 0 120 150" width={size} height={(size * 150) / 120} role="img" aria-label={done ? '完工的树' : `阶段 ${step}/6 的树`} style={style}>
      <ellipse className="fc-tw-mound" cx="60" cy="139" rx="46" ry="8" />
      <ellipse className="fc-tw-mound-in" cx="60" cy="137" rx="37" ry="5.6" />
      {sprout ? (
        <g className="fc-tw-sprout">
          <path className="fc-tw-stem" d="M60 135V106" />
          <path className="fc-tw-leaf" d="M60 116c-13-1.5-20-8-20-15 10.5 0 18 5 20 13Z" />
          <path className="fc-tw-leaf fc-tw-leaf-2" d="M60 110c11-1.5 18-8 18-15-10 0-16 5-18 13Z" />
        </g>
      ) : (
        <g className="fc-tw-body">
          <rect className="fc-tw-trunk" x="53" y="92" width="14" height="46" rx="6.5" />
          <circle className="fc-tw-canopy" cx="60" cy="70" r={grown ? 33 : 28} />
          <circle className="fc-tw-canopy fc-tw-canopy-2" cx="38" cy="80" r="18" />
          <circle className="fc-tw-canopy fc-tw-canopy-2" cx="82" cy="80" r="18" />
          <circle className="fc-tw-shine" cx="50" cy="56" r="11" />
          {step >= 4 && (
            <g className="fc-tw-buds">
              <circle className="fc-tw-fruit" cx="44" cy="84" r="5" />
              <circle className="fc-tw-fruit" cx="76" cy="60" r="5" />
            </g>
          )}
          {grown && (
            <g className="fc-tw-fruits">
              <circle className="fc-tw-fruit" cx="72" cy="86" r="5.6" />
              <circle className="fc-tw-fruit" cx="56" cy="78" r="4.6" />
              <circle className="fc-tw-fruit" cx="60" cy="50" r="4.4" />
            </g>
          )}
          {done && (
            <g className="fc-tw-flag">
              <path className="fc-tw-pole" d="M99 62v50" />
              <path className="fc-tw-pennant" d="M99 64l22 7-22 7Z" />
            </g>
          )}
        </g>
      )}
    </svg>
  );
}
