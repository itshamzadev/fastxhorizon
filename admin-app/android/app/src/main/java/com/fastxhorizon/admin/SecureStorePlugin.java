package com.fastxhorizon.admin;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Small values encrypted with AES-GCM. The key never leaves the Android Keystore. */
@CapacitorPlugin(name = "SecureStore")
public class SecureStorePlugin extends Plugin {

    private static final String ALIAS = "fxh_secure_store";
    private static final int IV_BYTES = 12;

    private SharedPreferences preferences() {
        return getContext().getSharedPreferences("secure_store", Context.MODE_PRIVATE);
    }

    private static synchronized SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        SecretKey existing = (SecretKey) store.getKey(ALIAS, null);
        if (existing != null) return existing;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(
            new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        );
        return generator.generateKey();
    }

    @PluginMethod
    public void set(PluginCall call) {
        String name = call.getString("key");
        String value = call.getString("value");
        if (name == null || value == null) {
            call.reject("key and value are required");
            return;
        }
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key());
            byte[] encrypted = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
            byte[] all = new byte[IV_BYTES + encrypted.length];
            System.arraycopy(cipher.getIV(), 0, all, 0, IV_BYTES);
            System.arraycopy(encrypted, 0, all, IV_BYTES, encrypted.length);
            // commit, not apply: a rotated token must be on disk before the app goes on.
            if (preferences().edit().putString(name, Base64.encodeToString(all, Base64.NO_WRAP)).commit()) call.resolve();
            else call.reject("The value could not be saved");
        } catch (Exception error) {
            call.reject("The value could not be saved", error);
        }
    }

    @PluginMethod
    public void get(PluginCall call) {
        String name = call.getString("key");
        String saved = name == null ? null : preferences().getString(name, null);
        JSObject result = new JSObject();
        if (saved != null) {
            try {
                byte[] all = Base64.decode(saved, Base64.NO_WRAP);
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, all, 0, IV_BYTES));
                result.put("value", new String(cipher.doFinal(all, IV_BYTES, all.length - IV_BYTES), StandardCharsets.UTF_8));
            } catch (GeneralSecurityException | IllegalArgumentException error) {
                // Unreadable with this phone's key: same as not saved.
                preferences().edit().remove(name).apply();
            } catch (Exception error) {
                call.reject("The value could not be read", error);
                return;
            }
        }
        call.resolve(result);
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String name = call.getString("key");
        if (name != null) preferences().edit().remove(name).commit();
        call.resolve();
    }
}
