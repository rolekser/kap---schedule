package ru.spbkap.schedule

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.*
import org.json.JSONArray
import org.json.JSONObject
import java.time.DayOfWeek
import java.time.LocalDate
import java.util.concurrent.TimeUnit

class SyncWorker(appContext: Context, params: WorkerParameters) : Worker(appContext, params) {

    override fun doWork(): Result {
        val ctx = applicationContext
        val cfg = ConfigStore.loadConfig(ctx)
        if (cfg.group.isBlank()) {
            BaseKapWidgetProvider.refreshAllWidgets(ctx, cfg, null, false, null)
            return Result.success()
        }

        val (data, stale) = ScheduleEngine.fetchGroupJson(ctx, cfg, allowNetwork = true)
        val actualCampus = data?.optString("campus", cfg.campus)?.ifBlank { cfg.campus } ?: cfg.campus
        val weather = ScheduleEngine.fetchWeatherJson(ctx, actualCampus, allowNetwork = true)

        BaseKapWidgetProvider.refreshAllWidgets(ctx, cfg, data, stale, weather)

        if (data != null && !stale) {
            checkAndNotify(ctx, cfg, data)
        }
        return Result.success()
    }

    private fun checkAndNotify(ctx: Context, cfg: AppConfig, fresh: JSONObject) {
        val slug = cfg.effectiveSlug()
        val oldRaw = ConfigStore.getLastNotifyJson(ctx, slug)
        val freshCmp = stripUpdated(fresh)

        if (oldRaw == null) {
            ConfigStore.saveLastNotifyJson(ctx, slug, freshCmp.toString())
            return
        }
        val old = try { JSONObject(oldRaw) } catch (_: Exception) {
            ConfigStore.saveLastNotifyJson(ctx, slug, freshCmp.toString())
            return
        }
        if (old.toString() == freshCmp.toString()) return

        ConfigStore.saveLastNotifyJson(ctx, slug, freshCmp.toString())
        if (!cfg.pushEnabled) return

        val lines = buildDiffLines(old, freshCmp, cfg.group)
        if (lines.isNotEmpty()) {
            showNotification(ctx, "Расписание КАП · ${cfg.group}", lines.joinToString("\n"))
        }
    }

    private fun stripUpdated(src: JSONObject): JSONObject {
        val copy = JSONObject(src.toString())
        copy.remove("updated")
        return copy
    }

    private fun fmtRuDate(iso: String): String = try {
        val d = LocalDate.parse(iso)
        "${d.format(ScheduleEngine.DM_FMT)} (${ScheduleEngine.DAY_SHORT[d.dayOfWeek.value - 1]})"
    } catch (_: Exception) { iso }

