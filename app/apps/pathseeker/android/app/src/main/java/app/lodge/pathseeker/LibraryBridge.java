package app.lodge.pathseeker;

import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;

/**
 * Чтение базы правил для движка правил на телефоне.
 *
 * Движку правил нужен ответ базы сразу, без ожидания: код системы PF2e во многих местах берёт запись
 * из библиотеки и тут же с ней работает. Обычный мост Capacitor отвечает только «потом» (асинхронно),
 * поэтому здесь — прямой мост встроенного браузера: вызов из страницы ждёт ответа. База открывается
 * только на чтение, отдельным соединением рядом с модулем SQLite (он той же базой показывает карточки).
 *
 * Ответ — JSON: {"columns": [...], "rows": [[...], ...]} или {"error": "..."}.
 */
public class LibraryBridge {
    /** Имя, под которым мост виден странице: window.LodgeLibrary. */
    public static final String NAME = "LodgeLibrary";
    private static final String DB_FILE = "librarySQLite.db";

    private final Context context;
    private SQLiteDatabase db;

    public LibraryBridge(Context context) {
        this.context = context.getApplicationContext();
    }

    private synchronized SQLiteDatabase open() {
        if (db != null && db.isOpen()) return db;
        File file = context.getDatabasePath(DB_FILE);
        if (!file.exists()) throw new IllegalStateException("Данных правил на телефоне ещё нет");
        db = SQLiteDatabase.openDatabase(file.getPath(), null, SQLiteDatabase.OPEN_READONLY | SQLiteDatabase.NO_LOCALIZED_COLLATORS);
        return db;
    }

    /** Закрывает соединение: перед тем как базу правил заменят новой (распаковка, обновление с ноутбука). */
    @JavascriptInterface
    public synchronized void close() {
        if (db != null) {
            try {
                db.close();
            } catch (Exception ignored) {
                // уже закрыта
            }
            db = null;
        }
    }

    /** Запрос на чтение. Параметры — JSON-список строк и чисел. */
    @JavascriptInterface
    public synchronized String query(String sql, String paramsJson) {
        try {
            JSONArray params = paramsJson == null || paramsJson.isEmpty() ? new JSONArray() : new JSONArray(paramsJson);
            String[] args = new String[params.length()];
            for (int index = 0; index < args.length; index++) args[index] = params.isNull(index) ? null : String.valueOf(params.get(index));
            JSONArray rows = new JSONArray();
            JSONArray columns = new JSONArray();
            try (Cursor cursor = open().rawQuery(sql, args)) {
                int count = cursor.getColumnCount();
                for (int column = 0; column < count; column++) columns.put(cursor.getColumnName(column));
                while (cursor.moveToNext()) {
                    JSONArray row = new JSONArray();
                    for (int column = 0; column < count; column++) {
                        switch (cursor.getType(column)) {
                            case Cursor.FIELD_TYPE_NULL:
                                row.put(JSONObject.NULL);
                                break;
                            case Cursor.FIELD_TYPE_INTEGER:
                                row.put(cursor.getLong(column));
                                break;
                            case Cursor.FIELD_TYPE_FLOAT:
                                row.put(cursor.getDouble(column));
                                break;
                            default:
                                row.put(cursor.getString(column));
                        }
                    }
                    rows.put(row);
                }
            }
            JSONObject result = new JSONObject();
            result.put("columns", columns);
            result.put("rows", rows);
            return result.toString();
        } catch (Throwable error) {
            try {
                return new JSONObject().put("error", String.valueOf(error.getMessage())).toString();
            } catch (Exception impossible) {
                return "{\"error\":\"сбой моста базы правил\"}";
            }
        }
    }
}
