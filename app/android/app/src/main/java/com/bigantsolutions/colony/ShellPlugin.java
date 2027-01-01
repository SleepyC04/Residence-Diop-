package com.bigantsolutions.colony;

import android.content.Context;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Colony's screens say here that they have started (see MainActivity.leaveBrokenUpdate). */
@CapacitorPlugin(name = "Shell")
public class ShellPlugin extends Plugin {

    static final String PREFS = "ColonyShell";
    static final String STARTS = "starts";

    @PluginMethod
    public void ready(PluginCall call) {
        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putInt(STARTS, 0).apply();
        call.resolve();
    }
}
