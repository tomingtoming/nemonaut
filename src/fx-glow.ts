// The light a craft makes about itself: its engines, a fire, the shock of an entry. flight-fx.ts says each frame what
// there is; whoever paints what the craft flies through (cloud-dome.ts) reads it.
import {Color} from 'three';
/** Linear; 1 is about as bright as a sunlit cloud. */
export const craftGlow = new Color(0, 0, 0);
