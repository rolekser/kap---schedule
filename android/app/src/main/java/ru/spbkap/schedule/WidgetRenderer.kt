package ru.spbkap.schedule

import android.graphics.*
import org.json.JSONObject
import java.time.Duration
import java.time.LocalDateTime
import kotlin.math.min
import kotlin.math.sqrt

enum class WidgetKind { CARD1, DAY, WEEK, NEXT_WEEK }

object WidgetRenderer {
    private const val GOLD = 0xFFFFD479.toInt()
    private const val MINT = 0xFF7BF1A8.toInt()
    private const val CORAL = 0xFFFF8B8B.toInt()
    private const val WHITE = 0xFFFFFFFF.toInt()

    // Полная чёткость под родную плотность экрана (PNG отдаётся через ContentProvider, лимита Binder 1 МБ нет)
    private fun calcBitmapDims(dpW: Int, dpH: Int, density: Float, forBinderFallback: Boolean = false): Triple<Int, Int, Float> {
        val wDp = dpW.coerceIn(130, 460).toFloat()
        val hDp = dpH.coerceIn(110, 480).toFloat()
        val maxPixels = if (forBinderFallback) 170_000f else 1_150_000f
        val targetScale = if (forBinderFallback) 2.0f else density.coerceIn(2.25f, 3.25f)
        val scale = min(targetScale, sqrt(maxPixels / (wDp * hDp)))
        val pxW = (wDp * scale).toInt().coerceAtLeast(220)
        val pxH = (hDp * scale).toInt().coerceAtLeast(180)
        return Triple(pxW, pxH, scale)
    }

    private fun paint(color: Int, sp: Float, scale: Float, bold: Boolean = false): Paint =
        Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply {
            this.color = color
            textSize = sp * scale
            typeface = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
        }

    private fun alphaColor(color: Int, alpha: Float): Int =
        Color.argb((alpha * 255f).toInt().coerceIn(0, 255), Color.red(color), Color.green(color), Color.blue(color))

    private fun fitText(text: String, p: Paint, maxW: Float): String {
        if (maxW <= 0f || p.measureText(text) <= maxW) return text
        val ellW = p.measureText("…")
        var end = p.breakText(text, true, (maxW - ellW).coerceAtLeast(1f), null)
        if (end < 1) end = 1
        return text.substring(0, end).trimEnd() + "…"
    }

