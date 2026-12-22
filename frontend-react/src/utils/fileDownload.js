import { Capacitor, registerPlugin } from '@capacitor/core';
import { notify } from '../components/Toast.jsx';

const FileSaver = Capacitor.isNativePlatform() ? registerPlugin('FileSaver') : null;

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read file data.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Saves a Blob cleanly on both Android (into Downloads/RupeeRise/<filename> via native MediaStore)
 * and web browsers (standard Downloads folder), and notifies the user exactly where it went.
 */
export async function saveBlobFile(blob, filename, mimeType = 'application/pdf') {
  const safeName = String(filename || 'RupeeRise_Statement.pdf');

  if (FileSaver) {
    try {
      const base64 = await blobToBase64(blob);
      const res = await FileSaver.saveToDownloads({
        base64,
        filename: safeName,
        mimeType: mimeType || blob.type || 'application/octet-stream',
      });
      const where = res?.path || `Downloads/RupeeRise/${safeName}`;
      notify(`Saved to File Manager → ${where}`, 'success');
      return { savedTo: where, native: true };
    } catch (err) {
      console.warn('Native FileSaver failed, falling back to browser download:', err);
    }
  }

  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => window.URL.revokeObjectURL(url), 10000);
  notify(`Downloaded "${safeName}" to your Downloads folder.`, 'success');
  return { savedTo: `Downloads/${safeName}`, native: false };
}

/**
 * Saves a jsPDF document on both Android (Downloads/RupeeRise/) and web browsers.
 */
export async function saveJsPdf(doc, filename) {
  const safeName = String(filename || 'RupeeRise_Statement.pdf');
  const blob = doc.output('blob');
  return saveBlobFile(blob, safeName, 'application/pdf');
}
