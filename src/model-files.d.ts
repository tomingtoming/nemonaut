// The build writes dist/model-files.js (tools/build.mjs): where each model lies packed. It is generated, so src
// holds only its type.
/** A model's path ('assets/parts/tank.glb') → its packed file, named after its content. */
export declare const MODEL_FILES: Readonly<Record<string, string>>;
