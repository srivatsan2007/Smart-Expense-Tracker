package com.rupeerise.app;

import android.Manifest;
import android.database.Cursor;
import android.net.Uri;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

// Reads bank SMS messages from the phone inbox. Only used when the user taps "Sync bank SMS now".
@CapacitorPlugin(
    name = "SmsReader",
    permissions = {
        @Permission(alias = "sms", strings = { Manifest.permission.READ_SMS })
    }
)
public class SmsReaderPlugin extends Plugin {

    @PluginMethod
    public void requestSmsPermission(PluginCall call) {
        if (getPermissionState("sms") == PermissionState.GRANTED) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("sms", call, "smsPermCallback");
    }

    @PermissionCallback
    private void smsPermCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", getPermissionState("sms") == PermissionState.GRANTED);
        call.resolve(ret);
    }

    @PluginMethod
    public void readInbox(PluginCall call) {
        if (getPermissionState("sms") != PermissionState.GRANTED) {
            call.reject("SMS permission is not allowed");
            return;
        }
        int sinceDays = call.getInt("sinceDays", 30);
        long minDate = System.currentTimeMillis() - ((long) sinceDays * 24L * 60L * 60L * 1000L);
        JSArray messages = new JSArray();
        Cursor cursor = null;
        try {
            Uri uri = Uri.parse("content://sms/inbox");
            String[] projection = new String[] { "_id", "address", "body", "date" };
            cursor = getContext().getContentResolver().query(
                uri,
                projection,
                "date >= ?",
                new String[] { String.valueOf(minDate) },
                "date DESC LIMIT 500"
            );
            if (cursor != null) {
                int idxAddress = cursor.getColumnIndex("address");
                int idxBody = cursor.getColumnIndex("body");
                int idxDate = cursor.getColumnIndex("date");
                while (cursor.moveToNext() && messages.length() < 500) {
                    String body = idxBody >= 0 ? cursor.getString(idxBody) : "";
                    if (body == null || body.trim().isEmpty()) continue;
                    JSObject msg = new JSObject();
                    msg.put("body", body);
                    msg.put("sender", idxAddress >= 0 ? cursor.getString(idxAddress) : "");
                    msg.put("date", idxDate >= 0 ? cursor.getLong(idxDate) : System.currentTimeMillis());
                    messages.put(msg);
                }
            }
            JSObject ret = new JSObject();
            ret.put("messages", messages);
            call.resolve(ret);
        } catch (SecurityException e) {
            call.reject("SMS permission is not allowed");
        } catch (Exception e) {
            call.reject("Could not read SMS messages: " + e.getMessage());
        } finally {
            if (cursor != null) cursor.close();
        }
    }
}
