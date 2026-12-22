package com.rupeerise.app;

import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;

import com.getcapacitor.BridgeActivity;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

public class MainActivity extends BridgeActivity {

    private static final int MAX_SHARED_BYTES = 12 * 1024 * 1024; // 12 MB

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ShareReceiverPlugin.class);
        registerPlugin(FileSaverPlugin.class);
        super.onCreate(savedInstanceState);
        handleShareIntent(getIntent());
    }

    @Override
    public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleShareIntent(intent);
    }

    // When another app shares a receipt to RupeeRise, keep it for JavaScript to upload.
    // Accepts images (any image type) and plain text receipt details.
    private void handleShareIntent(Intent intent) {
        try {
            if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
            String type = intent.getType();
            if (type == null) return;

            // Some UPI apps share the receipt details as plain text.
            if (type.startsWith("text/")) {
                CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
                if (text == null || text.length() == 0) return;
                byte[] textBytes = text.toString().getBytes(StandardCharsets.UTF_8);
                if (textBytes.length > MAX_SHARED_BYTES) return;
                saveShare(Base64.encodeToString(textBytes, Base64.NO_WRAP), "text/plain", "shared-receipt.txt");
                return;
            }

            if (!type.startsWith("image/")) return;

            Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (uri == null && intent.getClipData() != null && intent.getClipData().getItemCount() > 0) {
                uri = intent.getClipData().getItemAt(0).getUri();
            }
            if (uri == null) return;

            InputStream in = getContentResolver().openInputStream(uri);
            if (in == null) return;
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int total = 0;
            int n;
            while ((n = in.read(buf)) != -1) {
                total += n;
                if (total > MAX_SHARED_BYTES) {
                    in.close();
                    out.close();
                    return;
                }
                out.write(buf, 0, n);
            }
            in.close();
            out.close();

            byte[] bytes = out.toByteArray();
            // Some apps send a generic "image/*" type. Use the file's own type or its bytes.
            String mime = type;
            String resolved = getContentResolver().getType(uri);
            if (resolved != null && resolved.startsWith("image/") && !resolved.equals("image/*")) {
                mime = resolved;
            }
            if (mime.equals("image/*")) {
                String sniffed = sniffImageMime(bytes);
                if (sniffed != null) mime = sniffed;
            }

            String base64 = Base64.encodeToString(bytes, Base64.NO_WRAP);
            saveShare(base64, mime, "shared-screenshot." + extensionFor(mime));
        } catch (Exception ignored) {
            // A bad share must never crash the app
        }
    }

    private void saveShare(String base64, String mime, String name) {
        SharedPreferences prefs = getSharedPreferences("rr_pending_share", MODE_PRIVATE);
        prefs.edit()
            .putString("base64", base64)
            .putString("mime", mime)
            .putString("name", name)
            .putLong("timestamp", System.currentTimeMillis())
            .apply();
    }

    // Reads the image type from the first bytes of the file.
    private String sniffImageMime(byte[] b) {
        if (b == null || b.length < 4) return null;
        if ((b[0] & 0xff) == 0xff && (b[1] & 0xff) == 0xd8 && (b[2] & 0xff) == 0xff) return "image/jpeg";
        if (b.length >= 8 && (b[0] & 0xff) == 0x89 && b[1] == 'P' && b[2] == 'N' && b[3] == 'G') return "image/png";
        if (b.length >= 12 && b[0] == 'R' && b[1] == 'I' && b[2] == 'F' && b[3] == 'F'
            && b[8] == 'W' && b[9] == 'E' && b[10] == 'B' && b[11] == 'P') return "image/webp";
        if (b.length >= 6 && b[0] == 'G' && b[1] == 'I' && b[2] == 'F') return "image/gif";
        if (b.length >= 2 && b[0] == 'B' && b[1] == 'M') return "image/bmp";
        return null;
    }

    private String extensionFor(String mime) {
        if (mime.contains("png")) return "png";
        if (mime.contains("webp")) return "webp";
        if (mime.contains("gif")) return "gif";
        if (mime.contains("bmp")) return "bmp";
        return "jpg";
    }
}