    private fun buildDiffLines(old: JSONObject, fresh: JSONObject, group: String): List<String> {
        val today = LocalDate.now()
        val todayIso = today.toString()
        val thisMonIso = today.with(DayOfWeek.MONDAY).toString()
        val out = mutableListOf<String>()

        val oc = old.optString("campus", "")
        val nc = fresh.optString("campus", "")
        if (oc.isNotBlank() && nc.isNotBlank() && oc != nc) {
            out.add("📍 Группа $group теперь на площадке: ${ScheduleEngine.CAMPUS_NAMES[nc] ?: nc}")
        }

        val oldWeeks = mutableMapOf<String, String>()
        old.optJSONArray("weeks")?.let { arr ->
            for (i in 0 until arr.length()) {
                val w = arr.optJSONObject(i) ?: continue
                oldWeeks[w.optString("start")] = w.optJSONArray("lessons")?.toString() ?: ""
            }
        }
        fresh.optJSONArray("weeks")?.let { arr ->
            for (i in 0 until arr.length()) {
                val w = arr.optJSONObject(i) ?: continue
                val st = w.optString("start")
                if (st < thisMonIso) continue
                val ls = w.optJSONArray("lessons") ?: JSONArray()
                val lsStr = ls.toString()
                val span = try {
                    val d = LocalDate.parse(st)
                    "${d.format(ScheduleEngine.DM_FMT)}–${d.plusDays(5).format(ScheduleEngine.DM_FMT)}"
                } catch (_: Exception) { st }
                if (!oldWeeks.containsKey(st)) {
                    out.add("📅 Выложили новую неделю $span (пар: ${ls.length()})")
                } else if (oldWeeks[st] != lsStr) {
                    out.add("🔄 Изменилось расписание недели $span")
                }
            }
        }

        val oldRepl = mutableMapOf<String, String>()
        old.optJSONArray("replacements")?.let { arr ->
            for (i in 0 until arr.length()) {
                val r = arr.optJSONObject(i) ?: continue
                oldRepl["${r.optString("date")}|${r.optInt("pair")}"] = r.toString()
            }
        }
        fresh.optJSONArray("replacements")?.let { arr ->
            for (i in 0 until arr.length()) {
                val r = arr.optJSONObject(i) ?: continue
                val d = r.optString("date")
                if (d < todayIso) continue
                val key = "$d|${r.optInt("pair")}"
                if (oldRepl[key] != r.toString()) {
                    val dTxt = fmtRuDate(d)
                    if (r.optBoolean("cancelled", false)) {
                        out.add("❌ $dTxt, ${r.optInt("pair")} пара: ОТМЕНА (было: ${r.optString("was")})")
                    } else {
                        val rm = r.optString("room", "").let { if (it.isNotBlank()) ", каб. $it" else "" }
                        out.add("⚠️ $dTxt, ${r.optInt("pair")} пара: ${r.optString("now")}$rm")
                    }
                }
            }
        }

        val oldRc = mutableMapOf<String, String>()
        old.optJSONArray("room_changes")?.let { arr ->
            for (i in 0 until arr.length()) {
                val r = arr.optJSONObject(i) ?: continue
                oldRc["${r.optString("date")}|${r.optInt("pair")}"] = r.toString()
            }
        }
        fresh.optJSONArray("room_changes")?.let { arr ->
            for (i in 0 until arr.length()) {
                val r = arr.optJSONObject(i) ?: continue
                val d = r.optString("date")
                if (d < todayIso) continue
                val key = "$d|${r.optInt("pair")}"
                if (oldRc[key] != r.toString()) {
                    out.add("🚪 ${fmtRuDate(d)}, ${r.optInt("pair")} пара → каб. ${r.optString("room")}")
                }
            }
        }

        val oldEx = mutableSetOf<String>()
        old.optJSONArray("exams")?.let { arr ->
            for (i in 0 until arr.length()) {
                val e = arr.optJSONObject(i) ?: continue
                oldEx.add("${e.optString("date")}|${e.optString("time")}|${e.optString("title")}")
            }
        }
        fresh.optJSONArray("exams")?.let { arr ->
            for (i in 0 until arr.length()) {
                val e = arr.optJSONObject(i) ?: continue
                val d = e.optString("date")
                if (d < todayIso) continue
                val key = "$d|${e.optString("time")}|${e.optString("title")}"
                if (key !in oldEx) {
                    out.add("📝 Экзамен ${fmtRuDate(d)} ${e.optString("time")}: ${e.optString("title")}")
                }
            }
        }

        return out
    }

    private fun showNotification(ctx: Context, title: String, body: String) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) return

        val mgr = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channel = NotificationChannel(CHANNEL_ID, "Изменения расписания КАП", NotificationManager.IMPORTANCE_DEFAULT).apply {
            description = "Уведомления о заменах, новых неделях и экзаменах"
        }
        mgr.createNotificationChannel(channel)

        val intent = Intent(ctx, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pi = PendingIntent.getActivity(ctx, 100, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

        val notif = NotificationCompat.Builder(ctx, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notif)
            .setContentTitle(title)
            .setContentText(body.lines().firstOrNull() ?: body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setContentIntent(pi)
            .setAutoCancel(true)
            .build()

        NotificationManagerCompat.from(ctx).notify(1001, notif)
    }

    companion object {
        private const val CHANNEL_ID = "kap_schedule_updates"
        private const val PERIODIC_NAME = "kap_periodic_sync"
        private const val IMMEDIATE_NAME = "kap_immediate_sync"

        fun schedulePeriodic(ctx: Context) {
            val req = PeriodicWorkRequestBuilder<SyncWorker>(15, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(ctx).enqueueUniquePeriodicWork(
                PERIODIC_NAME,
                ExistingPeriodicWorkPolicy.KEEP,
                req
            )
        }

        fun enqueueImmediate(ctx: Context) {
            val req = OneTimeWorkRequestBuilder<SyncWorker>().build()
            WorkManager.getInstance(ctx).enqueueUniqueWork(
                IMMEDIATE_NAME,
                ExistingWorkPolicy.REPLACE,
                req
            )
        }
    }
}
