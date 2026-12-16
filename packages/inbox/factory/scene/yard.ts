/**
 * 猫头鹰重工 2D · 青青草原基础设施区 SVG 版：
 * 看台（叶环圆窗 + 暖木台 + 花灯 + 猫头鹰）· 电报（木杆三铃 + 花箱）· 看门狗（金毛眼镜犬）·
 * 仓库（奶油墙 + 珊瑚圆瓦顶 + 南瓜）。静态部分只生成一次，状态切换用 class 走 CSS 动画。
 */
import {
  BUTTER,
  BUTTER_DARK,
  CREAM,
  INK,
  LEAF,
  LEAF_DARK,
  LEAF_LIGHT,
  SKY_BLUE,
  TOMATO,
  WATER_LIGHT,
  WOOD,
  WOOD_DARK,
  WOOD_LIGHT,
  createBubble,
  hex,
  plateSvg,
  svgText,
  unionCircles,
} from './gfx';
import { SPEAKER, STORE, TOWER } from './layout';
import type { SfxName } from './audio';

export interface YardHooks {
  say: (name: SfxName) => void;
  swallowed: () => boolean;
  open: (key: string) => void;
  tip: (name: string | null, x?: number, y?: number) => void;
}

export interface YardController {
  setStoreCount: (count: number) => void;
  setWatchdog: (hits: number) => void;
  pulseSpeaker: () => void;
  setOwlState: (state: { busy: boolean; sleeping: boolean }) => void;
  sayOwl: (text: string) => void;
  destroy: () => void;
}

function clump(x: number, y: number, s = 1): string {
  const blobs = unionCircles(
    [
      [x - 9 * s, y - 6 * s, 9 * s],
      [x + 9 * s, y - 6 * s, 9 * s],
      [x, y - 13 * s, 10 * s],
    ],
    LEAF,
    { width: 2 },
  );
  return `<g><ellipse cx="${x + 2}" cy="${y + 3}" rx="${18 * s}" ry="${5 * s}" fill="#35532f" fill-opacity="0.12"/>${blobs}<circle cx="${x}" cy="${y - 15 * s}" r="${3.4 * s}" fill="${hex(CREAM)}"/><circle cx="${x}" cy="${y - 15 * s}" r="${1.4 * s}" fill="${hex(BUTTER)}"/></g>`;
}

function lamp(x: number, y: number, s = 1): string {
  return `<g><line x1="${x}" y1="${y - 13 * s}" x2="${x}" y2="${y - 8 * s}" stroke="${hex(WOOD_DARK)}" stroke-width="1.8"/><ellipse cx="${x - 4 * s}" cy="${y - 10 * s}" rx="${4 * s}" ry="${2.2 * s}" fill="${hex(LEAF_LIGHT)}"/><ellipse cx="${x + 4 * s}" cy="${y - 10 * s}" rx="${4 * s}" ry="${2.2 * s}" fill="${hex(LEAF)}"/><circle cx="${x}" cy="${y}" r="${8 * s}" fill="${hex(CREAM)}" stroke="${hex(INK)}" stroke-width="2"/><circle cx="${x}" cy="${y}" r="${3.8 * s}" fill="${hex(BUTTER)}"/></g>`;
}

function pumpkin(x: number, y: number, s = 1): string {
  return `<g><ellipse cx="${x}" cy="${y - 6 * s}" rx="${9 * s}" ry="${7 * s}" fill="${hex(TOMATO)}" stroke="${hex(INK)}" stroke-width="2"/><line x1="${x}" y1="${y - 13 * s}" x2="${x + 3 * s}" y2="${y - 17 * s}" stroke="${hex(LEAF_DARK)}" stroke-width="2.2" stroke-linecap="round"/></g>`;
}

