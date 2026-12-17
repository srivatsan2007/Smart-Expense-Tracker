import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { notify } from './Toast.jsx';
import { uploadUpiScreenshotFile, base64ToFile } from '../utils/upiScreenshotImport.js';

// Handles an image shared to RupeeRise from another app (e.g. a UPI payment screenshot).
// The Android app puts the shared image in the ShareReceiver plugin.
const ShareReceiver = Capacitor.isNativePlatform() ? registerPlugin('ShareReceiver') : null;

export default function UpiShareHandler() {
  const navigate = useNavigate();
  const busyRef = useRef(false);

  useEffect(() => {
    if (!ShareReceiver) return undefined;
    let stopped = false;

    const checkSharedImage = async () => {
      if (busyRef.current || stopped) return;
      busyRef.current = true;
      try {
        const pending = await ShareReceiver.getPendingShare();
        if (!pending || !pending.base64) return;
        await ShareReceiver.clearPendingShare();
        if (!localStorage.getItem('token')) {
          notify('Sign in to RupeeRise first, then share the screenshot again.', 'warning');
          return;
        }
        const file = base64ToFile(pending.base64, pending.name || 'upi-screenshot.png', pending.mime || 'image/png');
        notify('Reading the UPI screenshot...', 'info');
        const { data } = await uploadUpiScreenshotFile(file);
        if (data.recorded) {
          notify(`Expense recorded: ${data.message}`, 'success');
          window.dispatchEvent(new Event('rupeerise:expenses-changed'));
          navigate('/expenses');
        } else if (data.duplicate) {
          notify(data.message || 'This payment is already recorded.', 'info');
        } else {
          notify(data.message || 'Could not record this screenshot.', 'warning');
        }
      } catch (err) {
        console.warn('Shared screenshot handling failed:', err);
      } finally {
        busyRef.current = false;
      }
    };

    checkSharedImage();
    const timer = setInterval(checkSharedImage, 2500);
    const onVisible = () => { if (document.visibilityState === 'visible') checkSharedImage(); };
    document.addEventListener('visibilitychange', onVisible);
    document.addEventListener('resume', checkSharedImage);
    window.addEventListener('focus', checkSharedImage);

    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      document.removeEventListener('resume', checkSharedImage);
      window.removeEventListener('focus', checkSharedImage);
    };
  }, [navigate]);

  return null;
}
