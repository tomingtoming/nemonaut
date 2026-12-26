// Where the picture of a card of the parts library is: a file for every part and every shape card, taken by tools/part-pictures.mjs.
// The browser fetches one when its card comes near the screen. Pure.
export const partPicture = (type: string): string => `./assets/cards/part-${type}.webp`;
export const shapePicture = (id: string): string => `./assets/cards/shape-${id}.webp`;