    private fun drawBg(c: Canvas, w: Float, h: Float, s: Float, c1: Int, c2: Int) {
        val r = 20f * s
        val path = Path().apply { addRoundRect(RectF(0f, 0f, w, h), r, r, Path.Direction.CW) }
        c.clipPath(path)
        val bg = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader = LinearGradient(0f, 0f, w, h, c1, c2, Shader.TileMode.CLAMP)
        }
        c.drawRect(0f, 0f, w, h, bg)
    }

    private fun drawBox(c: Canvas, rect: RectF, radius: Float, color: Int) {
        val p = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = color }
        c.drawRoundRect(rect, radius, radius, p)
    }

    private fun drawTextRight(c: Canvas, text: String, rightX: Float, y: Float, p: Paint, maxW: Float) {
        val t = fitText(text, p, maxW)
        c.drawText(t, rightX - p.measureText(t), y, p)
    }

    private fun whenText(l: LessonItem, now: LocalDateTime): String = when {
        !l.end.isAfter(now) -> "закончилась"
        !now.isBefore(l.start) && now.isBefore(l.end) -> "ост. ${ScheduleEngine.humanMins(now, l.end)}"
        l.offset == 0 -> "через ${ScheduleEngine.humanMins(now, l.start)}"
        else -> ScheduleEngine.dayLabel(l)
    }

    fun render(
        kind: WidgetKind,
        dpW: Int,
        dpH: Int,
        density: Float,
        cfg: AppConfig,
        data: JSONObject?,
        stale: Boolean,
        weather: JSONObject?,
        now: LocalDateTime,
        forBinderFallback: Boolean = false
    ): Bitmap {
        val (pxW, pxH, s) = calcBitmapDims(dpW, dpH, density, forBinderFallback)
        val bmp = Bitmap.createBitmap(pxW, pxH, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        val w = pxW.toFloat()
        val h = pxH.toFloat()

        if (cfg.group.isBlank()) {
            drawBg(c, w, h, s, 0xFF1C2434.toInt(), 0xFF111622.toInt())
            val p1 = paint(GOLD, 15.5f, s, true)
            val p2 = paint(alphaColor(WHITE, 0.85f), 11.5f, s, false)
            c.drawText(fitText("Расписание КАП ⚙️", p1, w - 28f * s), 14f * s, h * 0.45f, p1)
            c.drawText(fitText("Нажми, чтобы выбрать группу", p2, w - 28f * s), 14f * s, h * 0.45f + 20f * s, p2)
            return bmp
        }

        if (data == null) {
            drawBg(c, w, h, s, 0xFF232526.toInt(), 0xFF414345.toInt())
            val p1 = paint(WHITE, 14f, s, true)
            val p2 = paint(alphaColor(WHITE, 0.72f), 11f, s, false)
            c.drawText("Нет данных расписания 📡", 14f * s, h * 0.46f, p1)
            c.drawText(fitText("Группа: ${cfg.group} · нажми для обновления", p2, w - 28f * s), 14f * s, h * 0.46f + 18f * s, p2)
            return bmp
        }

        when (kind) {
            WidgetKind.CARD1 -> renderCard1(c, w, h, s, dpH, cfg, data, stale, weather, now)
            WidgetKind.DAY -> renderDay(c, w, h, s, dpH, cfg, data, stale, weather, now)
            WidgetKind.WEEK -> renderWeek(c, w, h, s, dpH, cfg, data, stale, now, 0)
            WidgetKind.NEXT_WEEK -> renderWeek(c, w, h, s, dpH, cfg, data, stale, now, 1)
        }
        return bmp
    }

    private fun renderCard1(c: Canvas, w: Float, h: Float, s: Float, dpH: Int, cfg: AppConfig, data: JSONObject, stale: Boolean, weather: JSONObject?, now: LocalDateTime) {
        val all = ScheduleEngine.buildUpcoming(data, now, cfg.subgroup)
        val current = all.firstOrNull { !now.isBefore(it.start) && now.isBefore(it.end) }
        val next = all.firstOrNull { it.start.isAfter(now) }
        val top = current ?: next

        if (top == null) {
            drawBg(c, w, h, s, 0xFF232526.toInt(), 0xFF414345.toInt())
            val p1 = paint(WHITE, 16f, s, true)
            val p2 = paint(alphaColor(WHITE, 0.75f), 11f, s, false)
            c.drawText("Пар нет 🎉", 14f * s, h * 0.48f, p1)
            c.drawText(fitText(cfg.group, p2, w - 28f * s), 14f * s, h * 0.48f + 18f * s, p2)
            return
        }

        val bot = if (current != null) next else all.firstOrNull { it.start.isAfter(top.start) }
        val leave = ScheduleEngine.getLeaveBanner(all, current, next, now, weather, cfg)
        val th = ScheduleEngine.themeOf(top.name)
        drawBg(c, w, h, s, th.c1, th.c2)

        val pad = 12f * s
        val isTall = dpH >= 210

        if (isTall) {
            var y = pad
            if (leave != null) {
                val bh = 27f * s
                drawBox(c, RectF(pad, y, w - pad, y + bh), 10f * s, alphaColor(Color.BLACK, 0.28f))
                val lp = paint(if (leave.late) CORAL else MINT, 11f, s, true)
                val wp = paint(alphaColor(WHITE, 0.92f), 11f, s, true)
                val ww = if (leave.weather.isNotBlank()) wp.measureText(leave.weather) + 8f * s else 0f
                val by = y + bh * 0.67f
                c.drawText(fitText(leave.text, lp, w - pad * 2 - 16f * s - ww), pad + 9f * s, by, lp)
                if (leave.weather.isNotBlank()) drawTextRight(c, leave.weather, w - pad - 9f * s, by, wp, ww)
                y += bh + 8f * s
            }
            val footH = 19f * s
            val gap = 9f * s
            val boxH = (h - y - pad - footH - gap) / 2f

            fun drawLessonBox(rect: RectF, l: LessonItem, primary: Boolean, head: String) {
                drawBox(c, rect, 14f * s, if (primary) alphaColor(WHITE, 0.14f) else alphaColor(Color.BLACK, 0.24f))
                val lx = rect.left + 12f * s
                val rx = rect.right - 12f * s
                val innerW = rect.width() - 24f * s

                val hp = paint(if (primary && current != null) GOLD else alphaColor(WHITE, 0.72f), 9.5f, s, true)
                val wp = paint(GOLD, 10.5f, s, true)
                val wt = whenText(l, now)
                val ww = wp.measureText(wt) + 6f * s
                val headY = rect.top + 17f * s
                c.drawText(fitText(head + (if (l.changed) " · ⚠ ЗАМЕНА" else "") + (if (primary && stale) " · ОФЛ" else ""), hp, innerW - ww), lx, headY, hp)
                drawTextRight(c, wt, rx, headY, wp, ww)

                val botY = rect.bottom - (if (primary && current != null) 16f * s else 11f * s)
                val midCenterY = (headY + botY) * 0.5f

                val meta = mutableListOf<String>()
                if (l.teachers.isNotEmpty()) meta.add(l.teachers.joinToString(", "))
                if (l.subgroupPicked > 0) meta.add("${l.subgroupPicked} подгр.")
                if (l.was != null) meta.add("было: ${ScheduleEngine.shortName(l.was, 14)}")

                val tp = paint(WHITE, if (primary) 16f else 14.5f, s, true)
                val lth = ScheduleEngine.themeOf(l.name)
                val titleY = if (meta.isNotEmpty()) midCenterY - 2f * s else midCenterY + 4f * s
                c.drawText(fitText("${lth.emoji} ${l.name}", tp, innerW), lx, titleY, tp)

                if (meta.isNotEmpty()) {
                    val mp = paint(alphaColor(WHITE, 0.74f), 10.5f, s, false)
                    c.drawText(fitText(meta.joinToString(" · "), mp, innerW), lx, titleY + 15f * s, mp)
                }

                val tmP = paint(WHITE, if (primary) 16.5f else 15f, s, true)
                val locP = paint(alphaColor(WHITE, 0.92f), 10.5f, s, true)
                val loc = listOfNotNull(l.room.ifBlank { null }, l.place?.short).joinToString(" · ")
                val tmStr = "${l.start.format(ScheduleEngine.HM_FMT)}–${l.end.format(ScheduleEngine.HM_FMT)}"
                c.drawText(tmStr, lx, botY, tmP)
                if (loc.isNotBlank()) {
                    val maxLocW = innerW - tmP.measureText(tmStr) - 10f * s
                    val locFit = fitText(loc, locP, maxLocW)
                    val tw = locP.measureText(locFit)
                    val pillRect = RectF(rx - tw - 12f * s, botY - 12.5f * s, rx, botY + 4f * s)
                    drawBox(c, pillRect, 6f * s, alphaColor(Color.BLACK, 0.24f))
                    c.drawText(locFit, rx - tw - 6f * s, botY, locP)
                }

                if (primary && current != null) {
                    val total = Duration.between(l.start, l.end).toMillis().coerceAtLeast(1L)
                    val passed = Duration.between(l.start, now).toMillis().coerceIn(0L, total)
                    val ratio = (passed.toFloat() / total.toFloat()).coerceIn(0.03f, 1f)
                    val barY = rect.bottom - 7.5f * s
                    drawBox(c, RectF(lx, barY, rx, barY + 3.5f * s), 2f * s, alphaColor(WHITE, 0.22f))
                    drawBox(c, RectF(lx, barY, lx + innerW * ratio, barY + 3.5f * s), 2f * s, GOLD)
                }
            }

            val topHead = if (current != null) "● СЕЙЧАС · ${current.num ?: "★"} ПАРА" else "БЛИЖАЙШАЯ · ${top.num ?: "★"} ПАРА"
            drawLessonBox(RectF(pad, y, w - pad, y + boxH), top, true, topHead)
            y += boxH + gap
            if (bot != null) {
                val botHead = if (bot.offset != top.offset) "${ScheduleEngine.dayLabel(bot).uppercase()} · ${bot.num ?: "★"} ПАРА"
                else "${if (current != null) "СЛЕДУЮЩАЯ" else "ПОТОМ"} · ${bot.num ?: "★"} ПАРА"
                drawLessonBox(RectF(pad, y, w - pad, y + boxH), bot, false, botHead)
            } else {
                drawBox(c, RectF(pad, y, w - pad, y + boxH), 14f * s, alphaColor(Color.BLACK, 0.22f))
                val p1 = paint(alphaColor(WHITE, 0.65f), 9.5f, s, true)
                val p2 = paint(WHITE, 13f, s, true)
                c.drawText("ПОСЛЕ ЭТОЙ ПАРЫ", pad + 12f * s, y + 20f * s, p1)
                c.drawText("Пар больше нет — можно отдыхать 🎉", pad + 12f * s, y + boxH * 0.56f, p2)
            }

            val activeOffset = if (current != null) 0 else top.offset
            val dayList = all.filter { it.offset == activeOffset }
            drawDots(c, pad, h - pad - 5.5f * s, 6f * s, dayList, now)
            if (dayList.isNotEmpty()) {
                val fp = paint(alphaColor(WHITE, 0.82f), 10f, s, true)
                val dTag = if (activeOffset == 0) "Сегодня" else ScheduleEngine.dayLabel(dayList.first())
                val fTxt = "$dTag: ${ScheduleEngine.pluralPairs(dayList.size)} · до ${dayList.last().end.format(ScheduleEngine.HM_FMT)}"
                drawTextRight(c, fTxt, w - pad, h - pad, fp, w * 0.72f)
            }
        } else {
            val gap = 7f * s
            val colW = (w - pad * 2 - gap) / 2f
            fun drawCol(left: Float, l: LessonItem, isLeft: Boolean, head: String) {
                val rect = RectF(left, pad, left + colW, h - pad)
                drawBox(c, rect, 13f * s, if (isLeft) alphaColor(WHITE, 0.13f) else alphaColor(Color.BLACK, 0.24f))
                val lx = rect.left + 8f * s
                val iw = rect.width() - 16f * s
                val hp = paint(if (isLeft && current != null) GOLD else alphaColor(WHITE, 0.72f), 8.5f, s, true)
                c.drawText(fitText(head + (if (l.changed) " ⚠" else ""), hp, iw), lx, rect.top + 15f * s, hp)

                val tp = paint(WHITE, 12.5f, s, true)
                c.drawText(fitText("${ScheduleEngine.themeOf(l.name).emoji} ${l.name}", tp, iw), lx, rect.top + 34f * s, tp)

                val tmP = paint(WHITE, 14f, s, true)
                c.drawText("${l.start.format(ScheduleEngine.HM_FMT)}–${l.end.format(ScheduleEngine.HM_FMT)}", lx, rect.top + 55f * s, tmP)

                if (isLeft && leave != null) {
                    val lvP = paint(if (leave.late) CORAL else MINT, 9.5f, s, true)
                    val lStr = (if (leave.late) "🏃 Пора!" else "🚶 в ${leave.leaveAt.format(ScheduleEngine.HM_FMT)}") +
                        (if (leave.weather.isNotBlank()) " · ${leave.weather}" else "")
                    c.drawText(fitText(lStr, lvP, iw), lx, rect.top + 71f * s, lvP)
                } else {
                    val wp = paint(GOLD, 9.5f, s, true)
                    c.drawText(fitText(whenText(l, now), wp, iw), lx, rect.top + 71f * s, wp)
                }

                val locP = paint(alphaColor(WHITE, 0.88f), 9.5f, s, true)
                val loc = listOfNotNull(l.room.replace("каб. ", "к.").ifBlank { null }, l.place?.short).joinToString(" · ")
                if (loc.isNotBlank()) c.drawText(fitText(loc, locP, iw), lx, rect.bottom - 10f * s, locP)
            }

            val lHead = if (current != null) "● СЕЙЧАС · ${current.num ?: "★"}П" else "БЛИЖАЙШАЯ · ${top.num ?: "★"}П"
            drawCol(pad, top, true, lHead)
            val rightX = pad + colW + gap
            if (bot != null) {
                val rHead = if (bot.offset != top.offset) "${ScheduleEngine.dayLabel(bot).uppercase()} · ${bot.num ?: "★"}П"
                else "${if (current != null) "ДАЛЬШЕ" else "ПОТОМ"} · ${bot.num ?: "★"}П"
                drawCol(rightX, bot, false, rHead)
            } else {
                val rect = RectF(rightX, pad, rightX + colW, h - pad)
                drawBox(c, rect, 13f * s, alphaColor(Color.BLACK, 0.22f))
                val p1 = paint(alphaColor(WHITE, 0.65f), 8.5f, s, true)
                val p2 = paint(WHITE, 11.5f, s, true)
                c.drawText("ПОТОМ", rect.left + 9f * s, rect.top + 16f * s, p1)
                c.drawText("Последняя пара 🎉", rect.left + 9f * s, rect.centerY(), p2)
            }
        }
    }

    private fun drawDots(c: Canvas, startX: Float, y: Float, size: Float, lessons: List<LessonItem>, now: LocalDateTime) {
        var x = startX
        val gap = size * 0.75f
        val actW = size * 3.2f
        for (l in lessons) {
            val cur = !now.isBefore(l.start) && now.isBefore(l.end)
            val done = !l.end.isAfter(now)
            if (cur) {
                drawBox(c, RectF(x, y, x + actW, y + size), size / 2f, alphaColor(WHITE, 0.3f))
                val tot = Duration.between(l.start, l.end).toMillis().coerceAtLeast(1L)
                val pas = Duration.between(l.start, now).toMillis().coerceIn(0L, tot)
                val fw = (actW * pas.toFloat() / tot.toFloat()).coerceAtLeast(size)
                drawBox(c, RectF(x, y, x + fw, y + size), size / 2f, GOLD)
                x += actW + gap
            } else {
                drawBox(c, RectF(x, y, x + size, y + size), size / 2f, alphaColor(WHITE, if (done) 0.9f else 0.32f))
                x += size + gap
            }
        }
    }

    private fun renderDay(c: Canvas, w: Float, h: Float, s: Float, dpH: Int, cfg: AppConfig, data: JSONObject, stale: Boolean, weather: JSONObject?, now: LocalDateTime) {
        drawBg(c, w, h, s, 0xFF1C2434.toInt(), 0xFF111622.toInt())
        val all = ScheduleEngine.buildUpcoming(data, now, cfg.subgroup)
        val today = now.toLocalDate()
        val list = all.filter { it.offset == 0 }
        val next = all.firstOrNull { it.start.isAfter(now) }
        val pad = 11f * s
        val isTall = dpH >= 230

        val hp = paint(GOLD, 9.5f, s, true)
        val rp = paint(alphaColor(WHITE, 0.65f), 9f, s, true)
        val wStr = ScheduleEngine.weatherSummary(weather, 0)
        val dayShort = ScheduleEngine.DAY_SHORT[today.dayOfWeek.value - 1].uppercase()
        c.drawText("СЕГОДНЯ · $dayShort, ${today.format(ScheduleEngine.DM_FMT)}", pad, pad + 10f * s, hp)
        val rightHead = (if (list.isNotEmpty()) "${ScheduleEngine.pluralPairs(list.size)} · до ${list.last().end.format(ScheduleEngine.HM_FMT)}" else "выходной") +
            (if (wStr.isNotBlank()) " · $wStr" else "") + (if (stale) " · офл" else "")
        drawTextRight(c, rightHead.uppercase(), w - pad, pad + 10f * s, rp, w * 0.56f)

        var y = pad + 20f * s
        if (list.isEmpty()) {
            val p1 = paint(WHITE, 15f, s, true)
            c.drawText("Сегодня пар нет 🎉", pad, h * 0.48f, p1)
            if (next != null) {
                val p2 = paint(alphaColor(WHITE, 0.74f), 11f, s, false)
                val ds = ScheduleEngine.DAY_SHORT[next.date.dayOfWeek.value - 1]
                c.drawText(fitText("Дальше: $ds ${next.start.format(ScheduleEngine.HM_FMT)} · ${next.name}", p2, w - pad * 2), pad, h * 0.48f + 18f * s, p2)
            }
            return
        }

        val showTmrwFoot = isTall && list.size <= 4
        val footH = if (showTmrwFoot) 38f * s else 0f
        val availH = (h - y - pad - footH).coerceAtLeast(60f * s)
        val count = list.size.coerceAtMost(6)
        val gap = 4.5f * s
        val rowH = ((availH - gap * (count - 1)) / count).coerceAtMost(if (isTall) 46f * s else 26f * s)

        for (i in 0 until count) {
            val l = list[i]
            val isCur = !now.isBefore(l.start) && now.isBefore(l.end)
            val isNxt = !isCur && next != null && next.start == l.start
            val isDone = !l.end.isAfter(now)
            val dim = if (isDone) 0.42f else 1f
            val rect = RectF(pad, y, w - pad, y + rowH)
            drawBox(c, rect, 8f * s, alphaColor(WHITE, if (isCur) 0.19f else if (isNxt) 0.12f else 0.06f))

            val lx = rect.left + 8f * s
            val rx = rect.right - 8f * s
            val iw = rect.width() - 16f * s
            if (isTall && rowH >= 32f * s) {
                val sp = paint(alphaColor(if (isCur) GOLD else WHITE, dim), 11.5f, s, true)
                val tp = paint(alphaColor(WHITE, if (isDone) 0.4f else 0.88f), 10.5f, s, true)
                val tmStr = "${l.start.format(ScheduleEngine.HM_FMT)}–${l.end.format(ScheduleEngine.HM_FMT)}"
                val tmW = tp.measureText(tmStr) + 6f * s
                c.drawText(fitText("${l.num ?: "★"} · ${ScheduleEngine.themeOf(l.name).emoji} ${if (l.changed) "⚠ " else ""}${l.name}", sp, iw - tmW), lx, rect.top + 15f * s, sp)
                drawTextRight(c, tmStr, rx, rect.top + 15f * s, tp, tmW)

                val mp = paint(alphaColor(WHITE, if (isDone) 0.35f else 0.72f), 9.5f, s, false)
                val loc = listOfNotNull(l.room.ifBlank { null }, l.place?.short, l.teachers.firstOrNull()).joinToString(" · ")
                val wt = if (isCur || isNxt) whenText(l, now) else ""
                val wp = paint(GOLD, 9.5f, s, true)
                val ww = if (wt.isNotBlank()) wp.measureText(wt) + 6f * s else 0f
                c.drawText(fitText(loc.ifBlank { "—" }, mp, iw - ww), lx, rect.bottom - 7f * s, mp)
                if (wt.isNotBlank()) drawTextRight(c, wt, rx, rect.bottom - 7f * s, wp, ww)
            } else {
                val cy = rect.centerY() + 3.5f * s
                val np = paint(if (isCur || isNxt) GOLD else alphaColor(WHITE, if (isDone) 0.35f else 0.7f), 10f, s, true)
                val sp = paint(alphaColor(WHITE, dim), 10.5f, s, true)
                val lp = paint(if (isCur) GOLD else alphaColor(WHITE, if (isDone) 0.35f else 0.78f), 9.5f, s, true)
                val loc = listOfNotNull(l.room.replace("каб. ", "к.").ifBlank { null }, l.place?.short).joinToString(" · ")
                val locW = if (loc.isNotBlank()) lp.measureText(loc) + 6f * s else 0f
                val headStr = "${l.num ?: "★"} ${l.start.format(ScheduleEngine.HM_FMT)} "
                val headW = np.measureText(headStr)
                c.drawText(headStr, lx, cy, np)
                c.drawText(fitText((if (l.changed) "⚠ " else "") + l.name, sp, iw - headW - locW), lx + headW, cy, sp)
                if (loc.isNotBlank()) drawTextRight(c, loc, rx, cy, lp, locW)
            }
            y += rowH + gap
        }

        if (showTmrwFoot) {
            val tmrw = all.filter { it.offset == 1 }
            val td = today.plusDays(1)
            val rect = RectF(pad, h - pad - footH + 4f * s, w - pad, h - pad)
            drawBox(c, rect, 9f * s, alphaColor(WHITE, 0.06f))
            val p1 = paint(alphaColor(WHITE, 0.65f), 8.5f, s, true)
            val p2 = paint(GOLD, 8.5f, s, true)
            c.drawText("ЗАВТРА · ${ScheduleEngine.DAY_SHORT[td.dayOfWeek.value - 1].uppercase()}, ${td.format(ScheduleEngine.DM_FMT)}", rect.left + 8f * s, rect.top + 13f * s, p1)
            val rTxt = if (tmrw.isNotEmpty()) "${ScheduleEngine.pluralPairs(tmrw.size)} · ${tmrw.first().start.format(ScheduleEngine.HM_FMT)}–${tmrw.last().end.format(ScheduleEngine.HM_FMT)}" else "ВЫХОДНОЙ"
            drawTextRight(c, rTxt.uppercase(), rect.right - 8f * s, rect.top + 13f * s, p2, rect.width() * 0.55f)
            if (tmrw.isNotEmpty()) {
                val p3 = paint(alphaColor(WHITE, 0.8f), 9f, s, false)
                val sum = tmrw.joinToString(" · ") { "${it.num ?: "★"}) ${ScheduleEngine.cleanSubject(it.name, true)}" }
                c.drawText(fitText(sum, p3, rect.width() - 16f * s), rect.left + 8f * s, rect.bottom - 7f * s, p3)
            }
        }
    }

    private fun renderWeek(c: Canvas, w: Float, h: Float, s: Float, dpH: Int, cfg: AppConfig, data: JSONObject, stale: Boolean, now: LocalDateTime, weekOffset: Int) {
        if (weekOffset > 0) drawBg(c, w, h, s, 0xFF191B2E.toInt(), 0xFF0E101E.toInt())
        else drawBg(c, w, h, s, 0xFF161D2B.toInt(), 0xFF0E131E.toInt())

        val today = now.toLocalDate()
        val mon = ScheduleEngine.getTargetWeekMonday(data, today).plusWeeks(weekOffset.toLong())
        val sat = mon.plusDays(5)
        val weeksArr = data.optJSONArray("weeks")
        val hasWeek = weeksArr != null && (0 until weeksArr.length()).any { weeksArr.optJSONObject(it)?.optString("start") == mon.toString() }

        val pad = 9f * s
        val hp = paint(if (weekOffset > 0) MINT else GOLD, 9.5f, s, true)
        val rp = paint(alphaColor(WHITE, 0.52f), 8.5f, s, true)
        val title = "${if (weekOffset > 0) "СЛЕД. НЕДЕЛЯ" else "НЕДЕЛЯ"} · ${mon.format(ScheduleEngine.DM_FMT)}–${sat.format(ScheduleEngine.DM_FMT)}"
        c.drawText(title, pad, pad + 10f * s, hp)
        drawTextRight(c, if (stale) "ОФЛАЙН" else cfg.group, w - pad, pad + 10f * s, rp, w * 0.42f)

        if (weekOffset > 0 && !hasWeek) {
            val p1 = paint(WHITE, 14f, s, true)
            val p2 = paint(alphaColor(WHITE, 0.65f), 10.5f, s, false)
            c.drawText("Следующая неделя ещё не выложена ⏳", pad, h * 0.46f, p1)
            c.drawText("Обычно её публикуют в пт или выходные.", pad, h * 0.46f + 18f * s, p2)
            return
        }

        val isTall = dpH >= 200
        val cols = if (isTall) 2 else 3
        val rows = if (isTall) 3 else 2
        val gap = 5.5f * s
        val topY = pad + 18f * s
        val colW = (w - pad * 2 - gap * (cols - 1)) / cols
        val rowH = (h - topY - pad - gap * (rows - 1)) / rows

        for (r in 0 until rows) {
            for (col in 0 until cols) {
                val idx = r * cols + col
                val d = mon.plusDays(idx.toLong())
                val isToday = d == today
                val isPast = d.isBefore(today)
                val lessons = ScheduleEngine.buildDayLessons(data, d, today, cfg.subgroup)

                val bx = pad + col * (colW + gap)
                val by = topY + r * (rowH + gap)
                val rect = RectF(bx, by, bx + colW, by + rowH)
                drawBox(c, rect, 9f * s, alphaColor(WHITE, if (isToday) 0.16f else 0.06f))

                val lx = rect.left + 6f * s
                val rx = rect.right - 6f * s
                val iw = rect.width() - 12f * s
                val dP = paint(if (isToday) GOLD else alphaColor(WHITE, if (isPast) 0.45f else 0.95f), if (isTall) 9f else 7.8f, s, true)
                c.drawText("${ScheduleEngine.DAY_SHORT[idx].uppercase()} ${d.format(ScheduleEngine.DM_FMT)}", lx, rect.top + 12f * s, dP)
                if (lessons.isNotEmpty()) {
                    val cP = paint(alphaColor(WHITE, if (isPast) 0.3f else 0.55f), if (isTall) 8f else 7f, s, true)
                    val span = if (isTall) "${lessons.first().start.format(ScheduleEngine.HM_FMT)}–${lessons.last().end.format(ScheduleEngine.HM_FMT)}" else "${lessons.size}"
                    drawTextRight(c, span, rx, rect.top + 12f * s, cP, iw * 0.5f)
                }

                if (lessons.isEmpty()) {
                    val ep = paint(alphaColor(WHITE, 0.35f), if (isTall) 9.5f else 8f, s, false)
                    c.drawText("выходной", lx, rect.centerY() + 5f * s, ep)
                } else {
                    val cnt = lessons.size.coerceAtMost(6)
                    val avail = rect.height() - 18f * s
                    val step = (avail / cnt).coerceAtMost(13.5f * s)
                    val fSp = if (isTall) (if (cnt >= 6) 8f else if (cnt == 5) 8.6f else 9.3f) else (if (cnt >= 5) 6.8f else 7.5f)
                    var ly = rect.top + 23f * s
                    for (l in lessons.take(6)) {
                        val done = !l.end.isAfter(now)
                        val cur = !now.isBefore(l.start) && now.isBefore(l.end)
                        val np = paint(if (cur || (isToday && !done)) GOLD else alphaColor(WHITE, if (done) 0.35f else 0.65f), fSp, s, true)
                        val sp = paint(alphaColor(WHITE, if (done) 0.4f else 0.95f), fSp, s, true)
                        val lp = paint(if (cur) GOLD else alphaColor(WHITE, if (done) 0.35f else 0.78f), fSp - 0.4f, s, false)

                        val numS = "${l.num ?: "★"} "
                        val numW = np.measureText(numS)
                        val loc = listOfNotNull(l.rawRooms.ifBlank { null }, l.place?.tiny?.ifBlank { null }).joinToString("·")
                        val locW = if (loc.isNotBlank()) lp.measureText(loc) + 4f * s else 0f

                        c.drawText(numS, lx, ly, np)
                        c.drawText(fitText((if (l.changed) "⚠" else "") + ScheduleEngine.cleanSubject(l.name, !isTall), sp, iw - numW - locW), lx + numW, ly, sp)
                        if (loc.isNotBlank()) drawTextRight(c, loc, rx, ly, lp, locW)
                        ly += step
                    }
                }
            }
        }
    }
}
