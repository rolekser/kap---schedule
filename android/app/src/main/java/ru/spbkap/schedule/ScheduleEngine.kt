package ru.spbkap.schedule

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.time.DayOfWeek
import java.time.Duration
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.format.DateTimeFormatter

data class PlaceInfo(
    val full: String,
    val fullWithFloor: String,
    val short: String,
    val tiny: String,
    val campus: String
)

data class LessonItem(
    val num: Int?,
    val name: String,
    val was: String?,
    val changed: Boolean,
    val offset: Int,
    val date: LocalDate,
    val teachers: List<String>,
    val subgroups: Boolean,
    val subgroupPicked: Int,
    val start: LocalDateTime,
    val end: LocalDateTime,
    val room: String,
    val rawRooms: String,
    val place: PlaceInfo?,
    val campus: String
)

data class LeaveBanner(
    val text: String,
    val weather: String,
    val late: Boolean,
    val leaveAt: LocalDateTime,
    val offset: Int
)

data class SubjectTheme(val emoji: String, val c1: Int, val c2: Int)

object ScheduleEngine {
    const val RAW_BASE = "https://raw.githubusercontent.com/rolekser/kap---schedule/main/"
    const val PWA_URL = "https://rolekser.github.io/kap---schedule/"

    val PAIR_TIMES = listOf(
        LocalTime.of(9, 0) to LocalTime.of(10, 30),
        LocalTime.of(10, 40) to LocalTime.of(12, 10),
        LocalTime.of(12, 30) to LocalTime.of(14, 0),
        LocalTime.of(14, 20) to LocalTime.of(15, 50),
        LocalTime.of(16, 0) to LocalTime.of(17, 30),
        LocalTime.of(17, 40) to LocalTime.of(19, 10)
    )

    // Этажи кабинетов на Учительской: [от, до, этаж]
    private val UCH_FLOORS = listOf(
        Triple(1, 10, 1),
        Triple(11, 16, 2),
        Triple(17, 22, 3),
        Triple(23, 30, 4)
    )

    private val CAMPUS_COORDS = mapOf(
        "uch1" to (60.036 to 30.405),
        "uch3" to (60.036 to 30.405),
        "kamen" to (59.966 to 30.311),
        "baskov" to (59.940 to 30.358)
    )

    val CAMPUS_NAMES = mapOf(
        "uch1" to "Учительская 1/5",
        "uch3" to "Учительская 3",
        "kamen" to "Каменноостровский",
        "baskov" to "Басков"
    )

    val DAY_SHORT = listOf("Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс")
    private val DAY_ACC = listOf("понедельник", "вторник", "среду", "четверг", "пятницу", "субботу", "воскресенье")
    val DM_FMT: DateTimeFormatter = DateTimeFormatter.ofPattern("dd.MM")
    val HM_FMT: DateTimeFormatter = DateTimeFormatter.ofPattern("H:mm")

