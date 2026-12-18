package ru.spbkap.schedule

import android.content.Context
import org.json.JSONObject

data class AppConfig(
    val group: String = "",
    val slug: String = "",
    val campus: String = "uch1",
    val subgroup: Int = 0,
    val travelUch1: Int = 20,
    val travelUch3: Int = 15,
    val travelKamen: Int = 45,
    val travelBaskov: Int = 45,
    val curator: String = "",
    val showArchive: Boolean = true,
    val pushEnabled: Boolean = true
) {
    fun effectiveSlug(): String = if (slug.isNotBlank()) slug else ConfigStore.groupSlug(group)
}

object ConfigStore {
    private const val PREFS = "kap_schedule_prefs"
    private const val KEY_CFG = "config_json"

    private val TRANSLIT = mapOf(
        'А' to "A", 'Б' to "B", 'В' to "V", 'Г' to "G", 'Д' to "D", 'Е' to "E", 'Ё' to "E",
        'Ж' to "ZH", 'З' to "Z", 'И' to "I", 'Й' to "Y", 'К' to "K", 'Л' to "L", 'М' to "M",
        'Н' to "N", 'О' to "O", 'П' to "P", 'Р' to "R", 'С' to "S", 'Т' to "T", 'У' to "U",
        'Ф' to "F", 'Х' to "KH", 'Ц' to "TS", 'Ч' to "CH", 'Ш' to "SH", 'Щ' to "SCH",
        'Ъ' to "", 'Ы' to "Y", 'Ь' to "", 'Э' to "E", 'Ю' to "YU", 'Я' to "YA"
    )

    fun groupSlug(name: String): String {
        val sb = StringBuilder()
        for (ch in name.trim().uppercase()) {
            when {
                TRANSLIT.containsKey(ch) -> sb.append(TRANSLIT[ch])
                ch in 'A'..'Z' || ch in '0'..'9' || ch == '-' || ch == '_' -> sb.append(ch)
                ch.isWhitespace() -> sb.append('_')
            }
        }
        return sb.toString().replace(Regex("_+"), "_").trim('_').ifEmpty { "group" }
    }

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun getRawConfig(ctx: Context): String = prefs(ctx).getString(KEY_CFG, "") ?: ""

    fun saveRawConfig(ctx: Context, json: String) {
        prefs(ctx).edit().putString(KEY_CFG, json).apply()
    }

    fun loadConfig(ctx: Context): AppConfig {
        val raw = getRawConfig(ctx)
        if (raw.isBlank()) return AppConfig()
        return try {
            val o = JSONObject(raw)
            val oldOther = o.optInt("travelOther", 45)
            val grp = o.optString("group", "")
            val sl = o.optString("slug", "").ifBlank { if (grp.isNotBlank()) groupSlug(grp) else "" }
            AppConfig(
                group = grp,
                slug = sl,
                campus = o.optString("campus", "uch1").ifBlank { "uch1" },
                subgroup = o.optInt("subgroup", 0),
                travelUch1 = o.optInt("travelUch1", 20),
                travelUch3 = o.optInt("travelUch3", 15),
                travelKamen = if (o.has("travelKamen")) o.optInt("travelKamen", 45) else oldOther,
                travelBaskov = if (o.has("travelBaskov")) o.optInt("travelBaskov", 45) else oldOther,
                curator = o.optString("curator", ""),
                showArchive = o.optBoolean("showArchive", true),
                pushEnabled = o.optBoolean("pushEnabled", true)
            )
        } catch (_: Exception) {
            AppConfig()
        }
    }

    fun getCachedGroupJson(ctx: Context, slug: String): String? =
        prefs(ctx).getString("grp_cache_$slug", null)

    fun saveCachedGroupJson(ctx: Context, slug: String, json: String) {
        prefs(ctx).edit().putString("grp_cache_$slug", json).apply()
    }

    fun getLastNotifyJson(ctx: Context, slug: String): String? =
        prefs(ctx).getString("last_notify_$slug", null)

    fun saveLastNotifyJson(ctx: Context, slug: String, json: String) {
        prefs(ctx).edit().putString("last_notify_$slug", json).apply()
    }

    fun getCachedWeather(ctx: Context, campus: String): Pair<String?, Long> {
        val p = prefs(ctx)
        return p.getString("weather_$campus", null) to p.getLong("weather_ts_$campus", 0L)
    }

    fun saveCachedWeather(ctx: Context, campus: String, json: String) {
        prefs(ctx).edit()
            .putString("weather_$campus", json)
            .putLong("weather_ts_$campus", System.currentTimeMillis())
            .apply()
    }
}
