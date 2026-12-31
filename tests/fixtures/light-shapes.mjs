import {CraftBuilder, body, oval, panel, round} from '../../dist/craft-builder.js';
/** The stock cabin and engine with wings and tail of shapes, in the measures of the stock light aircraft. */
export function lightAircraft() {
  const c = new CraftBuilder('sph'),
    light = true,
    cabin = c.root('lightCabin', [0, 1.3, 0]),
    tail = c.join(cabin, body(4, round(1.25), oval(0.3, 0.46), {shift: [0, -0.3], light}));
  c.hang(c.hang(cabin, 0, 'lightNose', 1), 0, 'airscrewSmall', 1);
  c.mount(
    cabin,
    panel(
      {span: 5.3, root: 1.6, tip: 1.15, lead: 2, thick: [0.13, 0.12], camber: 0.02, fill: 0.35, light},
      {f: ['flap', 0.06, 0.5, 0.24], a: ['aileron', 0.54, 0.95, 0.24]}
    ),
    [0.55, 1.93, -0.35],
    [1, 0, 0],
    {copies: 'mirror', dihedral: 1.5, incidence: 2}
  );
  c.mount(
    tail,
    panel(
      {span: 1.7, root: 1.05, tip: 0.75, lead: 8, thick: [0.09, 0.09], light},
      {e: ['elevator', 0.04, 0.96, 0.4]}
    ),
    [0.12, 1.5, -4.7],
    [1, 0, 0],
    {copies: 'mirror'}
  );
  c.mount(
    tail,
    panel(
      {span: 1.4, root: 1.2, tip: 0.65, lead: 35, thick: [0.09, 0.09], light},
      {r: ['rudder', 0.04, 0.96, 0.4]}
    ),
    [0, 1.7, -4.6],
    [0, 1, 0]
  );
  c.place(cabin, 'lightNosegear', [0, 0.225, 1.15]);
  c.place(cabin, 'lightMaingear', [0.9, 0.225, -0.75], {copies: 'mirror'});
  return c.done();
}