    private val THEMES = listOf(
        Triple(Regex("экзамен", RegexOption.IGNORE_CASE), "📝", 0xFFB3123C.toInt() to 0xFF5B0A2A.toInt()),
        Triple(Regex("мдк|уп\\.|пм\\.|лр |практик", RegexOption.IGNORE_CASE), "🔧", 0xFF485563.toInt() to 0xFF232B33.toInt()),
        Triple(Regex("иностран|англ|ин\\. ?яз", RegexOption.IGNORE_CASE), "🇬🇧", 0xFF1D2671.toInt() to 0xFFC33764.toInt()),
        Triple(Regex("математ|алгебр|геометр|вероятн", RegexOption.IGNORE_CASE), "➗", 0xFFF12711.toInt() to 0xFFB3123C.toInt()),
        Triple(Regex("физ-ра|физкульт", RegexOption.IGNORE_CASE), "⚽", 0xFF00B09B.toInt() to 0xFF2E8B2E.toInt()),
        Triple(Regex("физик", RegexOption.IGNORE_CASE), "⚛️", 0xFF4776E6.toInt() to 0xFF8E54E9.toInt()),
        Triple(Regex("истори", RegexOption.IGNORE_CASE), "🏛️", 0xFFB7791F.toInt() to 0xFF6B3E0A.toInt()),
        Triple(Regex("географ", RegexOption.IGNORE_CASE), "🌍", 0xFF11998E.toInt() to 0xFF0B5D6B.toInt()),
        Triple(Regex("биолог", RegexOption.IGNORE_CASE), "🧬", 0xFF2E8B2E.toInt() to 0xFF0F5C3A.toInt()),
        Triple(Regex("информат|програм|робот", RegexOption.IGNORE_CASE), "💻", 0xFF141E30.toInt() to 0xFF35577D.toInt()),
        Triple(Regex("русск", RegexOption.IGNORE_CASE), "✍️", 0xFF2193B0.toInt() to 0xFF1B4F8F.toInt()),
        Triple(Regex("литер", RegexOption.IGNORE_CASE), "📖", 0xFF614385.toInt() to 0xFF516395.toInt()),
        Triple(Regex("обществ", RegexOption.IGNORE_CASE), "👥", 0xFF3A7BD5.toInt() to 0xFF1E3C9C.toInt()),
        Triple(Regex("эконом|финанс", RegexOption.IGNORE_CASE), "💰", 0xFFF2994A.toInt() to 0xFFC0392B.toInt()),
        Triple(Regex("электр", RegexOption.IGNORE_CASE), "⚡", 0xFFF7971E.toInt() to 0xFFB8860B.toInt()),
        Triple(Regex("график|черчен", RegexOption.IGNORE_CASE), "📐", 0xFFEE0979.toInt() to 0xFFFF6A00.toInt()),
        Triple(Regex("охран|обизр|бжд|безопас", RegexOption.IGNORE_CASE), "🦺", 0xFFD35400.toInt() to 0xFF8E2C00.toInt()),
        Triple(Regex("индив|проект", RegexOption.IGNORE_CASE), "🚀", 0xFF3A7BD5.toInt() to 0xFF1E3C9C.toInt()),
        Triple(Regex("материал", RegexOption.IGNORE_CASE), "🧱", 0xFF7F7FD5.toInt() to 0xFF5B3F8F.toInt())
    )

    private val PALETTE = listOf(
        0xFF0575E6.toInt() to 0xFF021B79.toInt(),
        0xFF11998E.toInt() to 0xFF0B5D6B.toInt(),
        0xFF7F00FF.toInt() to 0xFFE100FF.toInt(),
        0xFFF12711.toInt() to 0xFFB3123C.toInt(),
        0xFF2193B0.toInt() to 0xFF1B4F8F.toInt(),
        0xFF614385.toInt() to 0xFF516395.toInt()
    )

    fun themeOf(name: String): SubjectTheme {
        for ((re, emoji, colors) in THEMES) {
            if (re.containsMatchIn(name)) return SubjectTheme(emoji, colors.first, colors.second)
        }
        var h = 0
        for (ch in name) h = (h * 31 + ch.code)
        val c = PALETTE[(h and 0x7FFFFFFF) % PALETTE.size]
        return SubjectTheme("📚", c.first, c.second)
    }

    fun shortName(s: String, n: Int = 14): String =
        if (s.length <= n) s else s.substring(0, (n - 1).coerceAtLeast(1)).trimEnd() + "…"

    fun cleanSubject(s: String, compact: Boolean = false): String {
        val mdk = Regex("мдк\\.?\\s*[\\d.]+\\s+(.+)", RegexOption.IGNORE_CASE).find(s)
        if (mdk != null && mdk.groupValues[1].trim().length >= 2) {
            return shortName(mdk.groupValues[1].trim(), if (compact) 9 else 14)
        }
        val rules = listOf(
            Regex("иностран|англ|ин\\. ?яз", RegexOption.IGNORE_CASE) to if (compact) "Иностр." else "Иностр. яз.",
            Regex("физ-ра|физкульт", RegexOption.IGNORE_CASE) to "Физ-ра",
            Regex("техн.*механ", RegexOption.IGNORE_CASE) to if (compact) "ТехМех" else "Тех. механика",
            Regex("охран.*труд", RegexOption.IGNORE_CASE) to if (compact) "ОхрТруд" else "Охрана труда",
            Regex("инж.*график", RegexOption.IGNORE_CASE) to if (compact) "ИнжГраф" else "Инж. графика",
            Regex("электр.*техн", RegexOption.IGNORE_CASE) to if (compact) "Электро" else "Электротехн.",
            Regex("материаловед", RegexOption.IGNORE_CASE) to if (compact) "Матер." else "Материалов.",
            Regex("математ", RegexOption.IGNORE_CASE) to if (compact) "Матем." else "Математика",
            Regex("информат", RegexOption.IGNORE_CASE) to if (compact) "Информ." else "Информатика",
            Regex("безопас|бжд|обизр", RegexOption.IGNORE_CASE) to if (compact) "БЖД" else "БЖД / ОБЗР",
            Regex("эконом", RegexOption.IGNORE_CASE) to if (compact) "Эконом." else "Экономика",
            Regex("практик|^уп\\.", RegexOption.IGNORE_CASE) to "Практика"
        )
        for ((re, label) in rules) if (re.containsMatchIn(s)) return label
        return shortName(s, if (compact) 9 else 15)
    }

