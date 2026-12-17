package app.guuu.android;

import android.net.Uri;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebView;
import java.io.File;
import java.io.FileOutputStream;
import java.io.DataInputStream;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.security.KeyStore;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONArray;
import org.json.JSONObject;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Outer protection for the already encrypted owner catalogue. No password operation. */
final class Profiles {
    private static final String ALIAS = "guuu.owner.profiles.v1";
    private static final ExecutorService IO = Executors.newSingleThreadExecutor();
    private WebMessagePort port;
    private boolean busy;
    private java.util.function.Consumer<Boolean> completion;

    void flush(java.util.function.Consumer<Boolean> after) {
        if (completion != null) return;
        if (port == null) { after.accept(true); return; }
        WebMessagePort channel = port;
        completion = after;
        try { channel.postMessage(new WebMessage("flush")); }
        catch (RuntimeException unavailable) { finish(channel,false); }
    }

    private void finish(WebMessagePort channel, boolean success) {
        if (channel != port || completion == null) return;
        java.util.function.Consumer<Boolean> after = completion;
        completion = null;
        after.accept(success);
    }

    void close() {
        if (port != null) port.close();
        port = null;
        completion = null;
        busy = false;
    }

    void attach(WebView view, String origin) {
        close();
        File file = new File(view.getContext().getNoBackupFilesDir(), ALIAS);
        String root = origin + "/portable/";
        WebMessagePort[] pair = view.createWebMessageChannel();
        port = pair[0];
        port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort channel, WebMessage message) {
                String raw = message.getData();
                if (channel != port || !root.equals(view.getUrl()) ||
                    raw == null || raw.length() > 1120000) return;
                if ("flushed".equals(raw) || "failed".equals(raw)) {
                    finish(channel,"flushed".equals(raw));
                    return;
                }
                if (busy) return;
                busy = true;
                IO.execute(() -> {
                    JSONObject reply = new JSONObject();
                    try {
                        JSONObject request = new JSONObject(raw);
                        reply.put("id", request.getLong("id"));
                        reply.put("value", process(file,request));
                    } catch (Exception ignored) { /* fail closed without diagnostics */ }
                    view.post(() -> {
                        if (port != channel) return;
                        busy = false;
                        if (root.equals(view.getUrl())) channel.postMessage(new WebMessage(reply.toString()));
                    });
                });
            }
        });
        view.postWebMessage(new WebMessage("guuu-profiles",new WebMessagePort[]{pair[1]}),Uri.parse(origin));
    }

    private static SecretKey key(boolean create) throws Exception {
        KeyStore keys = KeyStore.getInstance("AndroidKeyStore");
        keys.load(null);
        if (!create || keys.containsAlias(ALIAS)) return (SecretKey)keys.getKey(ALIAS,null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());
        return generator.generateKey();
    }

    private static Object process(File file,JSONObject request) throws Exception {
        AtomicFile storage = new AtomicFile(file);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        String op = request.getString("op");
        if ("readProfiles".equals(op)) {
            // openRead recovers an interrupted atomic replacement before we
            // examine the file. A missing base alone does not mean first use.
            byte[] input;
            try (FileInputStream source = storage.openRead()) {
                long size = source.getChannel().size();
                if (size > 560028 || size < 28) throw new IllegalArgumentException();
                input = new byte[(int)size];
                new DataInputStream(source).readFully(input);
            } catch (FileNotFoundException absent) {
                if (file.exists() || new File(file.getPath()+".bak").exists()) throw absent;
                return new JSONArray();
            }
            cipher.init(Cipher.DECRYPT_MODE,key(false),new GCMParameterSpec(128,input,0,12));
            cipher.updateAAD(ALIAS.getBytes(UTF_8));
            return new JSONArray(new String(cipher.doFinal(input,12,input.length-12),UTF_8));
        }
        if (!"writeProfiles".equals(op)) throw new IllegalArgumentException();
        JSONObject change = request.getJSONObject("data");
        JSONArray current = (JSONArray)process(file,new JSONObject().put("op","readProfiles"));
        if (!current.toString().equals(change.getJSONArray("previous").toString()))
            throw new IllegalStateException();
        JSONArray rows = change.getJSONArray("next");
        if (rows.length() > 32) throw new IllegalArgumentException();
        for (int i=0;i<rows.length();i++) {
            JSONObject row = rows.getJSONObject(i);
            String body = row.getString("ciphertext");
            if (row.length()!=7 || row.getInt("version")!=1 ||
                !row.getString("id").matches("[a-f0-9]{64}") ||
                !row.getString("generation").matches("[a-f0-9]{64}") ||
                !row.getString("salt").matches("[a-f0-9]{32}") ||
                !Boolean.FALSE.equals(row.get("auto")) || !(row.get("suspended") instanceof Boolean) ||
                body.length()%2!=0 || !body.matches("[a-f0-9]{60,16384}")) throw new IllegalArgumentException();
        }
        cipher.init(Cipher.ENCRYPT_MODE,key(!file.exists()));
        cipher.updateAAD(ALIAS.getBytes(UTF_8));
        byte[] encrypted = cipher.doFinal(rows.toString().getBytes(UTF_8));
        if (cipher.getIV().length != 12) throw new IllegalArgumentException();
        FileOutputStream stream = storage.startWrite();
        try {
            stream.write(cipher.getIV());
            stream.write(encrypted);
            storage.finishWrite(stream);
        } catch (Exception error) {
            storage.failWrite(stream);
            throw error;
        }
        return true;
    }
}