function stageMarkup(cx: number, by: number): string {
  let s = '';
  s += `<ellipse cx="${cx + 4}" cy="${by + 2}" rx="96" ry="11" fill="#35532f" fill-opacity="0.16"/>`;
  s += unionCircles([[cx - 42, 108, 26], [cx, 88, 30], [cx + 42, 108, 26]], LEAF, { width: 2.2 });
  s += `<circle cx="${cx}" cy="132" r="54" fill="${hex(CREAM)}" stroke="${hex(INK)}" stroke-width="2.5"/>`;
  s += `<circle cx="${cx}" cy="132" r="44" fill="${hex(WATER_LIGHT)}"/>`;
  s += `<rect x="${cx - 76}" y="134" width="8" height="56" rx="4" fill="${hex(WOOD)}" stroke="${hex(INK)}" stroke-width="2.2"/>`;
  s += `<rect x="${cx + 68}" y="134" width="8" height="56" rx="4" fill="${hex(WOOD)}" stroke="${hex(INK)}" stroke-width="2.2"/>`;
  s += `<rect x="${cx - 86}" y="124" width="172" height="9" rx="4.5" fill="${hex(WOOD)}" stroke="${hex(INK)}" stroke-width="2.3"/>`;
  for (const [fx, col] of [[cx - 28, SKY_BLUE], [cx, BUTTER], [cx + 28, TOMATO]] as const) {
    s += `<polygon points="${fx - 7},133 ${fx + 7},133 ${fx},145" fill="${hex(col)}" stroke="${hex(INK)}" stroke-width="1.5" stroke-linejoin="round"/>`;
  }
  s += lamp(cx - 82, 152, 0.9) + lamp(cx + 82, 152, 0.9);
  s += `<rect x="${cx - 82}" y="152" width="164" height="22" rx="8" fill="${hex(WOOD_LIGHT)}" stroke="${hex(INK)}" stroke-width="2.5"/>`;
  s += `<rect x="${cx - 82}" y="172" width="164" height="22" rx="6" fill="${hex(WOOD)}" stroke="${hex(INK)}" stroke-width="2.5"/>`;
  for (const lx of [cx - 62, cx + 62]) s += `<rect x="${lx - 4.5}" y="194" width="9" height="62" rx="4" fill="${hex(WOOD)}" stroke="${hex(INK)}" stroke-width="2.2"/>`;
  for (const lx of [cx - 28, cx + 28]) s += `<rect x="${lx - 4}" y="194" width="8" height="62" rx="4" fill="${hex(WOOD_DARK)}" stroke="${hex(INK)}" stroke-width="2"/>`;
  s += `<rect x="${cx - 68}" y="224" width="136" height="7" rx="3.5" fill="${hex(WOOD_DARK)}" stroke="${hex(INK)}" stroke-width="2.1"/>`;
  s += `<rect x="${cx + 24}" y="212" width="46" height="26" rx="7" fill="${hex(CREAM)}" stroke="${hex(INK)}" stroke-width="2.3"/>`;
  s += `<rect x="${cx + 24}" y="238" width="46" height="24" rx="7" fill="${hex(WOOD_LIGHT)}" stroke="${hex(INK)}" stroke-width="2.3"/>`;
  s += clump(cx - 82, by - 4, 0.8) + clump(cx + 82, by - 4, 0.8);
  s += `<g class="svg-owl-slot"></g>`;
  s += plateSvg('看台', cx, 206, { size: 11 });
  return s;
}

