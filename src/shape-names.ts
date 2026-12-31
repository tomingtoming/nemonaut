// What a shaped part is called: a tank, a nose, a rudder, read from its shape. Every other part has its
// catalogue name.
import {HIDDEN_PARTS} from './kompeito.js';
import {spec} from './catalog.js';
import type {CoverForm, CutRole, Shaped, ShellForm} from './shape.js';

export const ROLE_NAMES: Readonly<Record<CutRole, string>> = {
  aileron: 'エルロン',
  flap: 'フラップ',
  flaperon: 'フラッペロン',
  elevator: '昇降舵',
  rudder: '方向舵'
};
const SHELL_NAMES: Readonly<Record<ShellForm, string>> = {
  interstage: '段間部',
  skirt: 'エンジンスカート',
  fairing: 'フェアリング'
};
export const COVER_NAMES: Readonly<Record<CoverForm, string>> = {
  spine: '背びれカバー',
  blister: 'アンテナのふくらみ',
  duct: '配線ダクト',
  strake: 'ストレーキ'
};
let earned = (): boolean => true;
/** Whether the player has earned the parts nobody is told of: a craft of someone else's may have them (kompeito.ts). */
export function askEarned(test: () => boolean): void {
  earned = test;
}
export function partName(part: Shaped): string {
  if (HIDDEN_PARTS.has(part.type) && !earned()) return '見たことのない部品';
  const d = spec(part),
    {shape} = d;
  if (!shape) return d.name;
  if (shape.kind === 'shell') return SHELL_NAMES[shape.form];
  if (shape.kind === 'cover') return COVER_NAMES[shape.form];
  if (shape.kind === 'body') {
    if (shape.use === 'bay') return '荷室';
    if (shape.use === 'hull') return '船体';
    if (shape.use === 'dive') return '潜水艦の船体';
    if (shape.intake) return '空気取り入れ口';
    if (shape.use === 'cabin') return shape.caps?.front ? '操縦室つき機首' : '客室';
    if (shape.use === 'tank') return 'タンク';
    if (shape.light) return '軽飛行機の胴体';
    if (shape.caps?.front) return '先端';
    if (shape.caps?.rear) return '尾部';
    return shape.length < 0.7 * Math.max(shape.front.w, shape.rear.w) ? 'つなぎ' : '胴体';
  }
  if (shape.kind === 'cut') return ROLE_NAMES[shape.role];
  if (shape.kind !== 'wing') return d.name;
  const roles = shape.cuts.map(c => c.role);
  if (shape.section === 'wedge') return shape.moves ? '動くフィン' : 'ロケットのフィン';
  if (shape.moves === 'all') return '動く翼';
  if (roles.includes('rudder')) return '垂直尾翼';
  if (shape.film && !roles.includes('elevator')) return '太陽電池の翼';
  if (roles.includes('elevator') && roles.includes('aileron')) return 'デルタ翼';
  if (roles.includes('aileron') || roles.includes('flap') || roles.includes('flaperon'))
    return shape.light ? '軽飛行機の主翼' : '主翼';
  return roles.includes('elevator') || shape.moves === 'trim' ? '水平尾翼' : '翼';
}
