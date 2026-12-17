package com.rupeerise.app;

import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;

import com.getcapacitor.BridgeActivity;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;

public class MainActivity extends BridgeActivity {

    private static final int MAX_SHARED_BYTES = 12 * 1024 * 1024; // 12 MB

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ShareReceiverPlugin.class);
        registerPlugin(SmsReaderPlugin.class);
        super.onCreate(savedInstanceState);
        handleShareIntent(getIntent());
    }

    @Override
    public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleShareIntent(intent);
    }

    // When another app shares an image to RupeeRise, keep the image for JavaScript to upload.
    private void handleShareIntent(Intent intent) {
        try {
            if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
            String type = intent.getType();
            if (type == null || !type.startsWith("image/")) return;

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

            String base64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
            SharedPreferences prefs = getSharedPreferences("rr_pending_share", MODE_PRIVATE);
            prefs.edit()
                .putString("base64", base64)
                .putString("mime", type)
                .putString("name", "shared-screenshot." + (type.contains("png") ? "png" : type.contains("webp") ? "webp" : "jpg"))
                .putLong("timestamp", System.currentTimeMillis())
                .apply();
        } catch (Exception ignored) {
            // A bad share must never crash the app
        }
    }
}