function owlMarkup(): string {
  const EYE_L = -10;
  const EYE_R = 10;
  const EYE_Y = -30;
  const FUR = 0xd7a56a;
  const FUR_DARK = 0xb5804e;
  let s = '';
  // 耳羽
  s += `<polygon points="-23,-36 -18,-56 -7,-43" fill="${hex(FUR_DARK)}" stroke="${hex(INK)}" stroke-width="2.5" stroke-linejoin="round"/>`;
  s += `<polygon points="23,-36 18,-56 7,-43" fill="${hex(FUR_DARK)}" stroke="${hex(INK)}" stroke-width="2.5" stroke-linejoin="round"/>`;
  // 身体 + 肚皮
  s += `<ellipse cx="0" cy="-23" rx="29" ry="26" fill="${hex(FUR)}" stroke="${hex(INK)}" stroke-width="2.8"/>`;
  s += `<ellipse cx="0" cy="-13" rx="18" ry="15" fill="${hex(CREAM)}" stroke="${hex(INK)}" stroke-width="2.2"/>`;
  // 脸盘
  s += `<circle cx="${EYE_L}" cy="${EYE_Y}" r="12.5" fill="${hex(CREAM)}" stroke="${hex(INK)}" stroke-width="2.6"/>`;
  s += `<circle cx="${EYE_R}" cy="${EYE_Y}" r="12.5" fill="${hex(CREAM)}" stroke="${hex(INK)}" stroke-width="2.6"/>`;
  // 喙
  s += `<polygon points="-5,-22 5,-22 0,-12" fill="${hex(BUTTER_DARK)}" stroke="${hex(INK)}" stroke-width="2" stroke-linejoin="round"/>`;
  // 爪
  for (const cx of [-9, 9]) s += `<ellipse cx="${cx}" cy="-1" rx="5.5" ry="3.2" fill="${hex(BUTTER_DARK)}" stroke="${hex(INK)}" stroke-width="1.9"/>`;
  // 叶帽
  s += `<path d="M-19,-44 Q-19,-59 0,-59 Q19,-59 19,-44 Z" fill="${hex(LEAF)}" stroke="${hex(INK)}" stroke-width="2.4" stroke-linejoin="round"/>`;
  s += `<path d="M-20,-45 Q0,-39 20,-45" fill="none" stroke="${hex(LEAF_DARK)}" stroke-width="3.8" stroke-linecap="round"/>`;
  // 翅膀
  s += `<g class="svg-owl-wing"><ellipse cx="25" cy="-22" rx="7" ry="12" fill="${hex(FUR_DARK)}" stroke="${hex(INK)}" stroke-width="2.2"/></g>`;
  // 瞳孔（gaze 动画）
  s += `<g class="svg-owl-pupils"><g class="svg-owl-gaze"><circle cx="${EYE_L}" cy="${EYE_Y}" r="5.2" fill="${hex(INK)}"/><circle cx="${EYE_R}" cy="${EYE_Y}" r="5.2" fill="${hex(INK)}"/><circle cx="${EYE_L + 1.7}" cy="${EYE_Y - 1.8}" r="1.9" fill="${hex(CREAM)}"/><circle cx="${EYE_R + 1.7}" cy="${EYE_Y - 1.8}" r="1.9" fill="${hex(CREAM)}"/></g></g>`;
  // 眼皮（眨眼 / 打盹盖住）
  s += `<g class="svg-owl-lids"><circle cx="${EYE_L}" cy="${EYE_Y}" r="11.6" fill="${hex(CREAM)}" stroke="${hex(INK)}" stroke-width="2.2"/><circle cx="${EYE_R}" cy="${EYE_Y}" r="11.6" fill="${hex(CREAM)}" stroke="${hex(INK)}" stroke-width="2.2"/><path d="M${EYE_L - 6},${EYE_Y + 1} Q${EYE_L},${EYE_Y + 4} ${EYE_L + 6},${EYE_Y + 1}" fill="none" stroke="${hex(INK)}" stroke-width="2" stroke-linecap="round"/><path d="M${EYE_R - 6},${EYE_Y + 1} Q${EYE_R},${EYE_Y + 4} ${EYE_R + 6},${EYE_Y + 1}" fill="none" stroke="${hex(INK)}" stroke-width="2" stroke-linecap="round"/></g>`;
  // 打盹 z
  s += `<text class="svg-owl-zzz" x="16" y="-58" font-size="14" font-weight="800" fill="#4a8fba" stroke="${hex(CREAM)}" stroke-width="3" paint-order="stroke fill">z</text>`;
  return `<g class="svg-owl"><g transform="translate(${TOWER.cx} 158) scale(0.92)"><g class="svg-owl-bird">${s}</g></g></g>`;
}

