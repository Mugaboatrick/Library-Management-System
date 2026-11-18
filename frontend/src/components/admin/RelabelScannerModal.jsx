// Component: camera modal that reads a 1-D barcode off a book and hands the
// decoded text to its parent. Built on html5-qrcode with the SAME shared
// configuration as the Borrow / Return desk scanner (utils/scannerConfig), so
// every scanner in the system starts, decodes and feeds back identically.
import React, { useEffect, useRef, useState } from 'react';
import Modal from '../common/Modal';
import UsbScannerField from '../common/UsbScannerField';
import useUsbScanner from '../../hooks/useUsbScanner';
import {
  baseScanConfig,
  linearBox,
  qrSquareBox,
  BOOK_FORMATS,
  QR_FORMATS,
  playScanBeep,
  cameraErrorMessage
} from '../../utils/scannerConfig';

// Two callers share it:
//   'relabel' - the book is already saved, so the code replaces the generated
//               one on an existing copy.
//   'capture' - the code is just being collected for a form field.
// The camera session is identical; only the wording and the stacking differ.
const RelabelScannerModal = ({
  open,
  onClose,
  onDetected,
  busy,
  error,
  currentCode,
  mode = 'relabel',
  zIndex = 50
}) => {
  const scannerRef = useRef(null);
  const stoppingRef = useRef(null);
  const mountedRef = useRef(false);
  const [status, setStatus] = useState('');
  const [cameraError, setCameraError] = useState('');
  const [starting, setStarting] = useState(false);
  const [scannerMode, setScannerMode] = useState('usb');
  // Held in a ref so the camera session is keyed to `open` alone. Depending on
  // the callback directly would tear down and restart the camera on every
  // parent render, because the parent recreates the handler each time.
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const usbScanner = useUsbScanner({
    minLength: mode === 'card' ? 6 : 3,
    maxLength: mode === 'card' ? 2048 : 30,
    onScan: async (text) => {
      if (busyRef.current) return false;
      await onDetectedRef.current?.(text);
      return true;
    }
  });

  const stopScanner = async () => {
    const inst = scannerRef.current;
    scannerRef.current = null;
    if (!inst) return;
    const p = (async () => {
      try { await inst.stop(); } catch { /* already stopped */ }
      try { inst.clear(); } catch { /* ignore */ }
    })();
    stoppingRef.current = p;
    await p;
  };

  useEffect(() => {
    if (!open) {
      usbScanner.deactivate();
      return undefined;
    }
    setScannerMode('usb');
    usbScanner.activate();
    return () => usbScanner.deactivate();
    // The modal opens in USB mode; the separate camera effect is opt-in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open || scannerMode !== 'camera') return undefined;
    let cancelled = false;
    mountedRef.current = true;
    setStatus('Point the camera at the barcode on the book.');
    setCameraError('');
    setStarting(true);

    (async () => {
      try {
        // Never run two camera sessions at once: a previous one (this modal or
        // another scanner section) must be fully released before starting.
        if (stoppingRef.current) {
          try { await stoppingRef.current; } catch { /* ignore */ }
        }
        const { Html5Qrcode } = await import('html5-qrcode');
        if (cancelled) return;
        if (!window.isSecureContext) {
          setCameraError('Camera access requires HTTPS or localhost. Use manual entry.');
          setStarting(false);
          return;
        }
        // Let the sized viewport paint before start(), otherwise html5-qrcode
        // measures it while still 0x0 and the camera produces no frames.
        await new Promise((r) => setTimeout(r, 150));
        if (cancelled) return;

        const mount = document.getElementById('relabel-qr-reader');
        if (!mount) {
          setCameraError('Scanner view is missing. Reopen the scanner and try again.');
          setStarting(false);
          return;
        }
        mount.innerHTML = '';

        const isQr = mode === 'card';
        const scanConfig = {
          ...baseScanConfig,
          qrbox: isQr ? qrSquareBox : linearBox,
          formatsToSupport: isQr ? QR_FORMATS : BOOK_FORMATS
        };

        const onDecoded = (decodedText) => {
          const text = String(decodedText || '').trim();
          if (!text || cancelled || busyRef.current) return;
          playScanBeep();
          setStatus(`Read: ${text}`);
          // Hand the value back IMMEDIATELY, then stop the camera.
          stopScanner().finally(() => {
            if (!cancelled) onDetectedRef.current?.(text);
          });
        };

        let lastError = null;
        let started = false;
        for (const constraints of [{ facingMode: 'environment' }, {}]) {
          if (cancelled) return;
          const el = document.getElementById('relabel-qr-reader');
          if (el) el.innerHTML = '';
          const scanner = new Html5Qrcode('relabel-qr-reader', { verbose: false });
          scannerRef.current = scanner;
          try {
            const s = await scanner.start(constraints, scanConfig, onDecoded, () => {});
            if (s !== false) { started = true; break; }
          } catch (err) {
            lastError = err;
            try { await scanner.stop(); } catch { /* ignore */ }
            try { scanner.clear(); } catch { /* ignore */ }
            if (scannerRef.current === scanner) scannerRef.current = null;
          }
        }

        if (cancelled) return;
        setStarting(false);
        if (started) {
          const video = document.querySelector('#relabel-qr-reader video');
          const size = video ? `${video.videoWidth}x${video.videoHeight}` : 'no video';
          setStatus(`Camera ready (${size}) — hold the barcode steady inside the frame.`);
        } else {
          const msg = cameraErrorMessage(lastError);
          setCameraError(msg);
          setStatus('');
        }
      } catch (err) {
        if (cancelled) return;
        setStarting(false);
        setCameraError(cameraErrorMessage(err));
      }
    })();

    return () => {
      cancelled = true;
      mountedRef.current = false;
      stopScanner();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, scannerMode]);

  // ZXing/html5-qrcode may issue video.play() internally without awaiting it.
  // If the modal closes while a play() is pending, the browser rejects it with
  // AbortError and it surfaces as "Uncaught (in promise)". Drop ONLY that
  // specific rejection while the scanner is open.
  useEffect(() => {
    if (!open) return undefined;
    const onUnhandled = (event) => {
      const reason = event && event.reason;
      if (reason && reason.name === 'AbortError') {
        const message = String((reason && reason.message) || '');
        if (/play\(\)|interrupted|media was removed/i.test(message)) {
          event.preventDefault();
        }
      }
    };
    window.addEventListener('unhandledrejection', onUnhandled);
    return () => window.removeEventListener('unhandledrejection', onUnhandled);
  }, [open]);

  const isCapture = mode === 'capture';
  return (
    <Modal
      open={open}
      zIndex={zIndex}
      onClose={() => {
        if (busy) return;
        usbScanner.deactivate();
        onClose();
      }}
      title={isCapture ? 'Scan Barcode' : 'Scan Book Barcode'}
    >
      <div>
        <div className="mb-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => {
              setScannerMode('usb');
              setCameraError('');
              usbScanner.activate();
            }}
            className={`rounded-lg border px-3 py-2 text-sm font-semibold ${scannerMode === 'usb' ? 'border-emerald-500 bg-emerald-50 text-emerald-800' : 'border-gray-200 text-gray-600'}`}
          >
            USB Scanner (Default)
          </button>
          <button
            type="button"
            onClick={() => {
              usbScanner.deactivate();
              setCameraError('');
              setScannerMode('camera');
            }}
            className={`rounded-lg border px-3 py-2 text-sm font-semibold ${scannerMode === 'camera' ? 'border-blue-500 bg-blue-50 text-blue-800' : 'border-gray-200 text-gray-600'}`}
          >
            Use Camera (Optional)
          </button>
        </div>
        {currentCode && (
          <p className="text-xs text-gray-500 mb-2">
            Current code: <span className="font-mono font-semibold text-gray-800">{currentCode}</span>
          </p>
        )}
        {scannerMode === 'usb' && (
          <UsbScannerField
            scanner={usbScanner}
            label={mode === 'card' ? 'USB QR scanner input' : 'USB barcode scanner input'}
            description="Ready to scan. The Enter suffix is detected automatically by default."
          />
        )}
        {scannerMode === 'camera' && (
          <div
            id="relabel-qr-reader"
            className="w-full overflow-hidden rounded-lg bg-black"
            style={{ display: 'block', width: '100%', height: '320px', maxHeight: '60vh' }}
          />
        )}
        {scannerMode === 'camera' && starting && !cameraError && (
          <div className="flex flex-col items-center justify-center py-6 text-gray-500">
            <div className="w-8 h-8 border-4 border-gray-300 border-t-blue-600 rounded-full animate-spin" />
            <p className="text-sm mt-3">Starting camera&hellip;</p>
          </div>
        )}
        {scannerMode === 'camera' && status && !cameraError && (
          <div className="mt-3 rounded-lg bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700">
            {status}
          </div>
        )}
        {scannerMode === 'camera' && cameraError && (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3">
            <p className="text-sm text-red-700 font-medium">Scanner unavailable</p>
            <p className="text-xs text-red-600 mt-1">{cameraError}</p>
            <p className="text-xs text-gray-500 mt-2">You can still type the code manually.</p>
          </div>
        )}
        {error && (
          <p className="mt-2 text-xs text-amber-700">{error}</p>
        )}
        {scannerMode === 'camera' && (
          <p className="text-xs text-gray-500 mt-3 text-center">
            Hold steady and fill the frame with the book barcode (1D). The value is used the instant it is read.
          </p>
        )}
      </div>
    </Modal>
  );
};

export default RelabelScannerModal;
