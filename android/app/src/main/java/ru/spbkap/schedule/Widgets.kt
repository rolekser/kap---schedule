package ru.spbkap.schedule

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
import android.widget.RemoteViews
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.time.LocalDateTime

abstract class BaseKapWidgetProvider(private val kind: WidgetKind) : AppWidgetProvider() {

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        updateFromCache(context, appWidgetManager, appWidgetIds)
        SyncWorker.enqueueImmediate(context)
    }

    override fun onAppWidgetOptionsChanged(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetId: Int,
        newOptions: Bundle
    ) {
        updateFromCache(context, appWidgetManager, intArrayOf(appWidgetId))
    }

    private fun updateFromCache(ctx: Context, mgr: AppWidgetManager, ids: IntArray) {
        val cfg = ConfigStore.loadConfig(ctx)
        val (data, stale) = ScheduleEngine.fetchGroupJson(ctx, cfg, allowNetwork = false)
        val weather = ScheduleEngine.fetchWeatherJson(ctx, cfg.campus, allowNetwork = false)
        renderWidgets(ctx, mgr, ids, kind, cfg, data, stale, weather)
    }

    companion object {
        private fun saveWidgetPng(ctx: Context, widgetId: Int, bmp: Bitmap): Uri? {
            return try {
                val dir = File(ctx.cacheDir, "widgets").apply { mkdirs() }
                val prefix = "w_${widgetId}_"
                dir.listFiles()?.forEach { f ->
                    if (f.name.startsWith(prefix)) f.delete()
                }
                val fileName = "${prefix}${System.currentTimeMillis()}.png"
                val outFile = File(dir, fileName)
                FileOutputStream(outFile).use { fos ->
                    bmp.compress(Bitmap.CompressFormat.PNG, 100, fos)
                }
                Uri.parse("content://${ctx.packageName}.widgetimg/$fileName")
            } catch (_: Exception) {
                null
            }
        }

        fun renderWidgets(
            ctx: Context,
            mgr: AppWidgetManager,
            ids: IntArray,
            kind: WidgetKind,
            cfg: AppConfig,
            data: JSONObject?,
            stale: Boolean,
            weather: JSONObject?
        ) {
            val now = LocalDateTime.now()
            val density = ctx.resources.displayMetrics.density
            val intent = Intent(ctx, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val pending = PendingIntent.getActivity(
                ctx,
                kind.ordinal,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )

            for (id in ids) {
                val opts = mgr.getAppWidgetOptions(id)
                val defW = 320
                val defH = when (kind) {
                    WidgetKind.CARD1 -> 160
                    WidgetKind.DAY -> 220
                    WidgetKind.WEEK, WidgetKind.NEXT_WEEK -> 300
                }
                val dpW = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, defW).takeIf { it > 0 } ?: defW
                val dpH = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, defH).takeIf { it > 0 } ?: defH

                val rv = RemoteViews(ctx.packageName, R.layout.widget_image)
                val crispBmp = WidgetRenderer.render(kind, dpW, dpH, density, cfg, data, stale, weather, now, forBinderFallback = false)
                val uri = saveWidgetPng(ctx, id, crispBmp)
                if (uri != null) {
                    rv.setImageViewUri(R.id.widget_img, uri)
                } else {
                    val fbBmp = WidgetRenderer.render(kind, dpW, dpH, density, cfg, data, stale, weather, now, forBinderFallback = true)
                    rv.setImageViewBitmap(R.id.widget_img, fbBmp)
                }
                rv.setOnClickPendingIntent(R.id.widget_root, pending)
                mgr.updateAppWidget(id, rv)
            }
        }

        fun refreshAllWidgets(ctx: Context, cfg: AppConfig, data: JSONObject?, stale: Boolean, weather: JSONObject?) {
            val mgr = AppWidgetManager.getInstance(ctx)
            val providers = listOf(
                Card1WidgetProvider::class.java to WidgetKind.CARD1,
                DayWidgetProvider::class.java to WidgetKind.DAY,
                WeekWidgetProvider::class.java to WidgetKind.WEEK,
                NextWeekWidgetProvider::class.java to WidgetKind.NEXT_WEEK
            )
            for ((cls, kind) in providers) {
                val ids = mgr.getAppWidgetIds(ComponentName(ctx, cls))
                if (ids.isNotEmpty()) renderWidgets(ctx, mgr, ids, kind, cfg, data, stale, weather)
            }
        }
    }
}

class Card1WidgetProvider : BaseKapWidgetProvider(WidgetKind.CARD1)
class DayWidgetProvider : BaseKapWidgetProvider(WidgetKind.DAY)
class WeekWidgetProvider : BaseKapWidgetProvider(WidgetKind.WEEK)
class NextWeekWidgetProvider : BaseKapWidgetProvider(WidgetKind.NEXT_WEEK)