function speakerMarkup(cx: number, by: number): string {
  let s = '';
  s += `<ellipse cx="${cx + 3}" cy="${by + 2}" rx="26" ry="6" fill="#35532f" fill-opacity="0.16"/>`;
  s += `<rect x="${cx - 22}" y="${by - 15}" width="44" height="15" rx="5" fill="${hex(WOOD)}" stroke="${hex(INK)}" stroke-width="2.3"/>`;
  s += unionCircles([[cx - 9, by - 18, 7], [cx + 9, by - 18, 7]], LEAF, { width: 1.8 });
  s += `<circle cx="${cx}" cy="${by - 22}" r="2.8" fill="${hex(CREAM)}"/><circle cx="${cx}" cy="${by - 22}" r="1.1" fill="${hex(BUTTER)}"/>`;
  s += `<rect x="${cx - 4.5}" y="152" width="9" height="100" rx="4" fill="${hex(WOOD)}" stroke="${hex(INK)}" stroke-width="2.3"/>`;
  s += `<ellipse cx="${cx - 7}" cy="147" rx="8" ry="4" fill="${hex(LEAF_LIGHT)}" stroke="${hex(INK)}" stroke-width="1.5"/>`;
  s += `<ellipse cx="${cx + 7}" cy="147" rx="8" ry="4" fill="${hex(LEAF)}" stroke="${hex(INK)}" stroke-width="1.5"/>`;
  s += `<rect x="${cx - 48}" y="156" width="96" height="9" rx="4.5" fill="${hex(WOOD_DARK)}" stroke="${hex(INK)}" stroke-width="2.3"/>`;
  for (const bx of [cx - 30, cx, cx + 30]) {
    s += `<line x1="${bx}" y1="165" x2="${bx}" y2="174" stroke="${hex(WOOD_DARK)}" stroke-width="1.8"/>`;
    s += `<path d="M${bx - 9},191 C${bx - 9},180 ${bx - 5},174 ${bx},174 C${bx + 5},174 ${bx + 9},180 ${bx + 9},191 Z" fill="${hex(BUTTER)}" stroke="${hex(INK)}" stroke-width="2.2" stroke-linejoin="round"/>`;
    s += `<circle cx="${bx}" cy="194" r="2.8" fill="${hex(WOOD_DARK)}"/>`;
  }
  s += `<circle class="svg-ring" cx="${cx - 48}" cy="182" r="18" fill="none" stroke="${hex(SKY_BLUE)}" stroke-width="2.6"/>`;
  s += `<circle class="svg-ring r2" cx="${cx + 48}" cy="182" r="18" fill="none" stroke="${hex(SKY_BLUE)}" stroke-width="2.6"/>`;
  s += plateSvg('电报', cx, 228, { size: 11 });
  return s;
}

