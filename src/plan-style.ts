// How the planned burns are told apart on the map and in its list: a colour and a broken line of its own for the
// orbit after each. The first is the one a plan that stands alone has. Not used for anything else on the map:
// orange is the orbit being flown, pink the target, yellow a selected vessel, red the air. Pure.
export interface PlanStyle {
  color: string;
  dash: readonly number[];
}
const STYLES: readonly PlanStyle[] = [
  {color: '#7de6ef', dash: [7, 5]},
  {color: '#b9a5ff', dash: [14, 5]},
  {color: '#7fe8a8', dash: [3, 4]},
  {color: '#8fb4ff', dash: [14, 4, 3, 4]},
  {color: '#e8e08a', dash: [9, 3, 3, 3, 3, 3]},
  {color: '#e3b8ff', dash: [20, 6]},
  {color: '#9ad9c8', dash: [5, 3, 2, 3]},
  {color: '#c9d4e8', dash: [4, 8]}
];
const FIRST: PlanStyle = {color: '#7de6ef', dash: [7, 5]};
/** The style of plan `number` (1 first; 0 and 1 are the same). */
export const planStyle = (number: number): PlanStyle =>
  STYLES[(Math.max(1, number) - 1) % STYLES.length] ?? FIRST;
