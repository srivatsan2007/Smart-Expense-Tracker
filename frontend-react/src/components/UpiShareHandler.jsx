import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { notify } from './Toast.jsx';
import { uploadUpiScreenshotFile, uploadUpiReceiptText, base64ToFile } from '../utils/upiScreenshotImport.js';

// Handles a receipt shared to RupeeRise from another app (e.g. a UPI payment screenshot or receipt text).
// The Android app puts the shared item in the ShareReceiver plugin.
const ShareReceiver = Capacitor.isNativePlatform() ? registerPlugin('ShareReceiver') : null;

export default function UpiShareHandler() {
  const navigate = useNavigate();
  const busyRef = useRef(false);

  useEffect(() => {
    if (!ShareReceiver) return undefined;
    let stopped = false;

    const handleResult = (data) => {
      if (data.recorded) {
        notify(`Expense recorded: ${data.message}`, 'success');
        window.dispatchEvent(new Event('rupeerise:expenses-changed'));
        navigate('/expenses');
      } else if (data.needsConfirmation) {
        try {
          sessionStorage.setItem('rr_pending_ocr_confirm', JSON.stringify(data));
        } catch { /* ignore storage errors */ }
        notify(data.message || 'Please confirm the payment details before saving.', 'warning');
        window.dispatchEvent(new Event('rupeerise:ocr-confirm'));
        navigate('/expenses');
      } else if (data.duplicate) {
        notify(data.message || 'Transaction already recorded.', 'info');
        navigate('/expenses');
      } else {
        notify(data.message || 'Could not record this receipt.', 'warning');
      }
    };

    const checkSharedItem = async () => {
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
        const mime = String(pending.mime || 'image/png');
        let data;
        if (mime.startsWith('text/')) {
          const binary = atob(pending.base64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
          const text = new TextDecoder().decode(bytes);
          notify('Reading the shared UPI receipt...', 'info');
          ({ data } = await uploadUpiReceiptText(text));
        } else {
          const file = base64ToFile(pending.base64, pending.name || 'upi-screenshot.png', mime);
          notify('Reading the UPI screenshot...', 'info');
          ({ data } = await uploadUpiScreenshotFile(file));
        }
        handleResult(data);
      } catch (err) {
        console.warn('Shared receipt handling failed:', err);
      } finally {
        busyRef.current = false;
      }
    };

    checkSharedItem();
    const timer = setInterval(checkSharedItem, 2500);
    const onVisible = () => { if (document.visibilityState === 'visible') checkSharedItem(); };
    document.addEventListener('visibilitychange', onVisible);
    document.addEventListener('resume', checkSharedItem);
    window.addEventListener('focus', checkSharedItem);

    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      document.removeEventListener('resume', checkSharedItem);
      window.removeEventListener('focus', checkSharedItem);
    };
  }, [navigate]);

  return null;
}