function storeMarkup(cx: number, by: number): string {
  let s = '';
  s += `<ellipse cx="${cx + 4}" cy="${by + 3}" rx="96" ry="10" fill="#35532f" fill-opacity="0.16"/>`;
  for (const lx of [cx - 60, cx + 60]) s += `<rect x="${lx - 4.5}" y="196" width="9" height="62" rx="4" fill="${hex(WOOD)}" stroke="${hex(INK)}" stroke-width="2.2"/>`;
  for (const lx of [cx - 26, cx + 26]) s += `<rect x="${lx - 4}" y="196" width="8" height="62" rx="4" fill="${hex(WOOD_DARK)}" stroke="${hex(INK)}" stroke-width="2"/>`;
  s += `<rect x="${cx - 66}" y="224" width="132" height="7" rx="3.5" fill="${hex(WOOD_DARK)}" stroke="${hex(INK)}" stroke-width="2.1"/>`;
  s += `<rect x="${cx - 72}" y="150" width="144" height="48" rx="8" fill="${hex(CREAM)}" stroke="${hex(INK)}" stroke-width="2.6"/>`;
  for (const wx of [cx - 56, cx + 38]) s += `<rect x="${wx}" y="160" width="24" height="24" rx="5" fill="${hex(WATER_LIGHT)}" stroke="${hex(INK)}" stroke-width="2.1"/>`;
  s += `<rect x="${cx - 18}" y="160" width="36" height="38" rx="14" fill="${hex(WOOD)}" stroke="${hex(INK)}" stroke-width="2.3"/>`;
  s += `<circle cx="${cx}" cy="174" r="5" fill="${hex(WATER_LIGHT)}" stroke="${hex(INK)}" stroke-width="1.6"/>`;
  s += `<circle cx="${cx + 10}" cy="184" r="2" fill="${hex(BUTTER)}"/>`;
  s += `<path d="M${cx - 96},152 Q${cx - 88},136 ${cx - 74},130 Q${cx - 48},102 ${cx - 24},100 L${cx + 24},100 Q${cx + 48},102 ${cx + 74},130 Q${cx + 88},136 ${cx + 96},152 L${cx - 96},152 Z" fill="${hex(TOMATO)}" stroke="${hex(INK)}" stroke-width="2.6" stroke-linejoin="round"/>`;
  s += `<rect x="${cx - 78}" y="145" width="156" height="7" rx="3.5" fill="${hex(CREAM)}" stroke="${hex(INK)}" stroke-width="2"/>`;
  s += `<circle cx="${cx}" cy="114" r="7" fill="${hex(CREAM)}" stroke="${hex(INK)}" stroke-width="2"/>`;
  s += `<rect x="${cx - 66}" y="214" width="44" height="24" rx="7" fill="${hex(CREAM)}" stroke="${hex(INK)}" stroke-width="2.3"/>`;
  s += `<rect x="${cx - 66}" y="238" width="44" height="24" rx="7" fill="${hex(WOOD_LIGHT)}" stroke="${hex(INK)}" stroke-width="2.3"/>`;
  s += pumpkin(cx + 88, by - 6, 0.9) + pumpkin(cx + 108, by - 4, 0.65) + clump(cx - 82, by - 4, 0.78);
  s += `<rect x="${cx - 62}" y="124" width="124" height="26" rx="13" fill="${hex(CREAM)}" stroke="${hex(INK)}" stroke-width="2.3"/>`;
  s += svgText('仓库 · 归档', cx, 137, { size: 12, fill: WOOD_DARK, weight: 800, cls: 'svg-store-text' });
  return s;
}

function dogMarkup(homeX: number, homeY: number): string {
  const FUR = 0xeab65f;
  const FUR_DARK = 0xc08b48;
  const FUR_SHADOW = 0xa9753a;
  let s = '';
  s += `<ellipse cx="0" cy="4" rx="24" ry="6" fill="#35532f" fill-opacity="0.18"/>`;
  s += `<path d="M-12,-22 Q-26,-24 -22,-37 Q-13,-34 -9,-26 Z" fill="${hex(FUR_DARK)}" stroke="${hex(INK)}" stroke-width="2.2" stroke-linejoin="round"/>`;
  s += `<rect class="svg-dog-leg-b" x="-11.5" y="-13" width="7" height="16" rx="3.5" fill="${hex(FUR_DARK)}" stroke="${hex(INK)}" stroke-width="2.1"/>`;
  s += `<rect class="svg-dog-leg-f" x="5.5" y="-13" width="7" height="16" rx="3.5" fill="${hex(FUR)}" stroke="${hex(INK)}" stroke-width="2.1"/>`;
  s += `<ellipse cx="0" cy="-21" rx="19" ry="11" fill="${hex(FUR)}" stroke="${hex(INK)}" stroke-width="2.4"/>`;
  s += `<ellipse cx="4" cy="-17" rx="10" ry="5.5" fill="${hex(CREAM)}"/>`;
  s += `<rect x="5" y="-30" width="9" height="6" rx="2.5" fill="${hex(TOMATO)}"/>`;
  s += `<circle cx="12" cy="-24" r="3.2" fill="${hex(BUTTER)}" stroke="${hex(INK)}" stroke-width="1.6"/>`;
  // 头组
  let h = '';
  h += `<ellipse cx="-8" cy="-48" rx="5" ry="9" fill="${hex(FUR_SHADOW)}" stroke="${hex(INK)}" stroke-width="2.2"/>`;
  h += `<ellipse cx="16" cy="-50" rx="5" ry="9" fill="${hex(FUR_SHADOW)}" stroke="${hex(INK)}" stroke-width="2.2"/>`;
  h += `<ellipse cx="3" cy="-40" rx="17" ry="14" fill="${hex(FUR)}" stroke="${hex(INK)}" stroke-width="2.4"/>`;
  h += `<ellipse cx="14" cy="-33" rx="10" ry="7" fill="${hex(CREAM)}"/>`;
  h += `<circle cx="22" cy="-37" r="3" fill="${hex(INK)}"/>`;
  h += `<path d="M20,-32 Q15,-27 11,-31" fill="none" stroke="${hex(INK)}" stroke-width="2" stroke-linecap="round"/>`;
  h += `<ellipse cx="15" cy="-29" rx="2.4" ry="1.8" fill="#ffa6a0"/>`;
  for (const ex of [-2.5, 7.5]) h += `<circle cx="${ex}" cy="-40" r="4.5" fill="${hex(WATER_LIGHT)}" fill-opacity="0.5" stroke="${hex(BUTTER_DARK)}" stroke-width="1.9"/>`;
  h += `<line x1="2" y1="-40" x2="3" y2="-40" stroke="${hex(INK)}" stroke-width="1.5"/>`;
  // 眼睛（gaze + blink）
  h += `<g class="svg-dog-pupils"><g class="svg-dog-gaze"><circle cx="-2.5" cy="-40" r="1.8" fill="${hex(INK)}"/><circle cx="7.5" cy="-40" r="1.8" fill="${hex(INK)}"/></g></g>`;
  h += `<g class="svg-dog-lids"><line x1="-4.5" y1="-40" x2="-0.5" y2="-40" stroke="${hex(INK)}" stroke-width="1.6" stroke-linecap="round"/><line x1="5.5" y1="-40" x2="9.5" y2="-40" stroke="${hex(INK)}" stroke-width="1.6" stroke-linecap="round"/></g>`;
  s += `<g class="svg-dog-head">${h}</g>`;
  return `<g class="svg-dog svg-hot" transform="translate(${homeX} ${homeY}) scale(1.18)"><g class="svg-dog-figure">${s}</g></g>`;
}

