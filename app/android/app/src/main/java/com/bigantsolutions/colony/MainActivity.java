package com.bigantsolutions.colony;

import android.content.SharedPreferences;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /** Openings in a row without an answer from Colony's screens before going back to the ones inside the app. */
    private static final int MAX_FAILED_STARTS = 3;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(ShellPlugin.class);
        leaveBrokenUpdate();
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    /**
     * "Actualiser" downloads new screens into the app's storage (natUpdate in index.html). Colony calls Shell.ready() a
     * few seconds after each start. If that did not happen three times in a row, the downloaded screens are broken: the
     * app opens the ones it was installed with. Nothing of the business's data is touched.
     */
    private void leaveBrokenUpdate() {
        SharedPreferences shell = getSharedPreferences(ShellPlugin.PREFS, MODE_PRIVATE);
        int failed = shell.getInt(ShellPlugin.STARTS, 0);
        if (failed >= MAX_FAILED_STARTS) {
            getSharedPreferences(com.getcapacitor.plugin.WebView.WEBVIEW_PREFS_NAME, MODE_PRIVATE)
                .edit()
                .remove(com.getcapacitor.plugin.WebView.CAP_SERVER_PATH)
                .commit();
            failed = 0;
        }
        shell.edit().putInt(ShellPlugin.STARTS, failed + 1).commit();
    }
}
