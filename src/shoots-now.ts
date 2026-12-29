// Whether the player is after distance: he has said so, or has shot far before and wants nothing else.
import {aim} from './aims.js';
import {afterDistance} from './flight-bests.js';

export const shootsNow = (): boolean => {
  try {
    return afterDistance(aim(), localStorage);
  } catch {
    return false;
  }
};
