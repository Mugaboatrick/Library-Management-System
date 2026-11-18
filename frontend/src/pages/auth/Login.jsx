import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { accountRequestService } from '../../services';
import { notifications as toast } from '../../utils/notifications';
import { getRoleHomePath } from '../../utils/userRoles';
import BackButton from '../../components/common/BackButton';
import PasswordInput from '../../components/common/PasswordInput';
import UsbScannerField from '../../components/common/UsbScannerField';
import useUsbScanner from '../../hooks/useUsbScanner';
import { BarcodeFormat } from '@zxing/library';
import { BRAND } from '../../config/branding';
import { Camera, QrCode, ScanLine } from 'lucide-react';

const Login = () => {
  const [loading, setLoading] = useState(false);
  const [loginMode, setLoginMode] = useState('qr');
  const [loginName, setLoginName] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [scanning, setScanning] = useState(false);
  const [scanStatus, setScanStatus] = useState('');
  const [manualInput, setManualInput] = useState('');
  const [showRequestForm, setShowRequestForm] = useState(false);
  const [sendingRequest, setSendingRequest] = useState(false);
  const [requestForm, setRequestForm] = useState({
    first_name: '', last_name: '', email: '', phone: '', role: 'STUDENT',
    message: 'I need another way to enter the library. Please create an account for me.'
  });
  const { user, loading: authLoading, login, loginQR, loginUsername } = useAuth();
  const navigate = useNavigate();
  const scannerRef = useRef(null);
  const processingRef = useRef(false);
  // Confirm reads by majority within a tiny rolling window: fire as soon as
  // one value appears twice among the last 5 decoded frames. This still
  // filters one-off digit-guess flips (11028192 vs 06679811) but does NOT
  // wait for identical back-to-back reads, so scanning stays snappy.
  const recentReadsRef = useRef([]);
  const lastConsensusRef = useRef(null);
  const usbScanner = useUsbScanner({
    minLength: 6,
    maxLength: 2048,
    onScan: async (value) => {
      if (!isPlausibleMemberQr(value)) {
        return 'Error: This does not look like a Hope Haven member QR code. Scan again.';
      }
      const succeeded = await processQR(value);
      return succeeded || 'Error: QR login failed. Please retry the scan.';
    }
  });

  useEffect(() => {
    if (!authLoading && user) {
      // An account still on the librarian's temporary password goes to the
      // mandatory setup page, never to a dashboard.
      if (user.must_change_password) {
        navigate('/change-password', { replace: true });
        return;
      }
      navigate(getRoleHomePath(user.role, user.is_admin), { replace: true });
    }
  }, [authLoading, user, navigate]);

  const handleLoginSuccess = (user) => {
    if (user?.must_change_password) {
      toast.info('Please create your new password to continue.');
      navigate('/change-password', { replace: true });
      return;
    }
    toast.success(`Welcome, ${user.first_name}!`);
    navigate(getRoleHomePath(user.role, user.is_admin), { replace: true });
  };

  const processQR = async (qrText) => {
    if (processingRef.current) return false;
    processingRef.current = true;
    setScanStatus('QR detected! Logging in...');
    setLoading(true);

    // Stop camera first (fire and forget)
    try { scannerRef.current?.stop(); } catch (e) {}

    try {
      const user = await loginQR(qrText);
      handleLoginSuccess(user);
      return true;
    } catch (err) {
      const msg = (() => {
        if (err.response?.data?.message) return err.response.data.message;
        if (err.code === 'ECONNABORTED') return 'Server took too long to respond. Try again.';
        if (!err.response && err.request) return 'Cannot reach the server. Check your connection.';
        return 'QR login failed';
      })();
      toast.error(msg);
      setScanStatus('Error: ' + msg);
      usbScanner.setStatus(`Error: ${msg}`);
      processingRef.current = false;
      setScanning(false);
      setLoading(false);
      return false;
    }
  };

  const stopScanner = useCallback(async () => {
    processingRef.current = false;
    usbScanner.deactivate();
    recentReadsRef.current = [];
    lastConsensusRef.current = null;
    if (scannerRef.current) {
      try { await scannerRef.current.stop(); } catch (e) {}
      try { scannerRef.current.clear(); } catch (e) {}
      scannerRef.current = null;
    }
    setScanning(false);
    setScanStatus('');
  }, [usbScanner.deactivate]);

  const isPlausibleMemberQr = (value) => {
    const text = String(value || '').trim();
    if (/^(STU|TCH|GST|LIB)\d{1,8}$/i.test(text)) return true;
    try {
      const parsed = JSON.parse(text);
      const customerId = parsed?.customer_id || parsed?.data?.customer_id;
      return typeof customerId === 'string' && /^(STU|TCH|GST|LIB)\d{1,8}$/i.test(customerId);
    } catch {
      return /(?:^|\n)\s*Customer ID\s*:\s*(?:STU|TCH|GST|LIB)\d{1,8}\s*(?:\n|$)/i.test(text);
    }
  };

  const startUsbScanner = () => {
    if (loading) return;
    if (scannerRef.current) stopScanner();
    setScanning(false);
    setScanStatus('');
    usbScanner.activate();
  };

  const startScanner = useCallback(async () => {
    usbScanner.deactivate();
    processingRef.current = false;
    recentReadsRef.current = [];
    lastConsensusRef.current = null;
    setScanStatus('Starting camera...');
    setScanning(true);

    // Camera API only works in a secure context (HTTPS or localhost)
    if (!window.isSecureContext) {
      setScanStatus('Camera blocked: connect via HTTPS or localhost');
      toast.error('Camera access requires HTTPS or localhost. Enter your QR data manually below.');
      setScanning(false);
      return;
    }

    const onDecoded = (decodedText) => {
      const value = String(decodedText || '').trim();
      if (!value) return;
      // Glossy plastic cards decode mostly CORRUPT (wrong digits every frame)
      // with only the occasional FULL correct read. Per-column voting fails
      // because bad reads are the majority. Instead: tally complete readings.
      // The true serial is the SAME QR, so it repeats more than any corrupt
      // guess (a misread is a one-off number). The most frequent full value
      // with enough votes is the authentic serial.
      //
      // Keep the role prefix. Reducing the value to digits alone makes every
      // member collide on the numeric part: STU0001, LIB0001 and TCH0001 all
      // become "0001", so the voter could not tell the cards apart.
      const serial = value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      // Every issued card carries a role prefix (STU/TCH/GST/LIB + serial).
      // Require the role-prefixed member serial from the camera. Bare numbers
      // remain available through the explicit manual field for legacy cards.
      if (!/^(STU|TCH|GST|LIB)\d{1,8}$/.test(serial) || serial.length > 20) {
        setScanStatus(`${recentReadsRef.current.length} / 12 reads — keep the card still...`);
        return;
      }
      const recent = recentReadsRef.current;
      // Vote on the FULL serial (letters included), not the digits alone, so
      // STU0001 / LIB0001 / TCH0001 stay distinguishable.
      recent.push(serial);
      if (recent.length > 12) recent.shift();
      if (recent.length < 4) {
        setScanStatus(`Read ${recent.length}/4: ${serial} — hold still...`);
        return;
      }

      // Whole-string plurality: the value seen most often in the window.
      const tally = {};
      for (const r of recent) tally[r] = (tally[r] || 0) + 1;
      let best = null;
      let bestCount = 0;
      for (const s in tally) {
        if (tally[s] > bestCount) { best = s; bestCount = tally[s]; }
      }

      // The role prefix already guarantees the value is a well-formed serial,
      // so 2 agreeing reads are enough to confirm.
      if (best && bestCount >= 2) {
        // Require the same winner twice in a row before trusting it.
        if (lastConsensusRef.current === best) {
          setScanStatus(`Match: ${best} — logging in...`);
          recentReadsRef.current = [];
          lastConsensusRef.current = null;
          processQR(best);
        } else {
          lastConsensusRef.current = best;
          setScanStatus(`Match: ${best} (${bestCount}x) — confirming...`);
        }
      } else {
        lastConsensusRef.current = null;
        const top = best || '';
        setScanStatus(
          bestCount > 0
            ? `No winner yet (top: ${top} ×${bestCount}) — keep still...`
            : `${recent.length} / 12 reads — keep the card still...`
        );
      }
    };

    try {
      const { Html5Qrcode } = await import('html5-qrcode');

      // Stop any previous scanner before creating a fresh one.
      await stopScanner();
      setScanning(true);

      // The viewfinder is collapsed while idle so it does not reserve a second
      // scanner-sized block. Wait for React to give it real dimensions before
      // handing it to html5-qrcode.
      const el = document.getElementById('qr-login-reader');
      if (!el) throw new Error('Scanner viewport not found');
      for (let i = 0; i < 20 && (!el.offsetWidth || !el.offsetHeight); i += 1) {
        await new Promise((r) => setTimeout(r, 25));
      }
      if (!el.offsetWidth || !el.offsetHeight) {
        throw new Error('Scanner viewport has no size');
      }
      el.innerHTML = '';

      const scanner = new Html5Qrcode('qr-login-reader', { verbose: false });
      scannerRef.current = scanner;

const config = {
        fps: 20,
        // Native BarcodeDetector is REQUIRED here: it is the only decoder that
        // has ever read your plastic card (the JS decoder on 640x480 returns
        // nothing and the scan appears dead). High res gives it enough detail
        // to resolve the small dense QR that's printed on the plastic card.
        experimentalFeatures: { useBarCodeDetectorIfSupported: true },
        videoConstraints: { width: { ideal: 1280 }, height: { ideal: 720 } },
        // Keep a LARGE scan region: the tiny plastic-card QR must fit fully
        // inside the box or the decoder returns "no QR found" forever. A small
        // box cuts the QR whenever the card is slightly off-center.
        qrbox: (w, h) => ({ width: Math.round(w * 0.85), height: Math.round(h * 0.85) }),
        // Resolve the format from the library's enum by NAME. The previous
        // hardcoded [0] was ZXing's AZTEC, not QR_CODE (which is 11), so this
        // scanner was never actually looking for the card's QR symbol. The
        // native BarcodeDetector path above ignored this list, which is why the
        // bug stayed hidden on browsers that support it.
        formatsToSupport: [BarcodeFormat.QR_CODE].filter((n) => n != null)
      };

      // Clean single attempt: start the back camera; if that fails, fall back
      // to the browser's default camera with the same config.
      let startedOk = false;
      try {
        await scanner.start({ facingMode: 'environment' }, config, onDecoded, () => {});
        startedOk = true;
      } catch (err) {
        console.warn('back camera failed, trying default:', err);
        try { await scanner.stop(); await scanner.clear(); } catch (e) {}
        scannerRef.current = null;
        el.innerHTML = '';
        const fallback = new Html5Qrcode('qr-login-reader', { verbose: false });
        scannerRef.current = fallback;
        await fallback.start(undefined, config, onDecoded, () => {});
        startedOk = true;
      }

      if (startedOk) {
        setScanStatus('Point camera at QR code...');
      }
    } catch (err) {
      console.error('Scanner error:', err);
      const details = (err && err.message) ? err.message : String(err);
      if (/NotAllowedError|PermissionDenied/i.test(details)) {
        setScanStatus('Camera permission denied — allow it in your browser');
      } else if (/NotFoundError|NoCameras/i.test(details)) {
        setScanStatus('No camera found on this device');
      } else {
        setScanStatus('Cannot access camera. Enter your QR data manually below.');
      }
      toast.error('Cannot access camera. Enter your QR data manually below.');
      setScanning(false);
    }
  }, [usbScanner.deactivate]);

  useEffect(() => {
    return () => {
      try { scannerRef.current?.stop(); } catch {}
      try { scannerRef.current?.clear(); } catch {}
    };
  }, []);

  const handleManualSubmit = async () => {
    if (!manualInput.trim()) {
      toast.error('Enter QR code data first');
      return;
    }
    processQR(manualInput.trim());
  };

  const handlePasswordLogin = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const authenticatedUser = loginMode === 'username'
        ? await loginUsername(loginName.trim(), loginPassword)
        : await login(loginName.trim(), loginPassword);
      handleLoginSuccess(authenticatedUser);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Invalid credentials');
    } finally {
      setLoading(false);
    }
  };

  const toggleRequestForm = () => {
    setShowRequestForm((s) => !s);
    if (!requestForm.first_name) {
      setRequestForm((f) => ({
        ...f,
        message: 'I need another way to enter the library. Please create an account for me.'
      }));
    }
  };

  const handleRequestSubmit = async (e) => {
    e.preventDefault();
    if (!/^[a-z][^\s@]*@[^\s@]+\.[^\s@]+$/.test(requestForm.email)) {
      toast.error('Email must start with a lowercase letter and be valid');
      return;
    }
    if (requestForm.phone && !/^07\d{8}$/.test(requestForm.phone)) {
      toast.error('Phone number must start with 07 and be exactly 10 digits');
      return;
    }
    setSendingRequest(true);
    try {
      const res = await accountRequestService.create({
        first_name: requestForm.first_name,
        last_name: requestForm.last_name,
        email: requestForm.email,
        phone: requestForm.phone || null,
        role: requestForm.role,
        message: requestForm.message
      });
      toast.success(res.data.message);
      setShowRequestForm(false);
      setRequestForm({ first_name: '', last_name: '', email: '', phone: '', role: 'STUDENT', message: '' });
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not send your request');
    } finally {
      setSendingRequest(false);
    }
  };

  return (
    <div
      className="min-h-screen flex items-center justify-center p-4 relative"
      style={{
        backgroundImage: "url('/library-bg.jpg')",
        backgroundSize: 'cover',
        backgroundPosition: 'center',
        backgroundRepeat: 'no-repeat'
      }}
    >
      <div className="absolute inset-0 bg-gradient-to-br from-primary-950/80 via-primary-900/70 to-primary-800/80"></div>

      <div className="w-full max-w-[440px] relative z-10">
        <div className="mb-3 sm:mb-4">
          <BackButton />
        </div>
        <div className="bg-white rounded-3xl shadow-2xl ring-1 ring-black/5 p-4 sm:p-6 animate-zoom-in">
          {/* Header */}
          <div className="text-center mb-5 animate-fade-up">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary-50 ring-1 ring-primary-100">
              <img src={BRAND.logoPath} alt={BRAND.logoAlt} className="h-9 w-9 object-contain" />
            </div>
            <h1 className="text-base sm:text-lg font-bold leading-tight text-primary-800">{BRAND.name}</h1>
            <p className="mt-1 text-2xs sm:text-xs text-gray-500">{BRAND.description}</p>
          </div>

          <div className="grid grid-cols-3 gap-1 sm:gap-2 mb-5" role="tablist" aria-label="Sign-in method">
            {[
              ['qr', 'QR Card'],
              ['email', 'Email'],
              ['username', 'User ID']
            ].map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                role="tab"
                aria-selected={loginMode === mode}
                onClick={() => {
                  if (loginMode === 'qr' && mode !== 'qr') {
                    stopScanner();
                  }
                  setLoginMode(mode);
                  setLoginName('');
                  setLoginPassword('');
                }}
                className={`flex h-11 items-center justify-center rounded-xl border px-1 text-xs font-semibold whitespace-nowrap transition ${loginMode === mode ? 'border-primary-700 bg-primary-700 text-white shadow-sm' : 'border-gray-200 bg-white text-gray-600 hover:border-primary-200 hover:bg-primary-50/60'}`}
              >
                {label}
              </button>
            ))}
          </div>

          {loginMode === 'qr' ? (
            <div>
              <p className="text-center text-sm text-gray-600">
                Scan your library card QR code
              </p>

              {scanning && (
                <div
                  id="qr-login-reader"
                  className="mx-auto mt-3 w-full max-w-[340px] overflow-hidden rounded-2xl bg-black/5"
                  style={{ height: 'clamp(240px, 36vh, 300px)', minHeight: '240px' }}
                ></div>
              )}

              {scanStatus && (
                <div
                  aria-live="polite"
                  className={`mt-3 rounded-xl px-3 py-2 text-sm font-medium ${
                    scanStatus.startsWith('Error') ? 'bg-red-50 text-red-700' :
                    scanStatus.includes('Verifying') || scanStatus.includes('detected') ? 'bg-green-50 text-green-700' :
                    'bg-blue-50 text-blue-700'
                  }`}
                >
                  {scanStatus}
                </div>
              )}

              {!scanning && !usbScanner.active && !loading && (
                <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={startUsbScanner}
                    className="flex min-h-24 flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-primary-300 bg-primary-50/40 transition hover:border-primary-400 hover:bg-primary-50"
                  >
                    <ScanLine className="h-6 w-6 text-primary-600" aria-hidden="true" />
                    <span className="text-sm font-semibold text-primary-700">Tap to Scan</span>
                    <span className="text-2xs text-gray-500">USB Scanner (default)</span>
                  </button>
                  <button
                    type="button"
                    onClick={startScanner}
                    className="flex min-h-24 flex-col items-center justify-center gap-1 rounded-2xl border border-gray-200 bg-white transition hover:border-primary-300 hover:bg-primary-50/40"
                  >
                    <Camera className="h-6 w-6 text-gray-600" aria-hidden="true" />
                    <span className="text-sm font-semibold text-gray-700">Use Camera</span>
                    <span className="text-2xs text-gray-500">Optional alternative</span>
                  </button>
                </div>
              )}

              {usbScanner.active && !loading && (
                <div className="mt-4">
                  <UsbScannerField
                    scanner={usbScanner}
                    label="USB QR scanner input"
                    description="Ready to scan your QR code. Please scan now."
                  />
                  <button
                    type="button"
                    onClick={usbScanner.deactivate}
                    className="mt-2 text-xs font-medium text-gray-600 underline hover:text-gray-900"
                  >
                    Cancel USB scanning
                  </button>
                </div>
              )}

              {scanning && (
                <button
                  type="button"
                  onClick={stopScanner}
                  className="mx-auto mt-3 block h-10 rounded-xl bg-red-600 px-4 text-sm font-semibold text-white transition hover:bg-red-700"
                >
                  Stop Scanning
                </button>
              )}

              {loading && !scanning && (
                <p className="mt-3 text-center text-sm font-medium text-primary-600">Validating QR code and verifying your account…</p>
              )}

              {/* Manual fallback */}
              <div className="mt-4 border-t border-gray-200 pt-4">
                <p className="mb-2 text-xs text-gray-600">Or paste QR data manually</p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={manualInput}
                    onChange={(e) => setManualInput(e.target.value)}
                    placeholder="Paste QR data here..."
                    className="h-11 min-w-0 flex-1 rounded-xl border border-gray-300 px-3 text-sm text-gray-800 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100"
                  />
                  <button
                    type="button"
                    onClick={handleManualSubmit}
                    disabled={loading || !manualInput.trim()}
                    className="h-11 shrink-0 rounded-xl bg-primary-700 px-4 text-sm font-semibold text-white transition hover:bg-primary-800 disabled:opacity-50"
                  >
                    Login
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <form onSubmit={handlePasswordLogin} autoComplete="off" className="space-y-4 py-1">
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-gray-700">
                  {loginMode === 'username' ? 'Student username or ID' : 'Email address'}
                </label>
                <input
                  type={loginMode === 'email' ? 'email' : 'text'}
                  autoComplete="off"
                  value={loginName}
                  onChange={(e) => setLoginName(e.target.value)}
                  placeholder={loginMode === 'username' ? 'e.g. STU0001' : 'name@example.com'}
                  className="h-11 w-full rounded-xl border border-gray-300 px-3.5 text-sm text-gray-800 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100"
                  required
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-gray-700">Password</label>
                <PasswordInput
                  autoComplete="new-password"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="h-11 w-full rounded-xl border border-gray-300 px-3.5 text-sm text-gray-800 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100"
                  required
                />
              </div>
              {loginMode === 'username' && (
                <p className="text-xs leading-relaxed text-gray-500">Use the student ID printed on your library card.</p>
              )}
              <button
                type="submit"
                disabled={loading}
                className="h-11 w-full rounded-xl bg-primary-700 text-sm font-semibold text-white transition hover:bg-primary-800 disabled:opacity-50"
              >
                {loading ? 'Signing in...' : 'Sign In'}
              </button>
            </form>
          )}

          {/* Footer links */}
          <div className="mt-4 border-t border-gray-200 pt-4 text-center sm:mt-5 sm:pt-5">
            <p className="text-xs leading-relaxed text-gray-500">
              No account? Ask the librarian.
            </p>
            <div className="mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
              <button
                type="button"
                onClick={toggleRequestForm}
                aria-expanded={showRequestForm}
                aria-controls="account-request-form"
                className="text-sm font-semibold text-primary-700 hover:text-primary-800"
              >
                {showRequestForm ? 'Hide request form' : 'Request an account'}
              </button>
              <Link
                to="/login/admin"
                className="text-xs text-gray-500 hover:text-primary-700"
              >
                Librarian sign in
              </Link>
            </div>

            {showRequestForm && (
              <form
                id="account-request-form"
                onSubmit={handleRequestSubmit}
                className="mt-4 space-y-3 border-t border-gray-200 pt-4 text-left"
              >
                <p className="text-xs leading-relaxed text-gray-500">
                  Request a library account by filling in your details below. Your request appears in the librarian's
                  "Members &amp; Login" section where they can review it and create your account.
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <input
                    type="text"
                    value={requestForm.first_name}
                    onChange={(e) => setRequestForm({ ...requestForm, first_name: e.target.value })}
                    placeholder="First name"
                    aria-label="First name"
                    className="h-11 w-full rounded-xl border border-gray-300 px-3.5 text-sm text-gray-800 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100"
                    required
                  />
                  <input
                    type="text"
                    value={requestForm.last_name}
                    onChange={(e) => setRequestForm({ ...requestForm, last_name: e.target.value })}
                    placeholder="Last name"
                    aria-label="Last name"
                    className="h-11 w-full rounded-xl border border-gray-300 px-3.5 text-sm text-gray-800 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100"
                    required
                  />
                </div>
                <input
                  type="email"
                  value={requestForm.email}
                  onChange={(e) => setRequestForm({ ...requestForm, email: e.target.value })}
                  placeholder="Email address"
                  aria-label="Email address"
                  className="h-11 w-full rounded-xl border border-gray-300 px-3.5 text-sm text-gray-800 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100"
                  required
                />
                <input
                  type="tel"
                  inputMode="numeric"
                  value={requestForm.phone}
                  onChange={(e) => setRequestForm({ ...requestForm, phone: e.target.value.replace(/\D/g, '') })}
                  onKeyDown={(e) => { if (e.key.length === 1 && !/[0-9]/.test(e.key)) e.preventDefault(); }}
                  placeholder="07XXXXXXXX"
                  aria-label="Phone number"
                  maxLength={10}
                  pattern="07[0-9]{8}"
                  title="Phone number must start with 07 and be exactly 10 digits"
                  className="h-11 w-full rounded-xl border border-gray-300 px-3.5 text-sm text-gray-800 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100"
                />
                <select
                  value={requestForm.role}
                  onChange={(e) => setRequestForm({ ...requestForm, role: e.target.value })}
                  aria-label="Account type"
                  className="h-11 w-full rounded-xl border border-gray-300 bg-white px-3.5 text-sm text-gray-800 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100"
                >
                  <option value="STUDENT">I am a Student</option>
                  <option value="TEACHER">I am a Teacher</option>
                  <option value="GUEST">I am a Guest / Visitor</option>
                </select>
                <textarea
                  value={requestForm.message}
                  onChange={(e) => setRequestForm({ ...requestForm, message: e.target.value })}
                  placeholder="Write why you need an account..."
                  aria-label="Reason for account request"
                  rows="3"
                  className="w-full resize-y rounded-xl border border-gray-300 px-3.5 py-2.5 text-sm text-gray-800 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100"
                />
                <button
                  type="submit"
                  disabled={sendingRequest}
                  className="h-11 w-full rounded-xl bg-primary-700 text-sm font-semibold text-white transition hover:bg-primary-800 disabled:opacity-50"
                >
                  {sendingRequest ? 'Sending request...' : 'Send Request to the Librarian'}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default Login;