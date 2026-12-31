// Catalog authoring contracts, checked before a malformed capability reaches flight.
// These checks deliberately do not prescribe material density or scaling laws.
export function catalogContractErrors(parts) {
  const errors = [];
  const codes = new Map();
  const vector = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
  for (const [id, part] of Object.entries(parts)) {
    const fail = field => errors.push(`${id}: ${field}`);
    for (const field of ['name', 'code', 'cat', 'desc']) {
      if (typeof part[field] !== 'string' || !part[field].trim()) fail(field);
    }
    if (codes.has(part.code)) fail(`duplicate code ${part.code} (${codes.get(part.code)})`);
    codes.set(part.code, id);
    if (!Number.isFinite(part.mass) || part.mass <= 0) fail('mass');
    if (part.planingArea !== undefined && !(Number.isFinite(part.planingArea) && part.planingArea > 0))
      fail('planingArea');
    if (!vector(part.size) || part.size.some(n => n <= 0)) fail('size');
    else {
      // An envelope measure, NOT material density (wings, tanks and bays are hollow).
      const envelopeVolume = part.size.reduce((a, b) => a * b, 1);
      const envelopeDensity = part.mass / envelopeVolume;
      if (!(envelopeVolume > 0) || !Number.isFinite(envelopeVolume)) fail('envelope volume');
      if (!(envelopeDensity > 0) || !Number.isFinite(envelopeDensity)) fail('envelope density');
    }
    for (const [field, value] of Object.entries(part)) {
      if (typeof value === 'number' && !Number.isFinite(value)) fail(`${field} finite`);
    }
    for (const field of ['gimbalPivot', 'hingePivot', 'mirrorRotation', 'ac', 'massCenter', 'shieldNormal']) {
      if (part[field] !== undefined && !vector(part[field])) fail(field);
    }
    if (
      part.waterResistance !== undefined &&
      (!vector(part.waterResistance) || part.waterResistance.some(n => n < 0))
    )
      fail('waterResistance');
    if (part.gimbal !== undefined && part.gimbal > 0) {
      if (!vector(part.gimbalPivot)) fail('gimbal requires gimbalPivot');
      if (!(part.thrust > 0)) fail('gimbal requires thrust');
    }
    if ('air' in part || 'water' in part) fail('thrustMedium replaces legacy flags');
    if (part.thrust > 0) {
      if (!['independent', 'air', 'water'].includes(part.thrustMedium)) fail('thrustMedium');
    } else if (part.thrustMedium !== undefined) fail('thrustMedium requires thrust');
    // Supported engine models. Additional combinations need a force and consumption model first.
    if (part.thrust > 0) {
      const source = part.motor
        ? 'none'
        : {independent: 'onboard', air: 'atmosphere', water: 'none'}[part.thrustMedium];
      if (!source || source !== part.oxidizerSource) fail('oxidizerSource');
    } else if (part.oxidizerSource !== undefined) fail('oxidizerSource requires thrust');
    if (part.bodyDragShape !== undefined && part.bodyDragShape !== 'disc-y') fail('bodyDragShape');
    // A declared face is at most a bluff face: body-drag.ts bounds the drag area with that coefficient.
    if (
      part.axialDrag !== undefined &&
      (!Array.isArray(part.axialDrag) ||
        part.axialDrag.length !== 2 ||
        part.axialDrag.some(c => !Number.isFinite(c) || c <= 0 || c > 0.4) ||
        part.bodyDragShape !== undefined)
    )
      fail('axialDrag');
    if (part.dragBox !== undefined) {
      const {size, center = [0, 0, 0]} = part.dragBox;
      if (
        !vector(size) ||
        !vector(center) ||
        !vector(part.size) ||
        size.some((n, i) => n <= 0 || Math.abs(center[i]) + n / 2 > part.size[i] / 2 + 1e-9)
      )
        fail('dragBox');
      if (part.cargoBay) fail('dragBox on a cargo bay');
    }
    if (part.commandFrame !== undefined) {
      if (!['axial', 'forward', 'legacy-auto'].includes(part.commandFrame)) fail('commandFrame');
      if (!part.control) fail('commandFrame requires control');
    }
    if (part.flapAngles !== undefined) {
      const angles = part.flapAngles;
      if (
        !Array.isArray(angles) ||
        angles.length !== 3 ||
        !angles.every((a, i) => Number.isFinite(a) && a > (i ? angles[i - 1] : 0) && a < 90)
      )
        fail('invalid flapAngles');
      if (!(part.wing > 0 && part.chord > 0) || !vector(part.ac)) fail('flap requires lifting surface');
    }
    if (part.controlAxis !== undefined) {
      if (!['auto', 'pitch', 'roll', 'yaw'].includes(part.controlAxis)) fail('controlAxis');
      for (const field of ['wing', 'chord', 'maxDeflection']) {
        if (!(part[field] > 0)) fail(`controlAxis requires ${field}`);
      }
      if (!vector(part.ac)) fail('controlAxis requires ac');
      // surface-hinge.ts defaults the pivot to [0, size[1] / 2, 0].
    }
    if ('hingeY' in part) fail('hingePivot replaces hingeY');
    // A trimmable stabilizer turns about its rear spar (stabilizer-trim.ts).
    if (part.hingePivot !== undefined && !part.controlAxis && !part.flapAngles && !part.trimmable)
      fail('hingePivot requires controlAxis');
    if (part.wheel && !(Number.isFinite(part.suspensionTravel) && part.suspensionTravel > 0))
      fail('wheel requires positive suspensionTravel');
    if (part.poweredWheel && !part.wheel) fail('poweredWheel requires wheel');
    if (part.retractable && !part.wheel) fail('retractable requires wheel');
    if (part.steer !== undefined) {
      if (!part.wheel) fail('steer requires wheel');
      if (!Number.isFinite(part.steer) || part.steer <= 0 || part.steer > Math.PI / 2)
        fail('invalid wheel steering limit');
    }
    if (part.rcsThrust > 0 && !(part.rcsIsp > 0)) fail('rcsThrust requires rcsIsp');
    if (part.attachmentNodes !== undefined) {
      for (const node of part.attachmentNodes) {
        if (!Array.isArray(node) || node.length !== 6 || !node.every(Number.isFinite)) {
          fail('attachmentNodes');
        } else if (Math.hypot(...node.slice(3)) === 0) fail('attachmentNodes normal');
      }
    }
    if (part.stackDiameters !== undefined) {
      if (
        !Array.isArray(part.stackDiameters) ||
        part.stackDiameters.length !== 2 ||
        part.stackDiameters.some(d => d !== null && (!Number.isFinite(d) || d <= 0))
      )
        fail('stackDiameters');
      // Nodes 0 and 1 are the two ends: the standard ones, or declared anywhere on the axis (a ring whose lip
      // reaches round what stands on it). A frame that carries several stacks has as many feet instead, evenly about it.
      const feet = part.attachmentNodes?.slice(1) ?? [],
        frame =
          feet.length > 2 &&
          feet.every(n => n[4] === -1 && n[1] === feet[0][1]) &&
          [0, 2].every(axis => Math.abs(feet.reduce((sum, n) => sum + n[axis], 0)) < 1e-9);
      if (
        part.attachmentNodes &&
        (frame ? [0] : [0, 1]).some(i => {
          const n = part.attachmentNodes[i];
          return !n || n[0] || n[2] || n[3] || n[5] || Math.sign(n[4]) !== (i ? -1 : 1);
        })
      )
        fail('stackDiameters requires axial nodes');
    }
    if ('rootWing' in part) fail('rootWing is retired');
    if (
      part.placementNode !== undefined &&
      (!Number.isInteger(part.placementNode) ||
        part.placementNode < 0 ||
        !part.attachmentNodes?.[part.placementNode])
    )
      fail('placementNode requires a declared node');
    if (part.surfaceMount !== undefined) {
      const n = part.surfaceMount;
      if (
        !Array.isArray(n) ||
        n.length !== 6 ||
        !n.every(Number.isFinite) ||
        Math.abs(Math.hypot(...n.slice(3)) - 1) > 1e-6
      )
        fail('surfaceMount');
    }
    if (part.surfaceUp !== undefined) {
      const up = part.surfaceUp,
        n = part.surfaceMount?.slice(3) ?? (part.stackDiameters ? [0, 0, -1] : [0, -1, 0]);
      // The roll is settled by the part of `surfaceUp` across the mount direction: it must not vanish.
      if (
        !vector(up) ||
        !vector(n) ||
        !(
          Math.hypot(up[1] * n[2] - up[2] * n[1], up[2] * n[0] - up[0] * n[2], up[0] * n[1] - up[1] * n[0]) >
          0.1 * Math.hypot(...up)
        )
      )
        fail('surfaceUp');
    }
    if (part.surfaceEmbed !== undefined && !(Number.isFinite(part.surfaceEmbed) && part.surfaceEmbed >= 0))
      fail('surfaceEmbed');
    if (part.surfaceRound !== undefined && typeof part.surfaceRound !== 'boolean') fail('surfaceRound');
    if (part.surfaceUpright !== undefined && typeof part.surfaceUpright !== 'boolean') fail('surfaceUpright');
    if (part.stackRectangles !== undefined) {
      const ends = part.stackRectangles;
      if (
        !Array.isArray(ends) ||
        ends.length !== 2 ||
        ends.some(
          end =>
            end !== null &&
            (!Array.isArray(end) || end.length !== 2 || end.some(v => !Number.isFinite(v) || v <= 0))
        )
      )
        fail('stackRectangles');
      if (part.stackDiameters || part.attachmentNodes)
        fail('stackRectangles requires unambiguous standard axial nodes');
    }
    // --- Opt-in behaviours and placement hints added with the visual overhaul.
    const node = value => Array.isArray(value) && value.length === 6 && value.every(Number.isFinite);
    const unit = v => Math.abs(Math.hypot(...v) - 1) < 1e-6;
    if (part.hidden !== undefined && typeof part.hidden !== 'boolean' && part.hidden !== 'earned')
      fail('hidden');
    if (part.solidMotor !== undefined) {
      if (part.solidMotor !== true) fail('solidMotor');
      if (!(part.thrust > 0) || !(part.fuel > 0)) fail('solidMotor requires thrust and fuel');
      if (part.thrustMedium !== 'independent') fail('solidMotor requires independent thrust');
    }
    if (part.thrustCurve !== undefined) {
      const curve = part.thrustCurve;
      if (!part.solidMotor) fail('thrustCurve requires solidMotor');
      if (
        !Array.isArray(curve) ||
        !curve.length ||
        curve.some(
          point =>
            !Array.isArray(point) ||
            point.length !== 2 ||
            !point.every(Number.isFinite) ||
            point[0] < 0 ||
            point[0] > 1 ||
            point[1] < 0
        ) ||
        curve.some((point, i) => i > 0 && point[0] <= curve[i - 1][0]) ||
        !curve.some(point => point[1] > 0)
      )
        fail('thrustCurve');
    }
    if (part.thrustLapseSpeed !== undefined) {
      if (!(Number.isFinite(part.thrustLapseSpeed) && part.thrustLapseSpeed > 0)) fail('thrustLapseSpeed');
      if (part.thrustMedium !== 'air') fail('thrustLapseSpeed requires an air-breathing engine');
    }
    if (part.motor !== undefined || part.disc !== undefined) {
      if (!(part.motor > 0) || !(part.disc > 0) || !(part.screwTipSpeed > 0)) fail('motor');
      if (part.thrustMedium !== 'air' || part.fuel || part.isp) fail('motor turns a propeller in air');
    }
    if (part.screwTipSpeed !== undefined) {
      if (!(Number.isFinite(part.screwTipSpeed) && part.screwTipSpeed > 0)) fail('screwTipSpeed');
      if (!part.screwBlades) fail('screwTipSpeed requires screwBlades');
    }
    if (part.radiatorArea !== undefined) {
      if (!(Number.isFinite(part.radiatorArea) && part.radiatorArea > 0)) fail('radiatorArea');
      if (part.emissivity === undefined) fail('radiatorArea requires emissivity');
    }
    if (part.emissivity !== undefined && !(part.emissivity > 0 && part.emissivity <= 1)) fail('emissivity');
    if (part.surfaceLevel !== undefined) {
      if (!['horizontal', 'vertical'].includes(part.surfaceLevel)) fail('surfaceLevel');
      if (!node(part.surfaceMount)) fail('surfaceLevel requires surfaceMount');
    }
    if (part.surfaceCentred !== undefined && typeof part.surfaceCentred !== 'boolean') fail('surfaceCentred');
    if (part.bodyMount !== undefined) {
      if (!node(part.bodyMount) || !unit(part.bodyMount.slice(3))) fail('bodyMount');
      if (!part.controlAxis && !part.flapAngles) fail('bodyMount requires a control surface');
    }
    if (part.separation !== undefined) {
      const {direction, spin} = part.separation ?? {};
      if (!vector(direction) || !unit(direction) || (spin !== undefined && !vector(spin))) fail('separation');
      if (!part.decoupler) fail('separation requires decoupler');
    }
  }
  return errors;
}
