package app.klartext;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Insets;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Base64;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public class MainActivity extends Activity {
    // Dominio reservado por Google para contenido local de apps: nunca sale a internet.
    private static final String HOST = "appassets.androidplatform.net", HOME = "https://" + HOST + "/index.html";
    private static MainActivity self;

    private Web web;
    private SpeechEngine speech; private PhoneVoice voice; private HttpBridge http;
    private String pendingImport;
    private int permRequest;

    /** Durante la llamada el WebView no se entera de que la pantalla se apagó: así el audio y el código siguen a ritmo normal. */
    @SuppressLint("ViewConstructor")
    private static class Web extends WebView {
        boolean keepAwake; private int real = View.VISIBLE;
        Web(Context c) { super(c); }
        @Override protected void onWindowVisibilityChanged(int v) { real = v; super.onWindowVisibilityChanged(keepAwake ? View.VISIBLE : v); }
        void setKeepAwake(boolean on) { keepAwake = on; super.onWindowVisibilityChanged(on ? View.VISIBLE : real); }
    }

    static void action(String a) {
        MainActivity m = self;
        if (m != null) try { m.send(new JSONObject().put("type", "action").put("a", a)); } catch (JSONException ignored) { }
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        self = this;
        speech = new SpeechEngine(getApplicationContext(), this::send);
        voice = new PhoneVoice(getApplicationContext(), this::send);
        http = new HttpBridge(this::send);

        web = new Web(this);
        web.setBackgroundColor(getColor(R.color.bg));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false); s.setAllowContentAccess(false);
        s.setTextZoom(100);
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true);
        web.addJavascriptInterface(new Bridge(), "KlartextNative");
        web.setWebViewClient(new Client());

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.bg));
        root.addView(web);
        // Android 15+ dibuja bajo las barras del sistema: se deja su hueco (y el del teclado).
        if (Build.VERSION.SDK_INT >= 30) root.setOnApplyWindowInsetsListener((v, in) -> {
            Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            if (Build.VERSION.SDK_INT >= 35) { v.setPadding(i.left, i.top, i.right, i.bottom); return WindowInsets.CONSUMED; }
            return v.onApplyWindowInsets(in);
        });
        setContentView(root);
        setVolumeControlStream(AudioManager.STREAM_MUSIC);

        // Entra una llamada de teléfono: la lección se pausa sola.
        if (Build.VERSION.SDK_INT >= 31) getSystemService(AudioManager.class).addOnModeChangedListener(getMainExecutor(), modeListener());
        if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        takeIntent(getIntent());
        web.loadUrl(HOME);
    }

    private Object mode;
    private AudioManager.OnModeChangedListener modeListener() {
        AudioManager.OnModeChangedListener l = m -> { if (CallService.running && (m == AudioManager.MODE_IN_CALL || m == AudioManager.MODE_RINGTONE)) action("interrupt"); };
        mode = l; return l;
    }

    private void takeIntent(Intent i) {
        Uri u = i == null ? null : i.getData();
        if (u != null && "klartext".equals(u.getScheme()) && u.getEncodedFragment() != null) {
            pendingImport = u.getEncodedFragment();
            i.setData(null);
        }
    }
    @Override protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        takeIntent(i);
        if (pendingImport != null) event("import");
    }
    @Override protected void onStop() { super.onStop(); event("background"); }
    @Override protected void onResume() { super.onResume(); event("resume"); }
    @Override protected void onDestroy() {
        if (self == this) self = null;
        if (Build.VERSION.SDK_INT >= 31 && mode != null) getSystemService(AudioManager.class).removeOnModeChangedListener((AudioManager.OnModeChangedListener) mode);
        CallService.stop(this);
        speech.abort(); voice.shutdown();
        ((FrameLayout) web.getParent()).removeView(web); web.destroy(); web = null;
        super.onDestroy();
    }
    @SuppressWarnings("deprecation") @Override public void onBackPressed() { back(); }
    private void back() { web.evaluateJavascript("!!(window.__klBack && window.__klBack())", r -> { if (!"true".equals(r)) moveTaskToBack(true); }); }

    private void event(String type) { try { send(new JSONObject().put("type", type)); } catch (JSONException ignored) { } }
    private void send(JSONObject o) { runOnUiThread(() -> { if (web != null) web.evaluateJavascript("window.__kl&&window.__kl(" + o + ")", null); }); }

    private boolean has(String p) { return checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED; }
    @Override public void onRequestPermissionsResult(int code, String[] p, int[] r) { sendPerm(code); }
    private void sendPerm(int id) { try { send(new JSONObject().put("type", "perm").put("id", id).put("mic", has(Manifest.permission.RECORD_AUDIO))); } catch (JSONException ignored) { } }

    private class Client extends WebViewClient {
        private final Map<String, String> types = new HashMap<>();
        Client() {
            types.put("html", "text/html"); types.put("js", "text/javascript"); types.put("mjs", "text/javascript"); types.put("css", "text/css");
            types.put("svg", "image/svg+xml"); types.put("png", "image/png");
        }
        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (!HOST.equals(u.getHost())) return null;
            String path = u.getPath() == null ? "" : u.getPath();
            String t = types.get(path.substring(path.lastIndexOf('.') + 1));
            try {
                if (t == null || path.contains("..")) throw new IOException();
                return new WebResourceResponse(t, t.startsWith("image/png") ? null : "utf-8", getAssets().open("www" + path));
            } catch (IOException e) {
                return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<>(), new ByteArrayInputStream(new byte[0]));
            }
        }
        // Solo se navega dentro de la app; cualquier otro enlace va al navegador.
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            if (HOST.equals(r.getUrl().getHost())) return false;
            browse(r.getUrl()); return true;
        }
        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { recreate(); return true; }
    }
    private void browse(Uri u) {
        if (!"https".equals(u.getScheme())) return;
        try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (ActivityNotFoundException ignored) { }
    }

    /** Lo que la interfaz (js/native.js) puede pedir a Android. */
    private class Bridge {
        @JavascriptInterface public void permissions(int id) {
            runOnUiThread(() -> {
                List<String> l = new ArrayList<>();
                if (!has(Manifest.permission.RECORD_AUDIO)) l.add(Manifest.permission.RECORD_AUDIO);
                if (Build.VERSION.SDK_INT >= 33 && !has(Manifest.permission.POST_NOTIFICATIONS) && permRequest == 0) l.add(Manifest.permission.POST_NOTIFICATIONS);
                permRequest = id;
                if (l.isEmpty()) sendPerm(id); else requestPermissions(l.toArray(new String[0]), id);
            });
        }
        @JavascriptInterface public void listen(int id, int silenceMs, int endMs, boolean canTranscribe) { runOnUiThread(() -> speech.listen(id, silenceMs, endMs, canTranscribe)); }
        @JavascriptInterface public void stopListen() { runOnUiThread(() -> speech.stop()); }
        @JavascriptInterface public void abortListen() { runOnUiThread(() -> speech.abort()); }
        @JavascriptInterface public void recognizerMissed() { runOnUiThread(() -> speech.missed()); }

        @JavascriptInterface public void startCall(String title) {
            runOnUiThread(() -> {
                if (web == null) return;
                web.setKeepAwake(true);
                try { CallService.start(MainActivity.this, title); } catch (RuntimeException e) { android.util.Log.e("Klartext", "startCall", e); }
            });
        }
        @JavascriptInterface public void callState(String text, boolean paused) { runOnUiThread(() -> CallService.update(MainActivity.this, text, paused)); }
        @JavascriptInterface public void endCall() { runOnUiThread(() -> { CallService.stop(MainActivity.this); if (web != null) web.setKeepAwake(false); }); }

        @JavascriptInterface public void say(int id, String text, int v, float pitch, float rate, float vol) { runOnUiThread(() -> voice.say(id, text, v, pitch, rate, vol)); }
        @JavascriptInterface public void stopSay() { runOnUiThread(() -> voice.stop()); }

        @JavascriptInterface public void http(int id, String json) { http.post(id, json); }
        @JavascriptInterface public void httpAbort(int id) { http.abort(id); }

        @JavascriptInterface public String takeImport() { String d = pendingImport; pendingImport = null; return d == null ? "" : d; }
        @JavascriptInterface public void browse(String url) { runOnUiThread(() -> MainActivity.this.browse(Uri.parse(url))); }
        @JavascriptInterface public void copy(String text) { runOnUiThread(() -> getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("Klartext", text))); }

        /** Algunos fabricantes cierran apps en segundo plano aunque estén en llamada: esto lo evita. */
        @JavascriptInterface public boolean batteryOk() { return getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(getPackageName()); }
        @SuppressLint("BatteryLife")
        @JavascriptInterface public void askBattery() {
            runOnUiThread(() -> { try { startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName()))); } catch (ActivityNotFoundException ignored) { } });
        }

        // Solo en la compilación de prueba.
        @JavascriptInterface public void debugAudio(String b64) { if (BuildConfig.DEBUG) speech.debugPcm = b64.isEmpty() ? null : Base64.decode(b64, Base64.DEFAULT); }
        @JavascriptInterface public String debugInfo() { return BuildConfig.DEBUG ? speech.debugInfo + " service=" + CallService.running : ""; }
    }
}
