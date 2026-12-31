package app.lodge.pathseeker;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Свой модуль связи с Ложей (служба в фоне, Wi-Fi) — до запуска экранов.
        registerPlugin(LodgeLinkPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
