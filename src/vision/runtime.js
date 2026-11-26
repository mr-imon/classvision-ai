/**
 * Small helpers around the ONNX runtime session API.
 *
 * `session.run()` returns an array when the outputs are requested by index
 * and a name-keyed object otherwise. These helpers accept both so the vision
 * modules work with every onnxruntime build.
 */

/** Collect the output tensors of a run into a plain `{ name: Float32Array }`. */
export function collectOutputs(session, raw) {
  const outputs = {};
  if (!raw) return outputs;

  if (Array.isArray(raw)) {
    const names = session.outputNames || [];
    names.forEach((name, index) => {
      if (raw[index]) outputs[name] = raw[index].data;
    });
    return outputs;
  }

  Object.keys(raw).forEach((name) => {
    if (raw[name]) outputs[name] = raw[name].data;
  });
  return outputs;
}

/** The first output tensor of a run, whatever shape the call returned. */
export function firstOutput(session, raw) {
  if (Array.isArray(raw)) return raw[0];
  const names = session.outputNames || [];
  if (names.length) return raw[names[0]];
  const keys = Object.keys(raw || {});
  return keys.length ? raw[keys[0]] : null;
}
