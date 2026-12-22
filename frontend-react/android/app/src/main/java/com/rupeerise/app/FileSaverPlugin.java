package com.rupeerise.app;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

// Saves downloaded PDFs, CSVs, Excel files, and receipts directly to the device Downloads/RupeeRise folder.
@CapacitorPlugin(name = "FileSaver")
public class FileSaverPlugin extends Plugin {

    @PluginMethod
    public void saveToDownloads(PluginCall call) {
        String base64 = call.getString("base64");
        String filename = call.getString("filename", "RupeeRise_Statement.pdf");
        String mimeType = call.getString("mimeType", "application/pdf");

        if (base64 == null || base64.isEmpty()) {
            call.reject("No file data provided.");
            return;
        }

        // Sanitize filename to prevent path traversal
        String safeName = new File(filename).getName().replaceAll("[^A-Za-z0-9._-]", "_");
        if (safeName.isEmpty()) safeName = "RupeeRise_Statement.pdf";

        try {
            String clean = base64.contains(",") ? base64.substring(base64.indexOf(",") + 1) : base64;
            byte[] bytes = Base64.decode(clean, Base64.DEFAULT);

            String displayPath = "Downloads/RupeeRise/" + safeName;
            String savedUri = "";

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = getContext().getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                values.put(MediaStore.Downloads.MIME_TYPE, mimeType);
                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/RupeeRise");
                values.put(MediaStore.Downloads.IS_PENDING, 1);

                Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri == null) {
                    call.reject("Could not create file in Downloads.");
                    return;
                }
                try (OutputStream out = resolver.openOutputStream(uri)) {
                    if (out == null) {
                        call.reject("Could not open Downloads stream.");
                        return;
                    }
                    out.write(bytes);
                    out.flush();
                }
                values.clear();
                values.put(MediaStore.Downloads.IS_PENDING, 0);
                resolver.update(uri, values, null, null);
                savedUri = uri.toString();
            } else {
                File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "RupeeRise");
                if (!dir.exists() && !dir.mkdirs()) {
                    call.reject("Could not create Downloads/RupeeRise folder.");
                    return;
                }
                File target = new File(dir, safeName);
                try (FileOutputStream fos = new FileOutputStream(target)) {
                    fos.write(bytes);
                    fos.flush();
                }
                savedUri = Uri.fromFile(target).toString();
            }

            JSObject ret = new JSObject();
            ret.put("saved", true);
            ret.put("filename", safeName);
            ret.put("path", displayPath);
            ret.put("uri", savedUri);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to save file: " + e.getMessage());
        }
    }
}
