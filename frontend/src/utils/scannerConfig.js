// One scanning recipe for the whole system. Every barcode/QR scanner in the
// app — Borrow / Return desk, Add Book Copy, Edit Book barcodes, card login —
// uses html5-qrcode with THIS configuration, so they all start, decode and
// respond the same way.
//
// Standard set by the desk scanner ("scan the book the member brought"):
// native BarcodeDetector when the browser offers it (the JS decoder is far
// slower and less reliable on printed labels), 20 fps, 1280×720 video, and a
// scan window shaped to the label being read.

import { BarcodeFormat } from '@zxing/library';

// Linear 1-D formats printed on books: EAN/ISBN, UPC, and our own Code128
// labels. Resolved by NAME from the installed enum so the list can never drift
// from the library version (hardcoded ids once broke EAN-13 ISBN decoding).
export const LINEAR_FORMAT_NAMES = [
  'EAN_13',
  'EAN_8',
  'UPC_A',
  'UPC_E',
  'CODE_128',
  'CODE_39',
  'CODE_93',
  'ITF',
  'CODABAR',
  'RSS_14',
  'RSS_EXPANDED'
];

export const QR_FORMAT_NAMES = ['QR_CODE'];

export const resolveFormats = (names) =>
  names.map((n) => BarcodeFormat[n]).filter((n) => n != null);

export const BOOK_FORMATS = resolveFormats(LINEAR_FORMAT_NAMES);
export const QR_FORMATS = resolveFormats(QR_FORMAT_NAMES);

// Shared base config for every html5-qrcode instance.
export const baseScanConfig = {
  fps: 20,
  experimentalFeatures: { useBarCodeDetectorIfSupported: true },
  videoConstraints: {
    width: { ideal: 1280 },
    height: { ideal: 720 },
    facingMode: { ideal: 'environment' }
  }
};

// Member cards are square QRs; book labels are thin strips. Using one box for
// both cuts whichever shape does not fit and the decoder reports nothing.
export const qrSquareBox = (w, h) => ({
  width: Math.round(w * 0.8),
  height: Math.round(h * 0.8)
});

export const linearBox = (w, h) => ({
  width: Math.round(w * 0.92),
  height: Math.round(h * 0.32)
});

// Immediate audible confirmation that a code was read. A short two-tone chirp
// via WebAudio — no asset file, and silent if audio is unavailable.
export const playScanBeep = () => {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const tone = (freq, start, duration) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + start);
      gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + start);
      osc.stop(ctx.currentTime + start + duration + 0.02);
    };
    tone(880, 0, 0.09);
    tone(1318.5, 0.09, 0.12);
    setTimeout(() => ctx.close().catch(() => {}), 400);
  } catch { /* audio unavailable — scanning still works */ }
};

// One human-readable message for every camera failure mode.
export const cameraErrorMessage = (err) => {
  const name = err && err.name;
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Camera permission was denied. Allow camera access for this site in your browser, then try again.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No camera was found on this device.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'The camera is busy in another app (video call / browser tab). Close it and try again.';
  }
  return (err && err.message) ? String(err.message) : 'Unable to access camera. Check permissions or use manual entry.';
};
