// The parts of the frame loop, for whoever measures them on a device that cannot be looked into (`?perf`, perf-stops.ts): the loop
// says which one begins, and without a listener that is all.
export const frameParts: {mark: ((part: string) => void) | null} = {mark: null};
