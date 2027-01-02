// Progress of the start-up, for the loading screen. Pure (no DOM): stages in the order boot runs them,
// each with the share of the bar it gets. The shares follow the measured cost of a cold start on a
// desktop (see the stage comments); on a slow link the first and the third simply move more slowly.
export type BootStageId = 'modules' | 'physics' | 'setup' | 'parts' | 'workshop' | 'center' | 'shaders';
export type BootStage = {id: BootStageId; weight: number; label: string};
export const BOOT_STAGES: readonly BootStage[] = [
  // The program in one file and the style sheets (the inline script in index.html counts the bytes as they arrive).
  {id: 'modules', weight: 25, label: 'プログラムを読み込んでいます'},
  // The 4.9 MB Wasm engine: download and instantiation.
  {id: 'physics', weight: 8, label: '物理エンジンを起動しています'},
  // Renderer, hangar environment map, panels.
  {id: 'setup', weight: 7, label: '画面を組み立てています'},
  // 66 part models and the scenery models; the fraction is models loaded.
  {id: 'parts', weight: 25, label: '部品を読み込んでいます'},
  // Catalogue, the saved craft and the hall around it.
  {id: 'workshop', weight: 5, label: '組立棟を準備しています'},
  // The space centre's model, terrain and trees.
  {id: 'center', weight: 15, label: '宇宙センターを建てています'},
  // Its first frame: every shader is compiled and linked here.
  {id: 'shaders', weight: 15, label: '描画を準備しています'}
];
const TOTAL = BOOT_STAGES.reduce((sum, stage) => sum + stage.weight, 0);
/** Share of the bar that belongs to the module stage (the inline script fills it before any module runs). */
export const MODULE_SHARE = BOOT_STAGES[0].weight / TOTAL;
export class BootProgress {
  private index = 0;
  private within = 0;
  private shown = 0;
  /** Enters `id` (stages before it count as done) at `fraction` of it. Never moves backward. */
  set(id: BootStageId, fraction = 0): void {
    const index = BOOT_STAGES.findIndex(stage => stage.id === id),
      within = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
    if (index < this.index || (index === this.index && within < this.within)) return;
    this.index = index;
    this.within = within;
  }
  get stage(): BootStage {
    return BOOT_STAGES[this.index];
  }
  /** Bar position, 0..1: the stages before the current one plus its fraction of its own share. */
  get value(): number {
    let done = 0;
    for (let i = 0; i < this.index; i++) done += BOOT_STAGES[i].weight;
    this.shown = Math.max(this.shown, (done + this.stage.weight * this.within) / TOTAL);
    return this.shown;
  }
}
