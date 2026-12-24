import {fleet, canControl} from './fleet.js';
import {relativeState, type NavigationVessel} from './relative-navigation.js';
import {centerOfMass} from './center-of-mass.js';
import {bodyOrbitState, type OrbitState} from './celestial.js';
import {standsIn} from './surface-point.js';
import {playerName} from './player-name.js';
export interface MapVessel extends NavigationVessel {
  detached: MapVessel[];
  navigationTarget?: MapVessel | null;
  vesselId: string;
  vesselName?: string | null;
  universalTime: number;
  landed?: boolean;
  crashed?: boolean;
}
export interface MapVesselEntry {
  id: string;
  name: string;
  position: import('three').Vector3;
  orbit: OrbitState;
  stopped: boolean | undefined;
  landed: boolean;
  /** 'シルコ砂海 · ' where it stands on named ground. */
  place: string;
  crashed: boolean;
  /** It has a working control unit: the player can take control of it. */
  controllable: boolean;
  target: boolean;
  distance: number;
  speed: number;
}
export function mapVessels(root: MapVessel): MapVesselEntry[] {
  return fleet(root)
    .filter(v => v !== root)
    .map((v, i) => {
      const position = centerOfMass(v),
        relative = relativeState(root, v);
      if (!relative) throw Error('機体の相対位置を計算できません');
      return {
        id: v.vesselId,
        name: playerName(v.vesselName) || '機体 ' + (i + 1),
        position,
        orbit: bodyOrbitState(position, v.vel, v.universalTime),
        stopped: v.landed || v.crashed,
        landed: !!v.landed,
        place: v.landed ? standsIn(v) : '',
        crashed: !!v.crashed,
        controllable: canControl(v),
        target: root.navigationTarget === v,
        distance: relative.distance,
        speed: relative.speed
      };
    });
}
