package app.lodge.pathseeker;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.RouteInfo;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Base64;
import android.view.WindowManager;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResult;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.UUID;

/**
 * Связь Путеискателя с Ложей со стороны Android:
 * служба для работы в фоне, привязка соединения к Wi-Fi (а не к мобильным данным),
 * адрес телефона в сети (по нему ищется ноутбук, если его адрес сменился),
 * разрешения на уведомления и работу без ограничений по батарее.
 */
@CapacitorPlugin(name = "LodgeLink", permissions = { @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }) })
public class LodgeLinkPlugin extends Plugin {
    private ConnectivityManager.NetworkCallback wifiCallback;
    private Network wifiNetwork;
    private boolean serviceRunning;
    private OnBackPressedCallback backCallback;

    /**
     * Модуль создаётся до того, как встроенный браузер начнёт грузить экраны, — самое время дать странице
     * прямой мост к базе правил (LibraryBridge): позже добавленный мост страница увидела бы только после перезагрузки.
     */
    @Override
    public void load() {
        super.load();
        try {
            bridge.getWebView().addJavascriptInterface(new LibraryBridge(getContext()), LibraryBridge.NAME);
        } catch (Exception error) {
            android.util.Log.e("LodgeLink", "Мост базы правил не подключён", error);
        }
        // Кнопка «Назад»: решает страница — закрыть верхнее окно или спросить «Выйти?».
        try {
            backCallback = new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
                    if (hasListeners("back")) {
                        notifyListeners("back", new JSObject());
                        return;
                    }
                    // Страница ещё не слушает (грузится) — как обычно в Android.
                    setEnabled(false);
                    getActivity().getOnBackPressedDispatcher().onBackPressed();
                    setEnabled(true);
                }
            };
            getActivity().getOnBackPressedDispatcher().addCallback(getActivity(), backCallback);
        } catch (Exception error) {
            android.util.Log.e("LodgeLink", "Кнопка «Назад» не перехвачена", error);
        }
    }

    /** Выход из приложения — после «Действительно выйти?» на странице. */
    @PluginMethod
    public void exitApp(PluginCall call) {
        call.resolve();
        getActivity().runOnUiThread(() -> getActivity().finish());
    }

    /** Удерживает экран включённым (для режима «Камера карты» над столом). */
    @PluginMethod
    public void keepScreenOn(PluginCall call) {
        boolean enable = call.getBoolean("enable", false);
        Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(() -> {
                if (enable) activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }
        call.resolve();
    }

    // --- Служба связи ---

    @PluginMethod
    public void start(PluginCall call) {
        Context context = getContext();
        Intent intent = new Intent(context, LinkService.class);
        intent.putExtra(LinkService.EXTRA_TITLE, call.getString("title", "Путеискатель"));
        intent.putExtra(LinkService.EXTRA_TEXT, call.getString("text", "На связи с Ложей"));
        try {
            ContextCompat.startForegroundService(context, intent);
            serviceRunning = true;
            call.resolve();
        } catch (Exception error) {
            // Android 12+ не даёт запускать службу из фона — запустится, когда приложение откроют.
            call.reject("Служба не запустилась: " + error.getMessage());
        }
    }

    @PluginMethod
    public void update(PluginCall call) {
        if (serviceRunning) LinkService.update(getContext(), call.getString("title", "Путеискатель"), call.getString("text", ""));
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getContext().stopService(new Intent(getContext(), LinkService.class));
        serviceRunning = false;
        call.resolve();
    }

    @PluginMethod
    public void alert(PluginCall call) {
        LinkService.alert(getContext(), call.getString("title", "Путеискатель"), call.getString("text", ""));
        call.resolve();
    }

    @PluginMethod
    public void clearAlert(PluginCall call) {
        LinkService.clearAlert(getContext());
        call.resolve();
    }

    // --- Wi-Fi ---

    private ConnectivityManager connectivity() {
        return (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
    }

    /**
     * Привязать соединения приложения к Wi-Fi. Иначе, если в сети Wi-Fi нет интернета (точка доступа
     * без мобильных данных), Android отправляет их через мобильную сеть, и ноутбук недостижим.
     */
    @PluginMethod
    public void bindWifi(PluginCall call) {
        boolean enable = call.getBoolean("enable", true);
        ConnectivityManager cm = connectivity();
        if (cm == null) {
            call.reject("Нет доступа к сети");
            return;
        }
        if (!enable) {
            unbindWifi();
            call.resolve(networkState());
            return;
        }
        if (wifiCallback == null) {
            NetworkRequest request = new NetworkRequest.Builder()
                .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
                .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .build();
            wifiCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network network) {
                    wifiNetwork = network;
                    connectivity().bindProcessToNetwork(network);
                    notifyListeners("network", networkState());
                }

                @Override
                public void onLost(Network network) {
                    if (network.equals(wifiNetwork)) {
                        wifiNetwork = null;
                        connectivity().bindProcessToNetwork(null);
                        notifyListeners("network", networkState());
                    }
                }
            };
            try {
                cm.requestNetwork(request, wifiCallback);
            } catch (Exception error) {
                wifiCallback = null;
                call.reject("Привязка к Wi-Fi не удалась: " + error.getMessage());
                return;
            }
        }
        call.resolve(networkState());
    }

    private void unbindWifi() {
        ConnectivityManager cm = connectivity();
        if (cm == null) return;
        if (wifiCallback != null) {
            try {
                cm.unregisterNetworkCallback(wifiCallback);
            } catch (Exception ignored) {
                // уже снят
            }
        }
        wifiCallback = null;
        wifiNetwork = null;
        cm.bindProcessToNetwork(null);
    }

    /** Адрес телефона в Wi-Fi, длина маски и шлюз: по ним ищется ноутбук, если его адрес сменился. */
    @PluginMethod
    public void networkInfo(PluginCall call) {
        call.resolve(networkState());
    }

    private JSObject networkState() {
        JSObject result = new JSObject();
        ConnectivityManager cm = connectivity();
        Network network = wifiNetwork;
        if (cm != null && network == null) {
            for (Network candidate : cm.getAllNetworks()) {
                NetworkCapabilities caps = cm.getNetworkCapabilities(candidate);
                if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) {
                    network = candidate;
                    break;
                }
            }
        }
        result.put("wifi", network != null);
        result.put("bound", wifiNetwork != null);
        if (cm != null && network != null) {
            LinkProperties props = cm.getLinkProperties(network);
            if (props != null) {
                for (LinkAddress address : props.getLinkAddresses()) {
                    if (address.getAddress() instanceof Inet4Address) {
                        result.put("ip", address.getAddress().getHostAddress());
                        result.put("prefix", address.getPrefixLength());
                        break;
                    }
                }
                for (RouteInfo route : props.getRoutes()) {
                    if (route.isDefaultRoute() && route.getGateway() instanceof Inet4Address) {
                        result.put("gateway", route.getGateway().getHostAddress());
                        break;
                    }
                }
            }
        }
        // Телефон сам раздаёт сеть (точка доступа): для Android это не «сеть Wi-Fi», и адреса выше нет.
        // Берём адрес прямо у сетевого устройства точки доступа — по нему ищется ноутбук.
        if (!result.has("ip")) {
            InterfaceAddress own = hotspotAddress();
            if (own != null) {
                result.put("ip", own.getAddress().getHostAddress());
                result.put("prefix", (int) own.getNetworkPrefixLength());
                result.put("hotspot", true);
            }
        }
        return result;
    }

    /** Адрес телефона в сети, которую он раздаёт сам; null — точка доступа выключена. */
    private InterfaceAddress hotspotAddress() {
        try {
            for (NetworkInterface device : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                String name = device.getName() == null ? "" : device.getName().toLowerCase();
                // Только устройства Wi-Fi: у мобильной сети тоже бывают «домашние» адреса.
                boolean wifi = name.startsWith("wlan") || name.startsWith("swlan") || name.startsWith("ap") || name.startsWith("softap") || name.startsWith("wifi");
                if (!wifi || !device.isUp() || device.isLoopback()) continue;
                for (InterfaceAddress address : device.getInterfaceAddresses()) {
                    if (address.getAddress() instanceof Inet4Address && address.getAddress().isSiteLocalAddress()) return address;
                }
            }
        } catch (Exception ignored) {
            // список устройств недоступен — поиска ноутбука не будет, как и раньше
        }
        return null;
    }

    // --- Батарея и уведомления ---

    @PluginMethod
    public void battery(PluginCall call) {
        JSObject result = new JSObject();
        PowerManager power = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        result.put("unrestricted", power != null && power.isIgnoringBatteryOptimizations(getContext().getPackageName()));
        call.resolve(result);
    }

    /** Системное окно «Разрешить работу в фоне без ограничений?» — решает игрок. */
    @PluginMethod
    public void requestBattery(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception error) {
            call.reject("Окно настройки не открылось: " + error.getMessage());
        }
    }

    @PluginMethod
    public void notifications(PluginCall call) {
        call.resolve(notificationState());
    }

    @PluginMethod
    public void requestNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "notificationsAnswered");
            return;
        }
        call.resolve(notificationState());
    }

    @PermissionCallback
    private void notificationsAnswered(PluginCall call) {
        call.resolve(notificationState());
    }

    private JSObject notificationState() {
        JSObject result = new JSObject();
        result.put("granted", NotificationManagerCompat.from(getContext()).areNotificationsEnabled());
        return result;
    }

    // --- Файлы («Сохранить персонажа в файл») ---

    /**
     * Записывает данные во временный файл в кэше перед открытием SAF-диалога.
     * Capacitor сохраняет PluginCall в Bundle при старте сторонней Activity (ACTION_CREATE_DOCUMENT):
     * если оставить в PluginCall многомегабайтный PDF/JSON, Android падает с TransactionTooLargeException,
     * оставляя пустой файл 0 байт. Поэтому «data» сразу убирается из call, а внутри лежит лишь имя временного файла.
     */
    private File stagePendingBytes(byte[] bytes) throws java.io.IOException {
        File dir = new File(getContext().getCacheDir(), "pending_save");
        if (!dir.exists()) dir.mkdirs();
        long cutoff = System.currentTimeMillis() - 3600_000L;
        File[] existing = dir.listFiles();
        if (existing != null) {
            for (File f : existing) {
                if (f.isFile() && f.lastModified() < cutoff) f.delete();
            }
        }
        File temp = new File(dir, UUID.randomUUID().toString() + ".bin");
        try (FileOutputStream out = new FileOutputStream(temp)) {
            out.write(bytes);
            out.flush();
        }
        return temp;
    }

    private void copyFileToUri(File source, Uri destUri) throws java.io.IOException {
        try (InputStream in = new FileInputStream(source); OutputStream out = openForWrite(destUri)) {
            if (out == null) throw new java.io.IOException("место недоступно");
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
            }
            out.flush();
        }
    }

    private void finishPendingSave(PluginCall call, ActivityResult result) {
        if (call == null) return;
        String pendingPath = call.getString("pendingFile");
        File pending = pendingPath != null && !pendingPath.isEmpty() ? new File(pendingPath) : null;
        try {
            JSObject answer = new JSObject();
            Intent data = result.getData();
            Uri uri = data == null ? null : data.getData();
            if (result.getResultCode() != Activity.RESULT_OK || uri == null) {
                answer.put("saved", false);
                call.resolve(answer);
                return;
            }
            if (pending == null || !pending.isFile()) {
                call.reject("Временный файл для сохранения не найден");
                return;
            }
            copyFileToUri(pending, uri);
            answer.put("saved", true);
            answer.put("name", uri.getLastPathSegment());
            call.resolve(answer);
        } catch (Exception error) {
            call.reject("Файл не записался: " + error.getMessage());
        } finally {
            if (pending != null && pending.exists()) pending.delete();
        }
    }

    /**
     * Системное окно «Сохранить как»: игрок сам выбирает папку (Загрузки, облако), приложению не нужны
     * разрешения на память телефона. Данные пишутся в выбранное место.
     */
    @PluginMethod
    public void saveFile(PluginCall call) {
        String name = call.getString("name", "personazh.json");
        String text = call.getString("data");
        if (text == null) {
            call.reject("Нечего сохранять");
            return;
        }
        File staged = null;
        try {
            staged = stagePendingBytes(text.getBytes(StandardCharsets.UTF_8));
            call.getData().remove("data");
            call.getData().put("pendingFile", staged.getAbsolutePath());
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType(call.getString("type", "application/json"));
            intent.putExtra(Intent.EXTRA_TITLE, name);
            startActivityForResult(call, intent, "saveFileResult");
        } catch (Exception error) {
            if (staged != null && staged.exists()) staged.delete();
            call.reject("Окно сохранения не открылось: " + error.getMessage());
        }
    }

    @ActivityCallback
    private void saveFileResult(PluginCall call, ActivityResult result) {
        finishPendingSave(call, result);
    }

    /** «wt» — перезаписать с начала; облака вроде Google Диска его не знают, тогда просто «w». */
    private OutputStream openForWrite(Uri uri) throws java.io.IOException {
        try {
            return getContext().getContentResolver().openOutputStream(uri, "wt");
        } catch (Exception unsupported) {
            return getContext().getContentResolver().openOutputStream(uri, "w");
        }
    }

    /** Сохранить двоичный файл (PDF в base64) через системный диалог выбора папки (SAF). */
    @PluginMethod
    public void saveBinaryFile(PluginCall call) {
        String name = call.getString("name", "list.pdf");
        String b64 = call.getString("data");
        if (b64 == null) {
            call.reject("Нечего сохранять");
            return;
        }
        File staged = null;
        try {
            byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
            staged = stagePendingBytes(bytes);
            call.getData().remove("data");
            call.getData().put("pendingFile", staged.getAbsolutePath());
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType(call.getString("type", "application/pdf"));
            intent.putExtra(Intent.EXTRA_TITLE, name);
            startActivityForResult(call, intent, "saveBinaryFileResult");
        } catch (Exception error) {
            if (staged != null && staged.exists()) staged.delete();
            call.reject("Окно сохранения не открылось: " + error.getMessage());
        }
    }

    @ActivityCallback
    private void saveBinaryFileResult(PluginCall call, ActivityResult result) {
        finishPendingSave(call, result);
    }

    /** Поделиться двоичным файлом (PDF в base64) через системное меню Android «Поделиться» (FileProvider). */
    @PluginMethod
    public void shareBinaryFile(PluginCall call) {
        String rawName = call.getString("name", "list.pdf");
        String b64 = call.getString("data");
        String mime = call.getString("type", "application/pdf");
        if (b64 == null) {
            call.reject("Нечего отправлять");
            return;
        }
        try {
            String safeName = rawName.replaceAll("[\\\\/:*?\"<>|]+", "_").trim();
            if (safeName.isEmpty()) safeName = "list.pdf";
            File cacheDir = new File(getContext().getCacheDir(), "pdf_share");
            if (!cacheDir.exists()) cacheDir.mkdirs();
            File outFile = new File(cacheDir, safeName);
            byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
            try (FileOutputStream out = new FileOutputStream(outFile)) {
                out.write(bytes);
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", outFile);
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType(mime);
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.putExtra(Intent.EXTRA_TITLE, safeName);
            send.setClipData(ClipData.newRawUri("", uri));
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(send, "Поделиться листом PDF");
            getActivity().startActivity(chooser);
            JSObject answer = new JSObject();
            answer.put("shared", true);
            call.resolve(answer);
        } catch (Exception error) {
            call.reject("Не удалось поделиться файлом: " + error.getMessage());
        }
    }

    @Override
    protected void handleOnDestroy() {
        // Приложение закрыли совсем: служба без экранов не нужна.
        unbindWifi();
        if (serviceRunning) getContext().stopService(new Intent(getContext(), LinkService.class));
        serviceRunning = false;
        super.handleOnDestroy();
    }
}
