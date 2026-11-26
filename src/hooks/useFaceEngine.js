import { useCallback, useEffect, useRef, useState } from 'react';
import { loadFaceEngine } from '../vision/browserFaceEngine';

/**
 * Load the face engine once and share it with every screen.
 *
 * The engine holds the two ONNX sessions (~37 MB of WebAssembly memory), so
 * it is created once per page load and reused. `status` is one of
 * `loading | ready | error`.
 */
let enginePromise = null;

export function useFaceEngine() {
  const [status, setStatus] = useState(enginePromise ? 'loading' : 'idle');
  const [error, setError] = useState(null);
  const engineRef = useRef(null);

  const load = useCallback(async () => {
    setStatus('loading');
    setError(null);
    try {
      if (!enginePromise) {
        enginePromise = loadFaceEngine().catch((loadError) => {
          enginePromise = null;
          throw loadError;
        });
      }
      const engine = await enginePromise;
      engineRef.current = engine;
      setStatus('ready');
      return engine;
    } catch (loadError) {
      setStatus('error');
      setError(loadError);
      return null;
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return { engine: engineRef, status, error, reload: load };
}

export default useFaceEngine;
