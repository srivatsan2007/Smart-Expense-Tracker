package com.rupeerise.app;

import android.content.Context;
import android.content.SharedPreferences;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// Gives JavaScript the image that another app shared to RupeeRise (e.g. a UPI screenshot).
@CapacitorPlugin(name = "ShareReceiver")
public class ShareReceiverPlugin extends Plugin {

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences("rr_pending_share", Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void getPendingShare(PluginCall call) {
        SharedPreferences p = prefs();
        String base64 = p.getString("base64", null);
        if (base64 == null || base64.isEmpty()) {
            call.resolve(new JSObject());
            return;
        }
        JSObject ret = new JSObject();
        ret.put("base64", base64);
        ret.put("mime", p.getString("mime", "image/png"));
        ret.put("name", p.getString("name", "upi-screenshot.png"));
        call.resolve(ret);
    }

    @PluginMethod
    public void clearPendingShare(PluginCall call) {
        prefs().edit().clear().apply();
        call.resolve();
    }
}