    fun pluralPairs(n: Int): String = when {
        n % 10 == 1 && n % 100 != 11 -> "$n пара"
        n % 10 in 2..4 && (n % 100 !in 10..19) -> "$n пары"
        else -> "$n пар"
    }

    fun dayLabel(l: LessonItem): String = when (l.offset) {
        0 -> "Сегодня"
        1 -> "Завтра"
        else -> "В ${DAY_ACC[l.date.dayOfWeek.value - 1]}"
    }

    fun humanMins(from: LocalDateTime, to: LocalDateTime): String {
        val m = Duration.between(from, to).toMinutes().coerceAtLeast(1L)
        if (m < 60L) return "$m мин"
        val h = m / 60L
        val r = m % 60L
        return if (r == 0L) "$h ч" else "$h ч $r мин"
    }

    private fun floorOf(n: Int): Int? = UCH_FLOORS.firstOrNull { n in it.first..it.second }?.third

    private fun placeOf(n: Int, campusId: String): PlaceInfo? {
        if (campusId == "kamen") return PlaceInfo("Каменноостровский", "Каменноостровский", "Камень", "км", "kamen")
        if (campusId == "baskov") return PlaceInfo("Басков", "Басков", "Басков", "бс", "baskov")
        val fl = floorOf(n)
        val flSuffix = if (fl != null) " · $fl эт." else ""
        return when {
            n in 1..30 -> PlaceInfo("Уч. 1 · корпус 1", "Уч. 1 к.1$flSuffix", "Уч.1 к.1$flSuffix", "к1", "uch1")
            n in 31..79 -> PlaceInfo("Уч. 1 · корпус 2", "Уч. 1 к.2$flSuffix", "Уч.1 к.2$flSuffix", "к2", "uch1")
            n >= 80 -> PlaceInfo("Уч. 3", "Уч. 3$flSuffix", "Уч.3$flSuffix", "у3", "uch3")
            campusId == "uch3" -> PlaceInfo("Уч. 3", "Уч. 3", "Уч.3", "у3", "uch3")
            else -> null
        }
    }

    private fun whereOf(roomsRaw: List<String>, campusId: String, subgroup: Int): Triple<String, String, Pair<PlaceInfo?, Int>> {
        var list = roomsRaw.flatMap { it.split("/") }.map { it.trim() }.filter { it.isNotEmpty() }
        if (list.isEmpty()) {
            val fb = if (campusId != "uch1") placeOf(0, campusId) else null
            return Triple("", "", fb to 0)
        }
        var picked = 0
        if (subgroup > 0 && list.size >= subgroup) {
            list = listOf(list[subgroup - 1])
            picked = subgroup
        }
        val allNum = list.all { Regex("^\\d+[а-яА-ЯёЁ]?$").matches(it) }
        val rawRooms = list.joinToString("/")
        val room = (if (allNum) "каб. " else "") + list.joinToString(" / ")

        val places = mutableListOf<PlaceInfo>()
        for (r in list) {
            val num = Regex("^(\\d+)").find(r)?.groupValues?.get(1)?.toIntOrNull() ?: 0
            val p = if (campusId == "kamen" || campusId == "baskov" || num > 0) placeOf(num, campusId) else null
            if (p != null) places.add(p)
        }
        if (places.isEmpty() && campusId != "uch1") placeOf(0, campusId)?.let { places.add(it) }
        val combined = if (places.isEmpty()) null else PlaceInfo(
            full = places.map { it.full }.distinct().joinToString(" / "),
            fullWithFloor = places.map { it.fullWithFloor }.distinct().joinToString(" / "),
            short = places.map { it.short }.distinct().joinToString(" / "),
            tiny = places.map { it.tiny }.distinct().joinToString("/"),
            campus = places.first().campus
        )
        return Triple(room, rawRooms, combined to picked)
    }

