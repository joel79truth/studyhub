import { useState, useEffect, useRef, useCallback } from 'react';
import { X, Camera, RefreshCw, Check, RotateCcw, Plus, AlertCircle } from 'lucide-react';

/**
 * In-app camera modal using WebRTC getUserMedia so lecturers can capture
 * document pages directly inside StudyHub without launching an external
 * Android camera intent (which can reset the Capacitor WebView).
 */
export default function InAppCameraModal({
  isOpen,
  onClose,
  onCapture,
  existingCount = 0,
  maxPages = 12,
}) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  const [facingMode, setFacingMode] = useState('environment');
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const [captured, setCaptured] = useState(null); // { file, url }
  const [sessionCount, setSessionCount] = useState(0);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try { track.stop(); } catch { /* ignore */ }
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const clearCaptured = useCallback(() => {
    setCaptured((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return null;
    });
  }, []);

  const startCamera = useCallback(async (mode) => {
    stopStream();
    setError('');
    setStarting(true);

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStarting(false);
      setError('In-app camera is not supported on this device or browser. Use Gallery to select photos.');
      return;
    }

    try {
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: mode },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });
      } catch {
        // Fallback to basic video constraints if high-res / facingMode ideal fails
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
    } catch (err) {
      const msg =
        err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError'
          ? 'Camera permission was denied. Please allow camera access and tap Retry.'
          : err?.name === 'NotFoundError'
            ? 'No camera was found on this device.'
            : 'Could not start camera preview. Please try again.';
      setError(msg);
    } finally {
      setStarting(false);
    }
  }, [stopStream]);

  useEffect(() => {
    if (!isOpen) {
      stopStream();
      clearCaptured();
      setSessionCount(0);
      setError('');
      return;
    }
    startCamera(facingMode);
    return () => {
      stopStream();
      clearCaptured();
    };
  }, [isOpen, facingMode, startCamera, stopStream, clearCaptured]);

  const handleClose = () => {
    stopStream();
    clearCaptured();
    onClose?.();
  };

  const handleSwitchCamera = () => {
    clearCaptured();
    setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
  };

  const handleCapture = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `scan_${Date.now()}.jpg`, {
          type: 'image/jpeg',
          lastModified: Date.now(),
        });
        const url = URL.createObjectURL(blob);
        setCaptured((prev) => {
          if (prev?.url) URL.revokeObjectURL(prev.url);
          return { file, url };
        });
      },
      'image/jpeg',
      0.92
    );
  };

  const handleRetake = () => {
    clearCaptured();
  };

  const handleConfirm = (addAnother = false) => {
    if (!captured?.file) return;
    const file = captured.file;
    clearCaptured();
    onCapture?.(file);
    if (addAnother) {
      setSessionCount((c) => c + 1);
    } else {
      handleClose();
    }
  };

  if (!isOpen) return null;

  const totalAfterConfirm = existingCount + sessionCount + (captured ? 1 : 0);
  const canAddMore = totalAfterConfirm < maxPages;

  return (
    <div
      className="fixed inset-0 z-50 bg-black text-white flex flex-col select-none"
      role="dialog"
      aria-modal="true"
      aria-label="In-app document camera"
    >
      {/* Top bar */}
      <div className="flex items-center justify-between px-4 py-3 bg-black/75 backdrop-blur-sm z-10">
        <button
          type="button"
          onClick={handleClose}
          aria-label="Cancel camera"
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold min-h-[40px]"
        >
          <X size={16} />
          <span>Cancel</span>
        </button>

        <div className="text-center">
          <p className="text-xs font-bold text-white m-0">Scan Document</p>
          <p className="text-[11px] text-slate-300 m-0">
            Page {Math.min(maxPages, existingCount + sessionCount + 1)} of {maxPages}
          </p>
        </div>

        <button
          type="button"
          onClick={handleSwitchCamera}
          disabled={Boolean(captured)}
          aria-label="Switch camera"
          className="inline-flex items-center justify-center p-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white disabled:opacity-40 min-h-[40px] min-w-[40px]"
        >
          <RefreshCw size={16} />
        </button>
      </div>

      {/* Main viewfinder / captured preview */}
      <div className="flex-1 relative overflow-hidden bg-black flex items-center justify-center">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={`w-full h-full object-contain ${captured ? 'hidden' : 'block'}`}
        />

        {/* Document framing guide */}
        {!captured && !error && !starting && (
          <div className="pointer-events-none absolute inset-5 sm:inset-10 border border-white/30 rounded-2xl">
            <div className="absolute -top-0.5 -left-0.5 w-6 h-6 border-t-4 border-l-4 border-indigo-400 rounded-tl-xl" />
            <div className="absolute -top-0.5 -right-0.5 w-6 h-6 border-t-4 border-r-4 border-indigo-400 rounded-tr-xl" />
            <div className="absolute -bottom-0.5 -left-0.5 w-6 h-6 border-b-4 border-l-4 border-indigo-400 rounded-bl-xl" />
            <div className="absolute -bottom-0.5 -right-0.5 w-6 h-6 border-b-4 border-r-4 border-indigo-400 rounded-br-xl" />
          </div>
        )}

        {captured && (
          <img
            src={captured.url}
            alt="Captured document preview"
            className="w-full h-full object-contain"
          />
        )}

        {starting && !error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/60 gap-2">
            <Camera size={28} className="text-indigo-400 animate-pulse" />
            <span className="text-xs font-semibold text-slate-200">Starting camera…</span>
          </div>
        )}

        {error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-slate-950/95 gap-3">
            <AlertCircle size={32} className="text-rose-400" />
            <p className="text-sm font-semibold text-white max-w-xs m-0">{error}</p>
            <div className="flex items-center gap-2 mt-1">
              <button
                type="button"
                onClick={() => startCamera(facingMode)}
                className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold min-h-[40px]"
              >
                Retry Camera
              </button>
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold min-h-[40px]"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Bottom controls */}
      <div className="px-4 py-5 bg-black/85 backdrop-blur-sm flex items-center justify-center gap-3 z-10">
        {!captured ? (
          <button
            type="button"
            onClick={handleCapture}
            disabled={starting || Boolean(error)}
            aria-label="Capture photo"
            className="w-16 h-16 rounded-full border-4 border-white bg-white/20 hover:bg-white/30 active:scale-95 transition-transform flex items-center justify-center disabled:opacity-40"
          >
            <span className="w-12 h-12 rounded-full bg-white block" />
          </button>
        ) : (
          <div className="flex items-center justify-center gap-2.5 w-full max-w-md">
            <button
              type="button"
              onClick={handleRetake}
              className="flex-1 inline-flex items-center justify-center gap-1.5 py-3 px-3 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold min-h-[44px]"
            >
              <RotateCcw size={15} />
              <span>Retake</span>
            </button>

            {canAddMore && (
              <button
                type="button"
                onClick={() => handleConfirm(true)}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-3 px-3 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-xs font-bold min-h-[44px]"
              >
                <Plus size={15} />
                <span>Add Another</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => handleConfirm(false)}
              className="flex-1 inline-flex items-center justify-center gap-1.5 py-3 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold min-h-[44px]"
            >
              <Check size={15} />
              <span>Use Photo</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
