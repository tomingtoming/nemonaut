import {setTarget, selectDockingPorts} from './relative-navigation.js';
import {spec} from './catalog.js';
import {fleet, canControl} from './fleet.js';
import {dockingStatus, dockVessels, undockVessel, type DockingStatus} from './docking.js';
import {playerName} from './player-name.js';
type Flight = import('./core.js').Flight;
export interface PortTarget {
  id: string;
  name: string;
  vessel: Flight;
}
export interface PortWindowState {
  partner: import('./core.js').FlightPart | undefined;
  targets: PortTarget[];
  status: DockingStatus | null;
  selected: boolean;
  canGuide: boolean;
  canUndock: boolean;
  canDock: boolean;
}
export function portWindowState(f: Flight, id: string, targetId: string): PortWindowState | null {
  const part = f?.parts.find(p => p.id === id);
  if (!part || !spec(part).docking) return null;
  const partner = f.parts.find(p => p.id === part.dockPartner),
    targets = partner
      ? []
      : fleet(f)
          .filter(v => v !== f && !v.crashed)
          .flatMap(v =>
            v.parts
              .filter(p => spec(p).docking && !p.dockPartner)
              .map(p => ({
                id: p.id,
                name:
                  (playerName(v.vesselName) || '名称未設定の機体') + ' · ポート ' + (v.parts.indexOf(p) + 1),
                vessel: v
              }))
          );
  const target = targets.find(p => p.id === targetId),
    status = target ? dockingStatus(f, id, target.vessel, target.id) : null;
  const selected =
    !!target &&
    f.navigationTarget === target.vessel &&
    f.dockingPorts?.own === id &&
    f.dockingPorts?.target === targetId;
  return {
    partner,
    targets,
    status,
    selected,
    canGuide: !!target && canControl(f),
    canUndock: !!partner && canControl(f),
    canDock: !!status?.ready && canControl(f)
  };
}
export function operatePort(f: Flight, id: string, action: string, targetId: string): Flight {
  const state = portWindowState(f, id, targetId);
  if (action === 'undock' && state?.canUndock) return undockVessel(f, id);
  if (action === 'dock' && state?.canDock) {
    const target = state.targets.find(p => p.id === targetId);
    if (!target) throw Error('結合先のポートが見つかりません');
    return dockVessels(f, target.vessel, id, targetId);
  }
  throw Error(state?.status?.reason || 'このポートは操作できません');
}

export function guideFromPort(
  f: Flight,
  id: string,
  targetId: string,
  {align = false}: {align?: boolean} = {}
): boolean {
  const state = portWindowState(f, id, targetId);
  if (!state?.canGuide) return false;
  const target = state.targets.find(t => t.id === targetId);
  if (!state.selected) {
    f.portTranslationEnabled = false;
    if (f.sasMode === 'dock') {
      f.sasMode = 'hold';
      f.holdQ = f.q.clone();
    }
  }
  if (!target) throw Error('誘導先のポートが見つかりません');
  setTarget(f, f, target.vessel);
  selectDockingPorts(f, id, targetId);
  if (align) {
    f.sas = true;
    f.sasMode = 'dock';
    f.holdQ = f.q.clone();
  }
  return true;
}

export function setPortTranslation(f: Flight, id: string, targetId: string, on: unknown): boolean {
  const state = portWindowState(f, id, targetId);
  if (typeof on !== 'boolean' || !state?.canGuide || !state.selected) return false;
  f.portTranslationEnabled = on;
  return true;
}