    fun fetchText(urlStr: String, timeoutMs: Int = 12000): String? {
        return try {
            val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                connectTimeout = timeoutMs
                readTimeout = timeoutMs
                setRequestProperty("User-Agent", "KAP-Schedule-Android")
            }
            if (conn.responseCode in 200..299) {
                conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            } else null
        } catch (_: Exception) {
            null
        }
    }

    fun fetchGroupJson(ctx: Context, cfg: AppConfig, allowNetwork: Boolean): Pair<JSONObject?, Boolean> {
        if (cfg.group.isBlank()) return null to false
        val slug = cfg.effectiveSlug()
        if (allowNetwork) {
            val url = "${RAW_BASE}groups/${URLEncoder.encode(slug, "UTF-8")}.json?t=${System.currentTimeMillis()}"
            var txt = fetchText(url)
            if (txt == null && cfg.group == "12 83-24") {
                txt = fetchText("${RAW_BASE}schedule.json?t=${System.currentTimeMillis()}")
            }
            if (txt != null) {
                try {
                    val obj = JSONObject(txt)
                    if (obj.has("weeks")) {
                        ConfigStore.saveCachedGroupJson(ctx, slug, txt)
                        return obj to false
                    }
                } catch (_: Exception) {}
            }
        }
        val cached = ConfigStore.getCachedGroupJson(ctx, slug)
        if (cached != null) {
            try { return JSONObject(cached) to true } catch (_: Exception) {}
        }
        return null to true
    }

    fun fetchWeatherJson(ctx: Context, campus: String, allowNetwork: Boolean): JSONObject? {
        val (cached, ts) = ConfigStore.getCachedWeather(ctx, campus)
        if (cached != null && System.currentTimeMillis() - ts < 40L * 60L * 1000L) {
            try { return JSONObject(cached) } catch (_: Exception) {}
        }
        if (allowNetwork) {
            val (lat, lon) = CAMPUS_COORDS[campus] ?: (60.036 to 30.405)
            val url = "https://api.open-meteo.com/v1/forecast?latitude=$lat&longitude=$lon" +
                "&current=temperature_2m,weather_code&daily=temperature_2m_min,temperature_2m_max,precipitation_probability_max,weather_code" +
                "&timezone=auto&forecast_days=2"
            val txt = fetchText(url, 8000)
            if (txt != null) {
                try {
                    val o = JSONObject(txt)
                    if (o.has("current") && o.has("daily")) {
                        ConfigStore.saveCachedWeather(ctx, campus, txt)
                        return o
                    }
                } catch (_: Exception) {}
            }
        }
        if (cached != null) {
            try { return JSONObject(cached) } catch (_: Exception) {}
        }
        return null
    }

    fun weatherSummary(w: JSONObject?, offset: Int): String {
        if (w == null || offset !in 0..1) return ""
        val daily = w.optJSONObject("daily") ?: return ""
        val cur = w.optJSONObject("current")
        val probs = daily.optJSONArray("precipitation_probability_max")
        val codes = daily.optJSONArray("weather_code")
        val mins = daily.optJSONArray("temperature_2m_min")
        val maxs = daily.optJSONArray("temperature_2m_max")
        val prob = probs?.optInt(offset, 0) ?: 0
        val dCode = codes?.optInt(offset, 0) ?: 0
        val cCode = cur?.optInt("weather_code", dCode) ?: dCode
        val code = if (offset == 0) cCode else dCode

        fun iconOf(c: Int): Triple<String, Boolean, Boolean> = when {
            c == 0 -> Triple("☀️", false, false)
            c <= 3 -> Triple("⛅", false, false)
            c == 45 || c == 48 -> Triple("🌫", false, false)
            c in 51..67 || c in 80..82 -> Triple("🌧", true, false)
            c in 71..77 || c == 85 || c == 86 -> Triple("❄️", false, true)
            c >= 95 -> Triple("⛈", true, false)
            else -> Triple("☁️", false, false)
        }
        fun fmtT(t: Double): String {
            val n = Math.round(t).toInt()
            return (if (n > 0) "+" else "") + "${n}°"
        }
        val info = iconOf(code)
        val dInfo = iconOf(dCode)
        val tempStr = if (offset == 0 && cur != null) {
            fmtT(cur.optDouble("temperature_2m", 0.0))
        } else if (mins != null && maxs != null) {
            "${fmtT(mins.optDouble(offset, 0.0))}..${fmtT(maxs.optDouble(offset, 0.0))}"
        } else ""
        val tip = when {
            info.second || dInfo.second || prob >= 55 -> " · зонт"
            info.third || dInfo.third -> " · снег"
            else -> ""
        }
        return "${info.first} $tempStr$tip".trim()
    }

    private fun jsonStrList(arr: JSONArray?): List<String> {
        if (arr == null) return emptyList()
        val out = mutableListOf<String>()
        for (i in 0 until arr.length()) {
            val v = arr.optString(i, "").trim()
            if (v.isNotEmpty()) out.add(v)
        }
        return out
    }

    fun buildDayLessons(data: JSONObject, day: LocalDate, today: LocalDate, subgroup: Int): List<LessonItem> {
        val weeks = data.optJSONArray("weeks") ?: return emptyList()
        val dataCampus = data.optString("campus", "uch1").ifBlank { "uch1" }
        var matchedWeek: JSONObject? = null
        var wkCampus = dataCampus
        for (i in 0 until weeks.length()) {
            val w = weeks.optJSONObject(i) ?: continue
            val st = try { LocalDate.parse(w.optString("start")) } catch (_: Exception) { continue }
            if (!day.isBefore(st) && day.isBefore(st.plusDays(7))) {
                matchedWeek = w
                wkCampus = w.optString("campus", dataCampus).ifBlank { dataCampus }
                break
            }
        }
        val offset = Duration.between(today.atStartOfDay(), day.atStartOfDay()).toDays().toInt()
        val di = day.dayOfWeek.value - 1
        val dateIso = day.toString()
        val repls = data.optJSONArray("replacements")
        val rcs = data.optJSONArray("room_changes")
        val out = mutableListOf<LessonItem>()

        if (matchedWeek != null) {
            val lessons = matchedWeek.optJSONArray("lessons") ?: JSONArray()
            for (i in 0 until lessons.length()) {
                val l = lessons.optJSONObject(i) ?: continue
                if (l.optInt("day", -1) != di) continue
                val pair = l.optInt("pair", 0)
                if (pair !in 1..PAIR_TIMES.size) continue
                val (tStart, tEnd) = PAIR_TIMES[pair - 1]
                var name = l.optString("subject", "")
                var rooms = jsonStrList(l.optJSONArray("rooms"))
                var teachers = jsonStrList(l.optJSONArray("teachers"))
                var changed = false
                var was: String? = null
                var cancelled = false

                if (repls != null) {
                    for (j in 0 until repls.length()) {
                        val r = repls.optJSONObject(j) ?: continue
                        if (r.optString("date") == dateIso && r.optInt("pair") == pair) {
                            if (r.optBoolean("cancelled", false)) { cancelled = true; break }
                            was = name
                            val nSub = r.optString("now", "")
                            if (nSub.isNotBlank()) name = nSub
                            val nT = r.optString("now_teacher", "")
                            if (nT.isNotBlank()) teachers = listOf(nT)
                            val nR = r.optString("room", "")
                            if (nR.isNotBlank()) rooms = listOf(nR)
                            changed = true
                            break
                        }
                    }
                }
                if (cancelled) continue

                if (rcs != null) {
                    for (j in 0 until rcs.length()) {
                        val rc = rcs.optJSONObject(j) ?: continue
                        if (rc.optString("date") == dateIso && rc.optInt("pair") == pair) {
                            val nR = rc.optString("room", "")
                            if (nR.isNotBlank()) { rooms = listOf(nR); changed = true }
                            break
                        }
                    }
                }

                val (room, rawRooms, placePair) = whereOf(rooms, wkCampus, subgroup)
                out.add(
                    LessonItem(
                        num = pair, name = name, was = was, changed = changed, offset = offset, date = day,
                        teachers = teachers, subgroups = l.optBoolean("subgroups", false),
                        subgroupPicked = placePair.second,
                        start = LocalDateTime.of(day, tStart), end = LocalDateTime.of(day, tEnd),
                        room = room, rawRooms = rawRooms, place = placePair.first, campus = wkCampus
                    )
                )
            }
        }

        val exams = data.optJSONArray("exams")
        if (exams != null) {
            for (i in 0 until exams.length()) {
                val e = exams.optJSONObject(i) ?: continue
                if (e.optString("date") != dateIso) continue
                val tParts = e.optString("time", "09:00").split(":")
                val lt = try {
                    LocalTime.of(tParts.getOrNull(0)?.toInt() ?: 9, tParts.getOrNull(1)?.toInt() ?: 0)
                } catch (_: Exception) { LocalTime.of(9, 0) }
                val rooms = e.optString("rooms", "").split(Regex("[,\\s]+")).filter { it.isNotBlank() }
                val (room, rawRooms, placePair) = whereOf(rooms, dataCampus, subgroup)
                val place = placePair.first ?: PlaceInfo(e.optString("place"), e.optString("place"), e.optString("place"), "", dataCampus)
                val startDt = LocalDateTime.of(day, lt)
                out.add(
                    LessonItem(
                        num = null, name = "Экзамен " + e.optString("title"), was = null, changed = false,
                        offset = offset, date = day, teachers = emptyList(), subgroups = false,
                        subgroupPicked = placePair.second, start = startDt, end = startDt.plusMinutes(90),
                        room = room, rawRooms = rawRooms, place = place, campus = dataCampus
                    )
                )
            }
        }
        return out.sortedBy { it.start }
    }

    fun buildUpcoming(data: JSONObject, now: LocalDateTime, subgroup: Int): List<LessonItem> {
        val today = now.toLocalDate()
        val out = mutableListOf<LessonItem>()
        for (offset in 0 until 10) out.addAll(buildDayLessons(data, today.plusDays(offset.toLong()), today, subgroup))
        return out.sortedBy { it.start }
    }

    fun getTargetWeekMonday(data: JSONObject, today: LocalDate): LocalDate {
        val thisMon = today.with(DayOfWeek.MONDAY)
        val nextMon = thisMon.plusWeeks(1)
        val weeks = data.optJSONArray("weeks") ?: return thisMon
        val starts = (0 until weeks.length()).mapNotNull { weeks.optJSONObject(it)?.optString("start") }.toSet()
        if (today.dayOfWeek == DayOfWeek.SUNDAY && nextMon.toString() in starts) return nextMon
        if (thisMon.toString() in starts) return thisMon
        if (nextMon.toString() in starts) return nextMon
        val last = starts.maxOrNull()
        return if (last != null) try { LocalDate.parse(last) } catch (_: Exception) { thisMon } else thisMon
    }

    fun getCommuteMins(lesson: LessonItem, cfg: AppConfig): Int {
        val cid = lesson.place?.campus ?: lesson.campus
        return when (cid) {
            "uch3" -> cfg.travelUch3
            "uch1" -> cfg.travelUch1
            "kamen" -> cfg.travelKamen
            "baskov" -> cfg.travelBaskov
            else -> cfg.travelUch1
        }
    }

    fun getLeaveBanner(all: List<LessonItem>, current: LessonItem?, next: LessonItem?, now: LocalDateTime, weather: JSONObject?, cfg: AppConfig): LeaveBanner? {
        if (current != null || next == null || next.offset > 1) return null
        val dayList = all.filter { it.offset == next.offset }
        if (dayList.isEmpty() || dayList.first().start != next.start) return null
        val mins = getCommuteMins(next, cfg).toLong()
        val leaveAt = next.start.minusMinutes(mins)
        val wStr = weatherSummary(weather, next.offset)
        return if (next.offset == 0) {
            val late = !now.isBefore(leaveAt)
            val txt = if (late) "🏃 Пора выходить! (в ${leaveAt.format(HM_FMT)})" else "🚶 Выходи в ${leaveAt.format(HM_FMT)}"
            LeaveBanner(txt, wStr, late, leaveAt, 0)
        } else {
            LeaveBanner("🚶 Завтра выход в ${leaveAt.format(HM_FMT)}", wStr, false, leaveAt, 1)
        }
    }
}
