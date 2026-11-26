import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { readImage } from '../vision/imageOps';

/**
 * The camera feed.
 *
 * One component for both screens that need a camera:
 *
 *  * **Face Registry** captures a still frame and turns it into a descriptor.
 *  * **Live Monitor** streams frames into the recognition loop and draws the
 *    detected faces on top of the preview.
 *
 * The browser opens the camera, so no driver, no bridge software and no
 * server process is involved.
 *
 * The `overlay` prop may be a node or a function that receives the real frame
 * size — the overlay has to be drawn in frame pixels to line up with the
 * picture.
 */

const RESOLUTIONS = [
  { label: '640 × 480', width: 640, height: 480 },
  { label: '1280 × 720', width: 1280, height: 720 },
  { label: '1920 × 1080', width: 1920, height: 1080 },
];

function describeMediaError(error) {
  const name = error?.name || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return {
      message: 'Camera permission was denied.',
      hint: 'Allow the camera for this page in the browser address bar, then reload.',
    };
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return { message: 'No camera was found.', hint: 'Connect the webcam and try again.' };
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return {
      message: 'The camera is busy and could not be opened.',
      hint: 'Close the other apps that use the webcam and try again.',
    };
  }
  return {
    message: error?.message || 'The camera could not be started.',
    hint: 'Check that the camera is connected and allowed for this page.',
  };
}

const CameraFeed = forwardRef(function CameraFeed(
  {
    active = true,
    initialResolution = '1280x720',
    onFrame = null,
    onError = null,
    overlay = null,
    children,
  },
  ref
) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const timerRef = useRef(null);

  const [state, setState] = useState('idle'); // idle | starting | active | error
  const [error, setError] = useState(null);
  const [size, setSize] = useState(null);
  const [resolution, setResolution] = useState(initialResolution);

  const stop = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
    setState('idle');
  }, []);

  const start = useCallback(async () => {
    if (!navigator?.mediaDevices?.getUserMedia) {
      const described = {
        message: 'This browser cannot open a camera.',
        hint: 'Use a current Chrome, Edge or Firefox over http://localhost.',
      };
      setError(described);
      setState('error');
      if (onError) onError(described);
      return;
    }

    setState('starting');
    setError(null);
    const [width, height] = resolution.split('x').map(Number);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: width },
          height: { ideal: height },
          frameRate: { ideal: 15, max: 30 },
        },
        audio: false,
      });
      streamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        video.play().catch(() => {});
      }
      setState('active');
    } catch (mediaError) {
      const described = describeMediaError(mediaError);
      setError(described);
      setState('error');
      if (onError) onError(described);
      stop();
      setState('error');
    }
  }, [onError, resolution, stop]);

  useEffect(() => {
    if (active) start();
    else stop();
    return () => stop();
  }, [active, start, stop]);

  // Track the real video size so the overlay lines up with the picture.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return undefined;
    const handleMeta = () => {
      if (!video.videoWidth) return;
      setSize({ width: video.videoWidth, height: video.videoHeight });
    };
    video.addEventListener('loadedmetadata', handleMeta);
    handleMeta();
    return () => video.removeEventListener('loadedmetadata', handleMeta);
  }, [state]);

  // Push frames to the recognition loop.
  useEffect(() => {
    if (!onFrame || state !== 'active') {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      return undefined;
    }

    timerRef.current = setInterval(() => {
      const video = videoRef.current;
      if (!video || !video.videoWidth || video.readyState < 2) return;
      onFrame(readImage(video, video.videoWidth, video.videoHeight));
    }, 200); // 5 frames per second

    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [onFrame, state]);

  useImperativeHandle(
    ref,
    () => ({
      /** The current frame as raw pixels, ready for the vision pipeline. */
      captureFrame() {
        const video = videoRef.current;
        if (!video || !video.videoWidth) return null;
        return readImage(video, video.videoWidth, video.videoHeight);
      },
      getSize() {
        return size;
      },
      isActive() {
        return state === 'active';
      },
      /** Returns the live HTMLVideoElement so FaceMatrix can crop thumbnails. */
      getVideoElement() {
        return videoRef.current || null;
      },
    }),
    [size, state]
  );

  return (
    <div className="camera-panel">
      <div
        className="camera-preview"
        style={size ? { aspectRatio: `${size.width} / ${size.height}` } : undefined}
      >
        <div className="video-overlay-grid" />
        <video
          ref={videoRef}
          className="camera-canvas"
          playsInline
          muted
          autoPlay
          style={{ display: size ? 'block' : 'none' }}
        />
        <canvas ref={canvasRef} style={{ display: 'none' }} />

        {typeof overlay === 'function' ? overlay(size) : overlay}

        {state === 'starting' && (
          <div className="camera-overlay-center">
            <div className="spinner" />
            <div className="camera-overlay-title" style={{ marginTop: 12 }}>
              Opening the camera…
            </div>
            <div className="camera-overlay-sub">
              Allow the camera permission if the browser asks for it.
            </div>
          </div>
        )}

        {state === 'error' && (
          <div className="camera-overlay-center">
            <div className="video-placeholder-icon">🎥</div>
            <div className="camera-overlay-title">Camera unavailable</div>
            <div className="camera-overlay-sub" style={{ maxWidth: 420 }}>
              {error?.message}
            </div>
            {error?.hint && (
              <div className="camera-overlay-sub" style={{ maxWidth: 420, marginTop: 6 }}>
                {error.hint}
              </div>
            )}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ marginTop: 12 }}
              onClick={start}
            >
              ↻ Try again
            </button>
          </div>
        )}

        {state === 'idle' && (
          <div className="camera-overlay-center">
            <div className="video-placeholder-icon">🎥</div>
            <div className="camera-overlay-title">The camera is off</div>
          </div>
        )}
      </div>

      <div className="video-controls">
        <select
          value={resolution}
          onChange={(event) => setResolution(event.target.value)}
          disabled={state === 'active'}
          style={{
            background: 'var(--bg-800)',
            color: 'var(--text-primary)',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius-sm)',
            padding: '6px 10px',
            fontSize: 12,
          }}
        >
          {RESOLUTIONS.map((option) => (
            <option key={option.label} value={`${option.width}x${option.height}`}>
              {option.label}
            </option>
          ))}
        </select>
        {children}
      </div>
    </div>
  );
});

export default CameraFeed;
