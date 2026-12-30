package app.klartext;

import android.util.Base64;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** NVIDIA, Z.AI y Cloudflare rechazan peticiones hechas desde un navegador (CORS); desde aquí sí funcionan. */
class HttpBridge {
    private static final List<String> HOSTS = Arrays.asList("integrate.api.nvidia.com", "api.z.ai", "api.cloudflare.com");
    private final SpeechEngine.Sink sink;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final Map<Integer, HttpURLConnection> open = new ConcurrentHashMap<>();

    HttpBridge(SpeechEngine.Sink s) { sink = s; }

    void abort(int id) { HttpURLConnection c = open.remove(id); if (c != null) pool.execute(c::disconnect); }

    void post(int id, String json) {
        pool.execute(() -> {
            HttpURLConnection c = null;
            try {
                JSONObject o = new JSONObject(json);
                URL u = new URL(o.getString("url"));
                if (!"https".equals(u.getProtocol()) || !HOSTS.contains(u.getHost())) throw new IOException("host");
                c = (HttpURLConnection) u.openConnection();
                open.put(id, c);
                c.setConnectTimeout(10000); c.setReadTimeout(45000);
                c.setInstanceFollowRedirects(false);
                c.setRequestMethod("POST"); c.setDoOutput(true);
                JSONObject h = o.getJSONObject("headers");
                for (Iterator<String> k = h.keys(); k.hasNext(); ) { String n = k.next(); c.setRequestProperty(n, h.getString(n)); }
                c.getOutputStream().write(o.getString("body").getBytes(StandardCharsets.UTF_8));
                int status = c.getResponseCode();
                sink.send(new JSONObject().put("type", "http").put("id", id).put("status", status));
                InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                byte[] b = new byte[8192];
                for (int n; in != null && (n = in.read(b)) >= 0; )
                    sink.send(new JSONObject().put("type", "http").put("id", id).put("data", Base64.encodeToString(b, 0, n, Base64.NO_WRAP)));
                sink.send(new JSONObject().put("type", "http").put("id", id).put("end", true));
            } catch (IOException | JSONException | RuntimeException e) {
                try { sink.send(new JSONObject().put("type", "http").put("id", id).put("error", String.valueOf(e.getMessage()))); } catch (JSONException ignored) { }
            } finally { open.remove(id); if (c != null) c.disconnect(); }
        });
    }
}
