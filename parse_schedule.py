#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Собирает schedule.json для виджета «Расписание КАП» и шлёт уведомления в Telegram.
"""
import html
import io
import json
import os
import re
import statistics
import sys
from datetime import date, datetime, timedelta, timezone
from html.parser import HTMLParser
from urllib.parse import urljoin

import pdfplumber
import requests

GROUP = os.environ.get("KAP_GROUP", "12 83-24")
GROUP_NUM = GROUP.split()[1].split("-")[0]  # "83"
PAGE_URL = "https://spbkap.ru/students/schedule/uchitelskaya"
FILES_BASE = "https://spbkap.ru/upload/schedule/uchitelskaya/files/"
OUT_FILE = os.environ.get("KAP_OUT", "schedule.json")
DEBUG = "--debug" in sys.argv
TEST_TG = "--test-tg" in sys.argv
TG_TOKEN = os.environ.get("TG_BOT_TOKEN", "").strip()
TG_CHAT_ID = os.environ.get("TG_CHAT_ID", "").strip()
HEADERS = {"User-Agent": "Mozilla/5.0 (kap-schedule-widget)"}

DAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб"]
TIME_RE = re.compile(r"^\d{1,2}\.\d{2}-\d{1,2}\.\d{2}$")
GROUP_A = re.compile(r"^\d{2}$")
GROUP_B = re.compile(r"^\d{1,3}П?-\d{2}$")
TEACHER_RE = re.compile(r"[А-ЯЁ][а-яё]+(?:-[А-ЯЁ][а-яё]+)?\s+[А-ЯЁ]\.\s?[А-ЯЁ]\.")
DATE_RE = re.compile(r"(\d{2})\.(\d{2})\.(\d{4})")


def log(*a):
    if DEBUG:
        print(*a)


# ───────────────────────── Telegram ─────────────────────────
def send_telegram(text):
    if not TG_TOKEN or not TG_CHAT_ID:
        print("Telegram: TG_BOT_TOKEN или TG_CHAT_ID не заданы — пропускаю отправку")
        return
    url = f"https://api.telegram.org/bot{TG_TOKEN}/sendMessage"
    try:
        r = requests.post(
            url,
            json={
                "chat_id": TG_CHAT_ID,
                "text": text[:4000],
                "parse_mode": "HTML",
                "disable_web_page_preview": True,
            },
            timeout=20,
        )
        if not r.ok:
            print(f"Telegram ОШИБКА {r.status_code}: {r.text}")
        else:
            print("Telegram: уведомление отправлено")
    except Exception as e:
        print(f"Telegram ОШИБКА: {e}")


def fmt_date_ru(iso_s):
    d = date.fromisoformat(iso_s)
    wd = DAYS[d.weekday()] if d.weekday() < 6 else "Вс"
    return f"{d:%d.%m} ({wd})"


def notify_changes(old, new):
    """Сравнивает старый и новый JSON и отправляет короткую сводку по актуальным изменениям."""
    if not old:
        return  # первый запуск без старой базы — не спамим

    today = date.today()
    today_iso = today.isoformat()
    this_monday = (today - timedelta(days=today.weekday())).isoformat()
    blocks = []

    # 1. Новые недели или правки в уже выложенной неделе
    old_weeks = {w["start"]: w for w in old.get("weeks", [])}
    for w in new.get("weeks", []):
        st = w["start"]
        if st < this_monday:
            continue
        if st not in old_weeks:
            end_d = date.fromisoformat(st) + timedelta(days=5)
            cnt = len(w.get("lessons", []))
            blocks.append(
                f"📅 <b>Выложили новую неделю!</b>\n"
                f"С {date.fromisoformat(st):%d.%m} по {end_d:%d.%m} · пар: {cnt}"
            )
        elif w.get("lessons") != old_weeks[st].get("lessons"):
            end_d = date.fromisoformat(st) + timedelta(days=5)
            blocks.append(
                f"🔄 <b>Изменилось расписание недели</b> {date.fromisoformat(st):%d.%m}–{end_d:%d.%m}"
            )

    # 2. Новые или изменённые замены (на сегодня и будущие дни)
    old_repl = {(r["date"], r["pair"]): r for r in old.get("replacements", [])}
    repl_lines = []
    for r in new.get("replacements", []):
        if r["date"] < today_iso:
            continue
        key = (r["date"], r["pair"])
        if old_repl.get(key) != r:
            d_txt = fmt_date_ru(r["date"])
            was = html.escape(r.get("was") or "—")
            if r.get("cancelled"):
                repl_lines.append(f"• {d_txt}, {r['pair']} пара: ❌ <b>ОТМЕНА</b> (было: {was})")
            else:
                now_s = html.escape(r.get("now") or "—")
                rm = f", каб. {html.escape(r['room'])}" if r.get("room") else ""
                repl_lines.append(f"• {d_txt}, {r['pair']} пара: <b>{now_s}</b>{rm} <i>(было: {was})</i>")
    if repl_lines:
        blocks.append("⚠️ <b>Замены в расписании:</b>\n" + "\n".join(repl_lines))

    # 3. Новые или изменённые смены кабинетов
    old_rc = {(r["date"], r["pair"]): r for r in old.get("room_changes", [])}
    rc_lines = []
    for r in new.get("room_changes", []):
        if r["date"] < today_iso:
            continue
        key = (r["date"], r["pair"])
        if old_rc.get(key) != r:
            d_txt = fmt_date_ru(r["date"])
            rm = html.escape(str(r.get("room", "")))
            tch = f" ({html.escape(r['teacher'])})" if r.get("teacher") else ""
            rc_lines.append(f"• {d_txt}, {r['pair']} пара → <b>каб. {rm}</b>{tch}")
    if rc_lines:
        blocks.append("🚪 <b>Смена кабинета:</b>\n" + "\n".join(rc_lines))

    # 4. Новые экзамены или файлы экзаменов
    old_ex = {(e["date"], e["time"], e["title"]) for e in old.get("exams", [])}
    ex_lines = []
    for e in new.get("exams", []):
        if e["date"] < today_iso:
            continue
        if (e["date"], e["time"], e["title"]) not in old_ex:
            ex_lines.append(
                f"• {fmt_date_ru(e['date'])} {e['time']} — <b>{html.escape(e['title'])}</b> ({html.escape(e.get('rooms', ''))})"
            )
    if ex_lines:
        blocks.append("📝 <b>Экзамены по ПМ:</b>\n" + "\n".join(ex_lines))

    old_ef = {f["url"] for f in old.get("exam_files", [])}
    ef_lines = [
        f"• <a href=\"{html.escape(f['url'])}\">{html.escape(f['title'] or 'Файл экзаменов')}</a>"
        for f in new.get("exam_files", [])
        if f["url"] not in old_ef
    ]
    if ef_lines:
        blocks.append("📄 <b>Новые файлы экзаменов:</b>\n" + "\n".join(ef_lines))

    if blocks:
        msg = (
            f"🔔 <b>Расписание КАП ({html.escape(GROUP)})</b>\n\n"
            + "\n\n".join(blocks)
            + f'\n\n<a href="{PAGE_URL}">Открыть на сайте</a>'
        )
        send_telegram(msg)


# ───────────────────────── сеть ─────────────────────────
def get(url):
    r = requests.get(requests.utils.requote_uri(url), headers=HEADERS, timeout=40)
    r.raise_for_status()
    return r


class LinkParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.section, self._head, self._a, self.links = "", None, None, []

    def handle_starttag(self, tag, attrs):
        if tag in ("h1", "h2", "h3", "h4"):
            self._head = []
        elif tag == "a":
            href = dict(attrs).get("href") or ""
            if ".pdf" in href.lower():
                self._a = {"href": href, "buf": [], "section": self.section}

    def handle_endtag(self, tag):
        if tag in ("h1", "h2", "h3", "h4") and self._head is not None:
            self.section = " ".join("".join(self._head).split()).lower()
            self._head = None
        elif tag == "a" and self._a:
            self._a["text"] = " ".join("".join(self._a.pop("buf")).split())
            self.links.append(self._a)
            self._a = None

    def handle_data(self, data):
        if self._head is not None:
            self._head.append(data)
        if self._a is not None:
            self._a["buf"].append(data)


def parse_date(s):
    m = DATE_RE.search(s or "")
    if not m:
        return None
    d, mo, y = map(int, m.groups())
    try:
        return date(y, mo, d)
    except ValueError:
        return None


def discover():
    html_txt = get(PAGE_URL).text
    lp = LinkParser()
    lp.feed(html_txt)
    found = {"weeks": {}, "repl": {}, "prof": [], "exam_files": []}
    for l in lp.links:
        url, text, sec = urljoin(PAGE_URL, l["href"]), l["text"], l["section"]
        if "замен" in sec:
            d = parse_date(text) or parse_date(url)
            if d:
                found["repl"][d] = url
        elif "модул" in sec:
            found["prof"].append(url)
        elif "экзамен" in sec:
            found["exam_files"].append({"title": text, "url": url, "date": parse_date(url)})
        elif "занят" in sec or "расписание" in sec:
            d = parse_date(text) or parse_date(url)
            if d:
                found["weeks"][d] = url
    today = date.today()
    monday = today - timedelta(days=today.weekday())
    for k in (-1, 0, 1, 2):
        d = monday + timedelta(weeks=k)
        if d in found["weeks"]:
            continue
        url = f"{FILES_BASE}с {d:%d.%m} Учительская 1.pdf"
        try:
            if requests.head(requests.utils.requote_uri(url), headers=HEADERS, timeout=20,
                             allow_redirects=True).status_code == 200:
                found["weeks"][d] = url
        except requests.RequestException:
            pass
    return found


# ───────────────────────── недельное расписание ─────────────────────────
def group_headers(words):
    res = []
    for w in words:
        if re.fullmatch(r"\d{2} \d{1,3}П?-\d{2}", w["text"]):
            res.append({"text": w["text"], "cx": (w["x0"] + w["x1"]) / 2, "bottom": w["bottom"],
                        "x0": w["x0"], "x1": w["x1"]})
            continue
        if not GROUP_A.match(w["text"]):
            continue
        for n in words:
            if (GROUP_B.match(n["text"]) and abs(n["top"] - w["top"]) < 3
                    and 0 <= n["x0"] - w["x1"] < 8):
                res.append({"text": f'{w["text"]} {n["text"]}', "cx": (w["x0"] + n["x1"]) / 2,
                            "bottom": max(w["bottom"], n["bottom"]), "x0": w["x0"], "x1": n["x1"]})
                break
    return res


def column_span(page, headers, target):
    cx = target["cx"]
    cxs = sorted(h["cx"] for h in headers)
    width = None
    if len(cxs) >= 2:
        width = statistics.median(b - a for a, b in zip(cxs, cxs[1:]))
    edges = sorted({round(e["x0"], 1) for e in page.vertical_edges if e["bottom"] - e["top"] > 100})
    left = [x for x in edges if x < target["x0"] - 1]
    right = [x for x in edges if x > target["x1"] + 1]
    if width:
        L = min(edges, key=lambda x: abs(x - (cx - width / 2)), default=cx - width / 2)
        R = min(edges, key=lambda x: abs(x - (cx + width / 2)), default=cx + width / 2)
        if abs(L - (cx - width / 2)) > width * 0.2:
            L = cx - width / 2
        if abs(R - (cx + width / 2)) > width * 0.2:
            R = cx + width / 2
    elif left and right:
        L = max(left)
        R = min(right, key=lambda x: abs((x - cx) - (cx - L)))
    else:
        raise RuntimeError("не удалось определить границы колонки группы")
    inner = [x for x in edges if L + 0.6 * (R - L) < x < R - 0.03 * (R - L)]
    M = min(inner, key=lambda x: abs(x - (L + 0.8 * (R - L)))) if inner else L + 0.8 * (R - L)
    return L, M, R


def lines_of(ws):
    ws = sorted(ws, key=lambda w: (round(w["top"]), w["x0"]))
    lines, cur, top = [], [], None
    for w in ws:
        if top is None or abs(w["top"] - top) < 3:
            cur.append(w)
            top = w["top"] if top is None else top
        else:
            lines.append(cur)
            cur, top = [w], w["top"]
    if cur:
        lines.append(cur)
    return [" ".join(x["text"] for x in sorted(l, key=lambda w: w["x0"])) for l in lines]


def join_lines(lines):
    out = ""
    for ln in lines:
        if out and ln[:1].islower() and " " not in out.split("\n")[-1].strip() and len(out) > 12:
            out += ln
        else:
            out += (" " if out else "") + ln
    return out.strip()


def clean_cell(text, room_words):
    t = " ".join(text.split())
    if not t or t.lower() == "нет":
        return None
    teachers = TEACHER_RE.findall(t)
    subj = TEACHER_RE.sub(" ", t)
    n_sub = len(re.findall(r"[Гг]р\.?\s*\d", subj))
    subj = re.sub(r"[Гг]р\.?\s*\d\.?", " ", subj)
    subj = " ".join(subj.split()).strip(" .,-")
    return {
        "subject": subj or t,
        "teachers": [" ".join(x.split()) for x in teachers],
        "rooms": [w["text"] for w in sorted(room_words, key=lambda w: (round(w["top"]), w["x0"]))],
        "subgroups": n_sub >= 2,
    }


def parse_week_pdf(data):
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        for page in pdf.pages:
            words = page.extract_words(x_tolerance=2, y_tolerance=2)
            headers = group_headers(words)
            target = next((h for h in headers if h["text"] == GROUP), None)
            if not target:
                continue
            L, M, R = column_span(page, headers, target)
            log(f"  страница {page.page_number}: колонка {L:.0f}..{R:.0f}, кабинеты с {M:.0f}")
            rows = sorted((w for w in words if TIME_RE.match(w["text"])), key=lambda w: w["top"])
            if len(rows) != 36:
                raise RuntimeError(f"ожидал 36 строк времени (6 дней × 6 пар), нашёл {len(rows)}")
            centers = [(w["top"] + w["bottom"]) / 2 for w in rows]
            step = statistics.median(b - a for a, b in zip(centers, centers[1:]))
            cells = {i: {"t": [], "r": []} for i in range(36)}
            for w in words:
                wc = (w["x0"] + w["x1"]) / 2
                cy = (w["top"] + w["bottom"]) / 2
                if not (L - 1 <= wc <= R + 1) or cy < target["bottom"] + 2:
                    continue
                i = min(range(36), key=lambda k: abs(centers[k] - cy))
                if abs(centers[i] - cy) > step * 0.9:
                    continue
                cells[i]["r" if wc >= M else "t"].append(w)
            lessons = []
            for i in range(36):
                c = clean_cell(join_lines(lines_of(cells[i]["t"])), cells[i]["r"])
                if c:
                    lessons.append({"day": i // 6, "pair": i % 6 + 1, **c})
            return lessons
    raise RuntimeError(f"группа {GROUP} не найдена в PDF")


def segments(ws, gap=8):
    ws = sorted(ws, key=lambda w: (round(w["top"]), w["x0"]))
    segs = []
    for w in ws:
        last = segs[-1] if segs else None
        if last and abs(w["top"] - last["top"]) < 3 and 0 <= w["x0"] - last["x1"] < gap:
            last["text"] += " " + w["text"]
            last["x1"] = w["x1"]
        else:
            segs.append({"text": w["text"], "x0": w["x0"], "x1": w["x1"], "top": w["top"]})
    for s in segs:
        s["cx"] = (s["x0"] + s["x1"]) / 2
    return segs


def split_teacher(lines):
    if len(lines) >= 2:
        return join_lines(lines[:-1]), lines[-1]
    return join_lines(lines), ""


# ───────────────────────── замены ─────────────────────────
def parse_replacements(data):
    repl, rooms = [], []
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        for page in pdf.pages:
            words = page.extract_words(x_tolerance=2, y_tolerance=2)
            heads = [h for h in group_headers(words)
                     if any(abs(k["top"] - h["bottom"] + 6) < 8 and k["text"] == "Кабинет" for k in words)]
            heads.sort(key=lambda h: h["bottom"])
            stop = next((w["top"] for w in words if w["text"].upper() == "ЗАМЕНЫ"
                         and any(x["text"].upper().startswith("КАБИНЕТ") and abs(x["top"] - w["top"]) < 3
                                 for x in words)), page.height)
            for i, h in enumerate(heads):
                if h["text"] != GROUP:
                    continue
                y0 = h["bottom"]
                y1 = heads[i + 1]["bottom"] - 14 if i + 1 < len(heads) else stop
                cols = {}
                for name in ("пара", "Было", "Замены", "Кабинет"):
                    c = next((w for w in words if w["text"] == name and abs(w["top"] - y0) < 20), None)
                    if c:
                        cols[name] = (c["x0"] + c["x1"]) / 2
                if len(cols) < 4:
                    continue
                body = [w for w in words if y0 + 8 < w["top"] < y1]
                segs = segments(body)
                starts = sorted(s["top"] for s in segs if re.fullmatch(r"[1-6]", s["text"])
                                and s["cx"] < (cols["пара"] + cols["Было"]) / 2)
                for k, top in enumerate(starts):
                    end = starts[k + 1] - 2 if k + 1 < len(starts) else y1
                    buckets = {n: [] for n in cols}
                    for s in segs:
                        if top - 3 <= s["top"] < end:
                            buckets[min(cols, key=lambda n: abs(cols[n] - s["cx"]))].append(s["text"])
                    pair = int("".join(buckets["пара"]) or 0)
                    was_s, was_t = split_teacher(buckets["Было"])
                    now_s, now_t = split_teacher(buckets["Замены"])
                    repl.append({"pair": pair, "was": was_s, "now": now_s, "now_teacher": now_t,
                                 "cancelled": now_s.lower() == "нет",
                                 "room": " ".join(buckets["Кабинет"])})
            for ln in (page.extract_text() or "").splitlines():
                m = re.search(r"(\S+)\s+(\d)\s*пара\s+гр\.?\s*(\d+)\s+каб\.?\s*(\S+)", ln, re.I)
                if m and m.group(3) == GROUP_NUM:
                    rooms.append({"teacher": m.group(1), "pair": int(m.group(2)), "room": m.group(4)})
    return repl, rooms


# ───────────────────────── экзамены по ПМ ─────────────────────────
EXAM_RE = re.compile(r"(\d{2}\.\d{2}\.\d{4})\s+(\d{2}\.\d{2})\s+(\d{2} \d{1,3}П?-\d{2})\s+(.+?)\s+"
                     r"(Учительская,?\s*\d)\s+(.+)$")


def parse_prof_exams(data):
    res = []
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        for page in pdf.pages:
            for ln in (page.extract_text() or "").splitlines():
                m = EXAM_RE.search(ln.strip())
                if m and m.group(3) == GROUP:
                    d = parse_date(m.group(1))
                    res.append({"date": d.isoformat(), "time": m.group(2).replace(".", ":"),
                                "title": m.group(4).strip(), "place": m.group(5).strip(),
                                "rooms": m.group(6).strip()})
    return res


# ───────────────────────── сборка ─────────────────────────
def short(lessons):
    out = []
    for d in range(6):
        day = [f'{l["pair"]}) {l["subject"]} [{", ".join(l["rooms"])}]' for l in lessons if l["day"] == d]
        out.append(f"    {DAYS[d]}: " + ("; ".join(day) if day else "—"))
    return "\n".join(out)


def main():
    old = {}
    if os.path.exists(OUT_FILE):
        try:
            with open(OUT_FILE, encoding="utf-8") as f:
                old = json.load(f)
        except Exception:
            old = {}
    old_weeks = {w["start"]: w for w in old.get("weeks", [])}

    found = discover()
    print(f'Найдено недель: {sorted(d.isoformat() for d in found["weeks"])}')

    weeks = {}
    for d, url in sorted(found["weeks"].items()):
        try:
            lessons = parse_week_pdf(get(url).content)
            weeks[d.isoformat()] = {"start": d.isoformat(), "lessons": lessons}
            print(f"Неделя с {d:%d.%m}: пар {len(lessons)}")
            log(short(lessons))
        except Exception as e:
            print(f"Неделя с {d:%d.%m}: ОШИБКА {e}")
            if d.isoformat() in old_weeks:
                weeks[d.isoformat()] = old_weeks[d.isoformat()]
    for k, w in old_weeks.items():
        if k not in weeks and date.fromisoformat(k) > date.today() - timedelta(days=21):
            weeks[k] = w

    replacements, room_changes = [], []
    for d, url in sorted(found["repl"].items()):
        try:
            r, rc = parse_replacements(get(url).content)
            replacements += [{"date": d.isoformat(), **x} for x in r]
            room_changes += [{"date": d.isoformat(), **x} for x in rc]
            print(f"Замены на {d:%d.%m}: для группы {len(r)}, кабинеты {len(rc)}")
        except Exception as e:
            print(f"Замены на {d:%d.%m}: ОШИБКА {e}")

    exams = []
    for url in found["prof"]:
        try:
            exams += parse_prof_exams(get(url).content)
        except Exception as e:
            print(f"Экзамены ПМ: ОШИБКА {e}")
    exams.sort(key=lambda x: (x["date"], x["time"]))

    def mine(f):
        name = DATE_RE.sub("", f["url"].split("/")[-1])
        return GROUP in f["title"] or re.search(rf"(?<!\d){GROUP_NUM}(?!\d)", name) is not None

    exam_files = [{"title": f["title"], "url": f["url"], "date": f["date"].isoformat() if f["date"] else None}
                  for f in found["exam_files"] if mine(f)]
    print(f"Экзамены ПМ: {len(exams)}, файлов экзаменов для группы: {len(exam_files)}")

    result = {
        "group": GROUP,
        "weeks": sorted(weeks.values(), key=lambda w: w["start"]),
        "replacements": replacements,
        "room_changes": room_changes,
        "exams": exams,
        "exam_files": exam_files,
    }
    if not any(w["lessons"] for w in result["weeks"]):
        print("Нет ни одной разобранной недели: файл не перезаписываю")
        sys.exit(1)

    old_cmp = {k: v for k, v in old.items() if k != "updated"}
    if old_cmp != result:
        notify_changes(old_cmp, result)
        result["updated"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        with open(OUT_FILE, "w", encoding="utf-8") as f:
            f.write(json.dumps(result, ensure_ascii=False, indent=1))
        print("schedule.json обновлён")
    else:
        print("Изменений нет")

    if TEST_TG:
        send_telegram(
            f"✅ <b>Тест уведомлений пройден!</b>\n"
            f"Группа: {html.escape(GROUP)}\n"
            f"Недель в базе: {len(result['weeks'])}\n"
            f"Бот пришлёт пуш, как только появятся замены или новая неделя."
        )


if __name__ == "__main__":
    main()
