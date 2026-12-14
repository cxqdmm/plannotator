/**
 * 低多边形场景 · 天色：按本机时间算太阳方向、日光与天光颜色、天空渐变与夜色程度。
 * 晨 / 昼 / 暮 / 夜之间线性过渡；夜里发光件（灯笼、窗、萤火）按 night 亮起。
 */
import { mix } from './geo';

export interface Sky {
  /** 天空渐变（上 / 下）。 */
  top: number;
  bottom: number;
  /** 日光（或月光）颜色与强度。 */
  sun: number;
  sunI: number;
  /** 天光（半球光）颜色与强度。 */
  hemiSky: number;
  hemiGround: number;
  hemiI: number;
  /** 夜色程度 0..1。 */
  night: number;
  /** 指向光源的方向（单位向量，y 向上）。 */
  dir: [number, number, number];
}

interface Key {
  h: number;
  top: number;
  bottom: number;
  sun: number;
  sunI: number;
  hemiSky: number;
  hemiGround: number;
  hemiI: number;
  night: number;
}

const KEYS: Key[] = [
  { h: 0, top: 0x0b1026, bottom: 0x1c2648, sun: 0x8fa8ff, sunI: 0.5, hemiSky: 0x33457c, hemiGround: 0x1c2233, hemiI: 0.62, night: 1 },
  { h: 5, top: 0x0b1026, bottom: 0x1c2648, sun: 0x8fa8ff, sunI: 0.5, hemiSky: 0x33457c, hemiGround: 0x1c2233, hemiI: 0.62, night: 1 },
  { h: 6.3, top: 0x3b4f8a, bottom: 0xf7b58a, sun: 0xffc9a0, sunI: 1.0, hemiSky: 0x8fa0d0, hemiGround: 0x6a5a50, hemiI: 0.75, night: 0.35 },
  { h: 8, top: 0x6fb7ee, bottom: 0xcfeaf7, sun: 0xfff1d6, sunI: 1.55, hemiSky: 0xbfe0ff, hemiGround: 0x8a9a6a, hemiI: 0.95, night: 0 },
  { h: 13, top: 0x5aa9ea, bottom: 0xd8f0fa, sun: 0xfffaf0, sunI: 1.75, hemiSky: 0xcfe8ff, hemiGround: 0x93a878, hemiI: 1.0, night: 0 },
  { h: 17, top: 0x6aa6e0, bottom: 0xf3e3c2, sun: 0xffe2b0, sunI: 1.5, hemiSky: 0xc9dcf5, hemiGround: 0x8f9468, hemiI: 0.9, night: 0 },
  { h: 18.6, top: 0x4a4f8f, bottom: 0xf59a6a, sun: 0xff9a6a, sunI: 1.0, hemiSky: 0xa898c8, hemiGround: 0x6a5450, hemiI: 0.72, night: 0.4 },
  { h: 20, top: 0x1a2148, bottom: 0x4a3f6b, sun: 0x9aa8ff, sunI: 0.55, hemiSky: 0x3a467a, hemiGround: 0x22263a, hemiI: 0.64, night: 0.85 },
  { h: 22, top: 0x0b1026, bottom: 0x1c2648, sun: 0x8fa8ff, sunI: 0.5, hemiSky: 0x33457c, hemiGround: 0x1c2233, hemiI: 0.62, night: 1 },
  { h: 24, top: 0x0b1026, bottom: 0x1c2648, sun: 0x8fa8ff, sunI: 0.5, hemiSky: 0x33457c, hemiGround: 0x1c2233, hemiI: 0.62, night: 1 },
];

/** 一天里某时刻（小时，可带小数）的天色。 */
export function skyAt(hour: number): Sky {
  const h = ((hour % 24) + 24) % 24;
  let i = 0;
  while (i < KEYS.length - 2 && KEYS[i + 1].h <= h) i++;
  const a = KEYS[i];
  const b = KEYS[i + 1];
  const t = Math.min(1, Math.max(0, (h - a.h) / (b.h - a.h)));
  const lerp = (x: number, y: number): number => x + (y - x) * t;

  // 太阳：6 点从左后方升起，正午在左侧高处，19 点落向左前方；夜里换成右后高处的月光。
  // 光始终从画面左侧来，影子落向右侧——等距视角下最耐看。
  const day = Math.min(1, Math.max(0, (h - 6) / 13));
  const elev = ((10 + Math.sin(day * Math.PI) * 56) * Math.PI) / 180;
  const azim = ((205 - day * 80) * Math.PI) / 180;
  const sun: [number, number, number] = [Math.cos(elev) * Math.cos(azim), Math.sin(elev), Math.cos(elev) * Math.sin(azim)];
  const moon: [number, number, number] = [0.46, 0.78, -0.42];
  const m = Math.min(1, Math.max(0, (lerp(a.night, b.night) - 0.55) / 0.4));
  const blend = (x: number, y: number): number => x + (y - x) * m;
  const dir: [number, number, number] = [blend(sun[0], moon[0]), blend(sun[1], moon[1]), blend(sun[2], moon[2])];
  const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;

  return {
    top: mix(a.top, b.top, t),
    bottom: mix(a.bottom, b.bottom, t),
    sun: mix(a.sun, b.sun, t),
    sunI: lerp(a.sunI, b.sunI),
    hemiSky: mix(a.hemiSky, b.hemiSky, t),
    hemiGround: mix(a.hemiGround, b.hemiGround, t),
    hemiI: lerp(a.hemiI, b.hemiI),
    night: lerp(a.night, b.night),
    dir: [dir[0] / len, dir[1] / len, dir[2] / len],
  };
}

export const css = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;