export function createYard(layer: SVGGElement, overlay: HTMLElement, hooks: YardHooks): YardController {
  const stageX = TOWER.cx;
  const speakerX = SPEAKER.cx;
  const storeX = STORE.cx;
  const dogX = (SPEAKER.cx + STORE.cx) / 2;
  const dogY = STORE.by - 1;
  const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  group.setAttribute('class', 'svg-yard');
  const stageHit = `<rect x="${stageX - 96}" y="66" width="192" height="200" fill="transparent" pointer-events="all"/>`;
  const speakerHit = `<rect x="${speakerX - 56}" y="116" width="112" height="148" fill="transparent" pointer-events="all"/>`;
  const storeHit = `<rect x="${storeX - 96}" y="88" width="192" height="180" fill="transparent" pointer-events="all"/>`;
  const dogHit = `<rect x="-32" y="-62" width="78" height="72" fill="transparent" pointer-events="all"/>`;
  const markup = [
    `<g class="svg-stage svg-hot" data-tip="工头猫头鹰 · 厂长热线">${stageHit}${stageMarkup(stageX, TOWER.by)}</g>`,
    `<g class="svg-speaker svg-hot" data-tip="电报 · 事件轨迹">${speakerHit}${speakerMarkup(speakerX, SPEAKER.by)}</g>`,
    `<g class="svg-store svg-hot" data-tip="仓库 · 已归档的工单">${storeHit}${storeMarkup(storeX, STORE.by)}</g>`,
    `<g class="svg-dog-hit svg-hot" data-tip="看门狗 · 投递超时">${dogHit}${dogMarkup(dogX, dogY)}</g>`,
  ].join('');
  group.innerHTML = markup;
  layer.appendChild(group);

  // 猫头鹰放进看台舞台里的占位层（在背景前、铭牌后）
  const stage = group.querySelector('.svg-stage') as SVGGElement;
  const owlSlot = group.querySelector('.svg-owl-slot') as SVGGElement;
  owlSlot.innerHTML = owlMarkup();
  const owl = owlSlot.querySelector('.svg-owl') as SVGGElement;
  // 舞台里 owlMarkup 自带了 translate/scale（坐标就是世界坐标）；slot 本身无变换。
  const speaker = group.querySelector('.svg-speaker') as SVGGElement;
  const store = group.querySelector('.svg-store') as SVGGElement;
  const dog = group.querySelector('.svg-dog-hit') as SVGGElement;
  const storeText = group.querySelector('.svg-store-text') as SVGTextElement;
  const woof = createBubble(overlay, 'svg-woof');
  woof.setText('汪!');
  woof.setPos(dogX + 44, dogY - 72);
  woof.setVisible(false);
  const speech = createBubble(overlay, 'svg-speech');
  speech.setPos(stageX, 80);
  speech.setVisible(false);
  const typing = createBubble(overlay, 'svg-typing');
  typing.setPos(stageX + 62, 76);
  typing.setText('···');
  typing.setVisible(false);

  const bindHot = (el: SVGGElement, openKey: string): void => {
    el.addEventListener('click', (event) => {
      event.stopPropagation();
      if (hooks.swallowed()) return;
      hooks.say('click');
      hooks.open(openKey);
    });
    el.addEventListener('pointerenter', () => {
      const tip = el.getAttribute('data-tip');
      if (tip) hooks.tip(tip, Number(el.getAttribute('data-tip-x') ?? NaN), Number(el.getAttribute('data-tip-y') ?? NaN));
    });
    el.addEventListener('pointerleave', () => hooks.tip(null));
  };
  stage.setAttribute('data-tip-x', String(stageX));
  stage.setAttribute('data-tip-y', '62');
  speaker.setAttribute('data-tip-x', String(speakerX));
  speaker.setAttribute('data-tip-y', '132');
  store.setAttribute('data-tip-x', String(storeX));
  store.setAttribute('data-tip-y', '94');
  dog.setAttribute('data-tip-x', String(dogX));
  dog.setAttribute('data-tip-y', String(dogY - 78));
  bindHot(stage, 'foreman');
  bindHot(speaker, 'trace');
  bindHot(store, 'ship');
  bindHot(dog, 'watchdog');

  let owlSpeechLeft = 0;
  let owlSpeechTimer: ReturnType<typeof setTimeout> | null = null;
  let owlSleeping = false;
  let owlBusy = false;
  const syncOwl = (): void => {
    owl.setAttribute('class', `svg-owl${owlBusy ? ' is-busy' : ''}${owlSleeping ? ' is-sleeping' : ''}`);
    typing.setVisible(owlBusy);
    speech.setVisible(!owlBusy && owlSpeechLeft > 0);
  };
  let speakerPulseTimer: ReturnType<typeof setTimeout> | null = null;

  return {
    setStoreCount: (count) => {
      const next = count > 0 ? `仓库 · 归档 ${count}` : '仓库 · 归档';
      if (storeText.textContent !== next) storeText.textContent = next;
    },
    setWatchdog: (hits) => {
      dog.classList.toggle('is-alert', hits > 0);
      woof.anchor.classList.toggle('is-alert', hits > 0);
      woof.setVisible(hits > 0);
    },
    pulseSpeaker: () => {
      speaker.classList.remove('is-pulsing');
      // 重触发 CSS 动画
      void speaker.getBoundingClientRect();
      speaker.classList.add('is-pulsing');
      if (speakerPulseTimer) clearTimeout(speakerPulseTimer);
      speakerPulseTimer = setTimeout(() => speaker.classList.remove('is-pulsing'), 2400);
    },
    setOwlState: (state) => {
      owlSleeping = state.sleeping;
      owlBusy = state.busy;
      syncOwl();
    },
    sayOwl: (text) => {
      speech.setText(text.length > 16 ? `${text.slice(0, 16)}…` : text);
      owlSpeechLeft = 7;
      if (owlSpeechTimer) clearTimeout(owlSpeechTimer);
      owlSpeechTimer = setTimeout(() => {
        owlSpeechLeft = 0;
        syncOwl();
      }, 7000);
      syncOwl();
    },
    destroy: () => {
      if (owlSpeechTimer) clearTimeout(owlSpeechTimer);
      if (speakerPulseTimer) clearTimeout(speakerPulseTimer);
      woof.destroy();
      speech.destroy();
      typing.destroy();
      group.remove();
    },
  };
}
