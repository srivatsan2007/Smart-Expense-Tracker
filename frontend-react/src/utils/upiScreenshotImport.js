import { getFreshToken } from '../hooks/useAuth.js';

// Sends a UPI payment screenshot image to the backend.
// The backend reads the amount, payee and date with OCR and saves the expense.
export async function uploadUpiScreenshotFile(file) {
  const token = await getFreshToken();
  if (!token) {
    return { ok: false, data: { message: 'Please sign in first.' } };
  }
  const formData = new FormData();
  formData.append('receipt', file, file.name || 'upi-screenshot.png');
  try {
    const res = await fetch('/api/ocr/upi-screenshot', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: formData,
    });
    let data = {};
    try {
      data = await res.json();
    } catch {
      data = { message: 'Unexpected server reply.' };
    }
    return { ok: res.ok, data };
  } catch {
    return { ok: false, data: { message: 'Network error. Check your server connection.' } };
  }
}

// Sends UPI receipt text shared from another app (for example a UPI app's text share).
export async function uploadUpiReceiptText(text) {
  const token = await getFreshToken();
  if (!token) {
    return { ok: false, data: { message: 'Please sign in first.' } };
  }
  try {
    const res = await fetch('/api/ocr/upi-text', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    let data = {};
    try {
      data = await res.json();
    } catch {
      data = { message: 'Unexpected server reply.' };
    }
    return { ok: res.ok, data };
  } catch {
    return { ok: false, data: { message: 'Network error. Check your server connection.' } };
  }
}

export function base64ToFile(base64, name = 'upi-screenshot.png', mime = 'image/png') {
  const clean = String(base64 || '').replace(/^data:[^;]+;base64,/, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new File([bytes], name, { type: mime || 'image/png' });
}
