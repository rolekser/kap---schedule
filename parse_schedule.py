#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Собирает:
  - schedule.json       — лёгкий файл для твоей группы (совместимость + пуши в Telegram)
  - all_schedule.json   — база всех 4 площадок КАП (текущая + след. неделя, замены, экзамены, консультации, архив)
  - groups_index.json   — список всех групп и площадок (для выбора в iOS / Android / Web)
  - history.json        — вечный архив связок «группа -> предметы -> преподы»
  - groups/<slug>.json  — лёгкий индивидуальный файл для каждой группы (для виджетов и пушей)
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
from urllib.parse import unquote, urljoin

import pdfplumber
import requests

GROUP = os.environ.get("KAP_GROUP", "12 83-24")
GROUP_NUM = GROUP.split()[1].split("-")[0]  # "83"
OUT_FILE = os.environ.get("KAP_OUT", "schedule.json")
OUT_ALL_FILE = os.environ.get("KAP_ALL_OUT", "all_schedule.json")
OUT_INDEX_FILE = os.environ.get("KAP_INDEX_OUT", "groups_index.json")
OUT_HISTORY_FILE = os.environ.get("KAP_HISTORY_OUT", "history.json")
GROUPS_DIR = os.environ.get("KAP_GROUPS_DIR", "groups")
TIMETABLES_PAGE = "https://spbkap.ru/students/timetables"
CONSULTATIONS_FALLBACK_PAGE = "https://spbkap.ru/students/schedule/consultations"
DEBUG = "--debug" in sys.argv
TEST_TG = "--test-tg" in sys.argv
TG_TOKEN = os.environ.get("TG_BOT_TOKEN", "").strip()
TG_CHAT_ID = os.environ.get("TG_CHAT_ID", "").strip()
HEADERS = {"User-Agent": "Mozilla/5.0 (kap-schedule-widget)"}

# ─── Наблюдатель за недостающими разделами (поставь False, чтобы убрать полностью) ───
WATCH_NEW_SECTIONS = os.environ.get("WATCH_NEW_SECTIONS", "1") == "1"
WATCH_TARGETS = {
    "uch3": {
        "repl": "Учительская 3 — появились «Замены преподавателей»",
    },
    "baskov": {
        "repl": "Басков — появились «Замены преподавателей»",
    },
}

CAMPUSES = [
    {
        "id": "uch1",
        "name": "Учительская 1/5",
        "short": "Уч. 1/5",
        "page": "https://spbkap.ru/students/schedule/uchitelskaya",
        "files_base": "https://spbkap.ru/upload/schedule/uchitelskaya/files/",
        "fallback_suffix": "Учительская 1.pdf",
        "lat": 60.036,
        "lon": 30.405,
    },
    {
        "id": "uch3",
        "name": "Учительская 3",
        "short": "Уч. 3",
        "page": "https://spbkap.ru/students/schedule/uchitelskaya-3",
        "files_base": "https://spbkap.ru/upload/schedule/uchitelskaya-3/files/",
        "fallback_suffix": "Учительская 3.pdf",
        "lat": 60.036,
        "lon": 30.405,
    },
    {
        "id": "kamen",
        "name": "Каменноостровский",
        "short": "Камень",
        "page": "https://spbkap.ru/students/schedule/kamenoostrovsky",
        "files_base": "https://spbkap.ru/upload/schedule/kamenoostrovsky/files/",
        "fallback_suffix": "Каменноостровский.pdf",
        "lat": 59.966,
        "lon": 30.311,
    },
    {
        "id": "baskov",
        "name": "Басков",
        "short": "Басков",
        "page": "https://spbkap.ru/students/schedule/baskov",
        "files_base": "https://spbkap.ru/upload/schedule/baskov/files/",
        "fallback_suffix": "Басков.pdf",
        "lat": 59.940,
        "lon": 30.358,
    },
]
CAMPUS_BY_ID = {c["id"]: c for c in CAMPUSES}

DAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб"]
PAIR_START_MINS = [9 * 60, 10 * 60 + 40, 12 * 60 + 30, 14 * 60 + 20, 16 * 60, 17 * 60 + 40]
TIME_RE = re.compile(r"^\d{1,2}[.:]\d{2}[-–—]\d{1,2}[.:]\d{2}$")
GROUP_A = re.compile(r"^\d{2}$")
GROUP_B = re.compile(r"^\d{1,3}[А-ЯЁа-яё]{0,2}-\d{2}[А-ЯЁа-яё]?$")
GROUP_FULL_RE = re.compile(r"\b\d{2}\s+\d{1,3}[А-ЯЁа-яё]{0,2}-\d{2}[А-ЯЁа-яё]?\b")
TEACHER_RE = re.compile(
    r"[А-ЯЁ][а-яё]{2,}(?:-[А-ЯЁ][а-яё]+)?\s*[А-ЯЁ]\.\s?[А-ЯЁ](?:\.|(?=\s|$|[,;]))"
)
DATE_ISO_RE = re.compile(r"(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)")
DATE_FULL_RE = re.compile(r"(?<!\d)(\d{1,2})\.(\d{2})\.(\d{4})(?!\d)")
DATE_2Y_RE = re.compile(r"(?<!\d)(\d{1,2})\.(\d{2})\.(\d{2})(?!\d)")
DATE_SHORT_RE = re.compile(r"(?<!\d)(\d{1,2})\.(\d{2})(?!\.\d|\d)")
DATE_RU_RE = re.compile(
    r"\b(\d{1,2})\s+(январ[яь]|феврал[яь]|март[а]?|апрел[яь]|ма[яй]|июн[яь]|"
    r"июл[яь]|август[а]?|сентябр[яь]|октябр[яь]|ноябр[яь]|декабр[яь])(?:\s+(\d{4}))?\b",
    re.I,
)
RU_MONTHS = {
    "янв": 1, "фев": 2, "мар": 3, "апр": 4, "мая": 5, "май": 5,
    "июн": 6, "июл": 7, "авг": 8, "сен": 9, "окт": 10, "ноя": 11, "дек": 12,
}
TIME_SINGLE_RE = re.compile(r"\b(\d{1,2})[.:](\d{2})\b")

IMPOSSIBLE_1_RU = set("бгдеёжзйлмнпртфхцчшщъыьэюБГДЕЁЖЗЙЛМНПРТФХЦЧШЩЭЮ")
COMMON_SHORT_RU = {
    "и", "в", "с", "к", "о", "у", "а", "я",
    "по", "на", "из", "от", "до", "за", "об", "не", "ни", "но", "во", "со", "ко",
    "гр", "пм", "оп", "уп", "лр", "пр", "кп", "кр",
}

TRANSLIT_MAP = {
    "А": "A", "Б": "B", "В": "V", "Г": "G", "Д": "D", "Е": "E", "Ё": "E", "Ж": "ZH",
    "З": "Z", "И": "I", "Й": "Y", "К": "K", "Л": "L", "М": "M", "Н": "N", "О": "O",
    "П": "P", "Р": "R", "С": "S", "Т": "T", "У": "U", "Ф": "F", "Х": "KH", "Ц": "TS",
    "Ч": "CH", "Ш": "SH", "Щ": "SCH", "Ъ": "", "Ы": "Y", "Ь": "", "Э": "E", "Ю": "YU", "Я": "YA",
}

PLACE_PAT = (
    r"(?:(?:ул\.?\s*)?Учительская(?:\s+ул\.?)?|"
    r"Каменноостровский(?:\s+пр\.?)?|"
    r"Басков(?:\s+пер\.?)?)"
    r"[,\s]*(?:д\.?\s*)?\d+[а-яА-ЯёЁ/\-]*"
)
EXAM_PM_RE = re.compile(
    r"(\d{1,2}\.\d{2}\.\d{2,4})\s+(\d{1,2}[.:]\d{2})\s+(\d{2}\s+\d{1,3}[А-ЯЁа-яё]{0,2}-\d{2}[А-ЯЁа-яё]?)\s+(.+?)\s+("
    + PLACE_PAT
    + r")\s+(.+)$",
    re.I,
)
EXAM_PM_FALLBACK_RE = re.compile(
    r"(\d{1,2}\.\d{2}\.\d{2,4})\s+(\d{1,2}[.:]\d{2})\s+(\d{2}\s+\d{1,3}[А-ЯЁа-яё]{0,2}-\d{2}[А-ЯЁа-яё]?)\s+(.+)$",
    re.I,
)


def log(*a):
    if DEBUG:
        print(*a)


def group_slug(name):
    out = []
    for ch in str(name or "").strip().upper():
        if ch in TRANSLIT_MAP:
            out.append(TRANSLIT_MAP[ch])
        elif ch.isascii() and (ch.isalnum() or ch in ("-", "_")):
            out.append(ch)
        elif ch.isspace():
            out.append("_")
    slug = re.sub(r"_+", "_", "".join(out)).strip("_")
    return slug or "group"


def norm_subj_key(s):
    s = str(s or "").lower().replace("ё", "е")
    return re.sub(r"\s+", " ", s).strip().rstrip(".,")


def is_horizontal_char(obj):
    if obj.get("object_type") != "char":
        return True
    if not obj.get("upright", True):
        return False
    mat = obj.get("matrix")
    if mat and len(mat) >= 4:
        if abs(mat[1]) > 0.2 or abs(mat[2]) > 0.2:
            return False
    return True


def fix_spaced_text(text):
    s = " ".join(str(text or "").split())
    if not s:
        return ""

    s = re.sub(r"\s+([.,;:])", r"\1", s)
    s = re.sub(r"\b([А-ЯЁ])\.\s*([А-ЯЁ])\.(?!\w)", r"\1.\2.", s)
    s = re.sub(r"\bМ\s+Д\s+К\.", "МДК.", s)
    s = re.sub(r"\bО\s+П\.", "ОП.", s)
    s = re.sub(r"\bП\s+М\.", "ПМ.", s)
    s = re.sub(r"\bУ\s+П\.", "УП.", s)
    s = re.sub(r"\b([Гг])\s+р\.", r"\1р.", s)
    s = re.sub(r"(?<=\.)\s+(?=\d)", "", s)
    s = re.sub(r"(?<=\d)\s+(?=\d\.)", "", s)
    s = re.sub(r"(?<=\.\d)\s+(?=\d)", "", s)

    toks = s.split()
    has_imp = any(len(t) == 1 and t in IMPOSSIBLE_1_RU for t in toks)
    short_ru = sum(1 for t in toks if len(t) <= 2 and re.fullmatch(r"[А-ЯЁа-яё]+", t))

    if has_imp or short_ru >= 3:
        merged = []
        merged_from_frag = []
        n = len(toks)
        for i, cur in enumerate(toks):
            if not merged:
                merged.append(cur)
                merged_from_frag.append(len(cur) <= 2)
                continue
            prev = merged[-1]
            prev_frag = merged_from_frag[-1]
            nxt = toks[i + 1] if i + 1 < n else ""

            prev_ru = bool(re.fullmatch(r"[А-ЯЁа-яё]+", prev))
            cur_ru = bool(re.fullmatch(r"[А-ЯЁа-яё]+", cur))
            should_glue = False

            if prev_ru and cur_ru:
                if prev.isupper() and cur.isupper() and len(cur) == 1:
                    if not (len(prev) == 1 and nxt and nxt[0].islower()):
                        should_glue = True
                elif cur.islower() and not (prev.isupper() and len(prev) >= 2):
                    if len(prev) == 1 and prev in IMPOSSIBLE_1_RU:
                        should_glue = True
                    elif len(cur) == 1 and cur in IMPOSSIBLE_1_RU:
                        should_glue = True
                    elif len(cur) <= 2 and cur not in COMMON_SHORT_RU:
                        should_glue = True
                    elif len(cur) <= 2 and cur in COMMON_SHORT_RU:
                        nxt_is_frag = bool(
                            nxt
                            and re.fullmatch(r"[а-яё]{1,2}", nxt)
                            and (len(nxt) == 1 and nxt in IMPOSSIBLE_1_RU or nxt not in COMMON_SHORT_RU)
                        )
                        if prev_frag or nxt_is_frag:
                            should_glue = True
                        elif len(cur) == 1 and cur in ("а", "я", "в", "у") and (not nxt or not nxt[0].islower()):
                            should_glue = True

            if should_glue:
                merged[-1] = prev + cur
                merged_from_frag[-1] = True
            else:
                merged.append(cur)
                merged_from_frag.append(len(cur) <= 2)
        s = " ".join(merged)

    s = re.sub(r"([а-яё]{2})([А-ЯЁ])", r"\1 \2", s)
    s = re.sub(r"([Гг]р\.?\s*\d\.?)([А-ЯЁа-яё])", r"\1 \2", s)
    s = re.sub(r"(\.\d{2})([А-ЯЁ])", r"\1 \2", s)
    s = re.sub(r"\b([А-ЯЁ])\.\s*([А-ЯЁ])\.(?!\w)", r"\1.\2.", s)
    return " ".join(s.split())


def norm_teacher(name):
    s = " ".join(str(name or "").split()).strip(" ,;")
    s = re.sub(r"([а-яё])([А-ЯЁ]\.)", r"\1 \2", s)
    s = re.sub(r"([А-ЯЁ])\.\s+([А-ЯЁ])\.?", r"\1.\2.", s)
    s = re.sub(r"(\s[А-ЯЁ]\.[А-ЯЁ])$", r"\1.", s)
    return s


def fio_to_short(fio):
    """'Гераськин Андрей Николаевич' -> 'Гераськин А.Н.'"""
    s = " ".join(str(fio or "").split()).strip(" ,;")
    if not s:
        return ""
    m = TEACHER_RE.search(s)
    if m:
        return norm_teacher(m.group(0))
    parts = s.split()
    if len(parts) >= 3 and re.match(r"^[А-ЯЁа-яё\-]+$", parts[0]):
        return f"{parts[0]} {parts[1][0].upper()}.{parts[2][0].upper()}."
    if len(parts) == 2 and re.match(r"^[А-ЯЁа-яё\-]+$", parts[0]):
        return f"{parts[0]} {parts[1][0].upper()}."
    return s


def extract_teachers(text):
    seen, out = set(), []
    for m in TEACHER_RE.findall(text or ""):
        nt = norm_teacher(m)
        if nt and nt not in seen:
            seen.add(nt)
            out.append(nt)
    return out


def group_num_of(group_name):
    parts = str(group_name or "").split()
    tail = parts[1] if len(parts) >= 2 else (parts[0] if parts else "")
    return tail.split("-")[0].upper()


def same_campus_zone(c1, c2):
    if c1 == c2:
        return True
    return c1 in ("uch1", "uch3") and c2 in ("uch1", "uch3")


def campus_id_from_text(txt):
    low = str(txt or "").lower()
    if "камен" in low:
        return "kamen"
    if "баск" in low:
        return "baskov"
    if "учительск" in low:
        if "1/5" in low or re.search(r"(?:д\.?\s*|,\s*)1(?!\d)", low):
            return "uch1"
        if re.search(r"(?:д\.?\s*|,\s*)3(?!\d)", low):
            return "uch3"
        return "uch1"
    return "uch1"


def record_history(hist_groups, gname, subj, teachers, date_iso, cid):
    gname = str(gname or "").strip()
    subj = fix_spaced_text(subj).strip(" .,-")
    if not gname or not subj or subj.lower() in ("нет", "-", "—"):
        return
    sk = norm_subj_key(subj)
    if not sk or len(sk) < 2:
        return
    g_dict = hist_groups.setdefault(gname, {})
    item = g_dict.get(sk)
    if not item:
        item = {"n": subj, "c": cid, "l": date_iso, "t": {}}
        g_dict[sk] = item
    else:
        if date_iso >= (item.get("l") or ""):
            item["l"] = date_iso
            item["c"] = cid
            if len(subj) >= len(item.get("n") or ""):
                item["n"] = subj
        elif len(subj) > len(item.get("n") or ""):
            item["n"] = subj
    t_map = item.setdefault("t", {})
    for t in teachers or []:
        nt = norm_teacher(t)
        if nt and date_iso >= t_map.get(nt, ""):
            t_map[nt] = date_iso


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


def notify_changes(old, new, new_section_alerts):
    today = date.today()
    today_iso = today.isoformat()
    this_monday = (today - timedelta(days=today.weekday())).isoformat()
    blocks = []

    if old:
        old_campus = old.get("campus")
        new_campus = new.get("campus")
        if old_campus and new_campus and old_campus != new_campus:
            cname = CAMPUS_BY_ID.get(new_campus, {}).get("name", new_campus)
            blocks.append(f"📍 <b>Группа {html.escape(GROUP)} теперь на площадке:</b> {html.escape(cname)}")

        old_weeks = {w["start"]: w for w in old.get("weeks", [])}
        for w in new.get("weeks", []):
            st = w["start"]
            if st < this_monday:
                continue
            cname = CAMPUS_BY_ID.get(w.get("campus", ""), {}).get("short", "")
            ctag = f" ({html.escape(cname)})" if cname else ""
            if st not in old_weeks:
                end_d = date.fromisoformat(st) + timedelta(days=5)
                cnt = len(w.get("lessons", []))
                blocks.append(
                    f"📅 <b>Выложили новую неделю!</b>{ctag}\n"
                    f"С {date.fromisoformat(st):%d.%m} по {end_d:%d.%m} · пар: {cnt}"
                )
            elif w.get("lessons") != old_weeks[st].get("lessons"):
                end_d = date.fromisoformat(st) + timedelta(days=5)
                blocks.append(
                    f"🔄 <b>Изменилось расписание недели</b> {date.fromisoformat(st):%d.%m}–{end_d:%d.%m}{ctag}"
                )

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

        old_ex = {(e["date"], e.get("time", ""), e["title"]) for e in old.get("exams", [])}
        ex_lines = []
        for e in new.get("exams", []):
            if e["date"] < today_iso:
                continue
            if (e["date"], e.get("time", ""), e["title"]) not in old_ex:
                tm = f" {e['time']}" if e.get("time") else ""
                rm = f" ({html.escape(e['rooms'])})" if e.get("rooms") else ""
                ex_lines.append(f"• {fmt_date_ru(e['date'])}{tm} — <b>{html.escape(e['title'])}</b>{rm}")
        if ex_lines:
            blocks.append("📝 <b>Экзамены:</b>\n" + "\n".join(ex_lines))

        old_ef = {f["url"] for f in old.get("exam_files", [])}
        ef_lines = [
            f'• <a href="{html.escape(f["url"])}">{html.escape(f["title"] or "Файл экзаменов")}</a>'
            for f in new.get("exam_files", [])
            if f["url"] not in old_ef
        ]
        if ef_lines:
            blocks.append("📄 <b>Новые файлы экзаменов:</b>\n" + "\n".join(ef_lines))

    if new_section_alerts:
        al_lines = [f"• {html.escape(a['text'])}" for a in new_section_alerts]
        blocks.append(
            "🆕 <b>Новые разделы на сайте КАП:</b>\n"
            + "\n".join(al_lines)
            + "\n<i>Отключить напоминание: WATCH_NEW_SECTIONS = False в parse_schedule.py</i>"
        )

    if blocks:
        page_url = CAMPUS_BY_ID.get(new.get("campus", "uch1"), CAMPUSES[0])["page"]
        msg = (
            f"🔔 <b>Расписание КАП ({html.escape(GROUP)})</b>\n\n"
            + "\n\n".join(blocks)
            + f'\n\n<a href="{page_url}">Открыть на сайте</a>'
        )
        send_telegram(msg)


# ───────────────────────── сеть и парсинг страниц ─────────────────────────
def get(url):
    r = requests.get(requests.utils.requote_uri(url), headers=HEADERS, timeout=40)
    r.raise_for_status()
    return r


class LinkParser(HTMLParser):
    def __init__(self, all_links=False):
        super().__init__()
        self.all_links = all_links
        self.section, self._head, self._a, self.links = "", None, None, []

    def handle_starttag(self, tag, attrs):
        if tag in ("h1", "h2", "h3", "h4"):
            self._head = []
        elif tag == "a":
            href = dict(attrs).get("href") or ""
            if self.all_links or ".pdf" in href.lower():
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


def nearest_year_date(d, mo):
    today = date.today()
    cands = []
    for y in (today.year - 1, today.year, today.year + 1):
        try:
            cands.append(date(y, mo, d))
        except ValueError:
            pass
    return min(cands, key=lambda x: abs((x - today).days)) if cands else None


def parse_date(s):
    if not s:
        return None
    s = unquote(str(s))
    m = DATE_ISO_RE.search(s)
    if m:
        y, mo, d = map(int, m.groups())
        try:
            return date(y, mo, d)
        except ValueError:
            pass
    m = DATE_FULL_RE.search(s)
    if m:
        d, mo, y = map(int, m.groups())
        try:
            return date(y, mo, d)
        except ValueError:
            pass
    m = DATE_2Y_RE.search(s)
    if m:
        d, mo, y2 = map(int, m.groups())
        try:
            return date(2000 + y2, mo, d)
        except ValueError:
            pass
    m = DATE_RU_RE.search(s)
    if m:
        d = int(m.group(1))
        mo = RU_MONTHS.get(m.group(2).lower()[:3])
        if mo:
            if m.group(3):
                try:
                    return date(int(m.group(3)), mo, d)
                except ValueError:
                    pass
            return nearest_year_date(d, mo)
    m = DATE_SHORT_RE.search(s)
    if m:
        d, mo = map(int, m.groups())
        return nearest_year_date(d, mo)
    return None


def classify_pdf(url, text, sec):
    dec_url = unquote(url)
    u_low = dec_url.lower()
    fname = u_low.split("/")[-1]

    if "/exams_prof/" in u_low:
        return "prof"
    if "/exams/" in u_low:
        return "exam"
    if "/prof_replacements/" in u_low or "/replacements/" in u_low:
        return "repl"
    if "/files/" in u_low:
        return "repl" if "замен" in fname else "week"

    if "пм_" in fname or "модул" in fname:
        return "prof"
    if "рэ_" in fname or "экзам" in fname:
        return "exam"
    if "замен" in fname:
        return "repl"

    if "модул" in sec:
        return "prof"
    if "экзамен" in sec:
        return "exam"
    if "замен" in sec:
        return "repl"
    if "занят" in sec or "расписание" in sec:
        return "week"
    return None


def discover_campus(campus):
    page_url = campus["page"]
    html_txt = get(page_url).text
    lp = LinkParser()
    lp.feed(html_txt)
    found = {"weeks": {}, "repl": {}, "prof": [], "exam_files": []}
    seen_prof, seen_ef = set(), set()

    for l in lp.links:
        url = urljoin(page_url, l["href"])
        dec_url = unquote(url)
        text = l["text"] or unquote(url.split("/")[-1])
        kind = classify_pdf(url, text, l["section"])

        if kind == "repl":
            d = parse_date(text) or parse_date(dec_url)
            if d:
                found["repl"][d] = url
        elif kind == "prof":
            if url not in seen_prof:
                seen_prof.add(url)
                found["prof"].append({"title": text, "url": url})
        elif kind == "exam":
            if url not in seen_ef:
                seen_ef.add(url)
                found["exam_files"].append(
                    {"title": text, "url": url, "date": parse_date(dec_url)}
                )
        elif kind == "week":
            d = parse_date(text) or parse_date(dec_url)
            if d:
                found["weeks"][d] = url

    today = date.today()
    monday = today - timedelta(days=today.weekday())
    for k in (0, 1):
        d = monday + timedelta(weeks=k)
        if d in found["weeks"]:
            continue
        url = f"{campus['files_base']}с {d:%d.%m} {campus['fallback_suffix']}"
        try:
            if requests.head(
                requests.utils.requote_uri(url), headers=HEADERS, timeout=15, allow_redirects=True
            ).status_code == 200:
                found["weeks"][d] = url
        except requests.RequestException:
            pass

    if DEBUG:
        for d, u in sorted(found["repl"].items()):
            log(f"    [repl] {d}: {unquote(u.split('/')[-1])}")
        for x in found["prof"]:
            log(f"    [prof] {unquote(x['url'].split('/')[-1])}")
        for x in found["exam_files"][:5]:
            log(f"    [exam] {unquote(x['url'].split('/')[-1])}")
        if len(found["exam_files"]) > 5:
            log(f"    [exam] ... всего {len(found['exam_files'])} файлов")

    return found


# ───────────────────────── консультации ─────────────────────────
def discover_consultations():
    """Ищет PDF-файлы графика консультаций через /students/timetables и /students/schedule/consultations."""
    pdf_files = []
    seen_pdf = set()
    pages_to_check = []

    try:
        lp = LinkParser(all_links=True)
        lp.feed(get(TIMETABLES_PAGE).text)
        for l in lp.links:
            href = l["href"]
            txt = l["text"]
            full_u = urljoin(TIMETABLES_PAGE, href)
            low_u = unquote(full_u).lower()
            if "консультац" in txt.lower() or "consult" in low_u:
                if ".pdf" in low_u:
                    if full_u not in seen_pdf:
                        seen_pdf.add(full_u)
                        pdf_files.append({"title": txt or unquote(full_u.split("/")[-1]), "url": full_u})
                elif full_u not in pages_to_check:
                    pages_to_check.append(full_u)
    except Exception as e:
        print(f"  Консультации: ошибка загрузки {TIMETABLES_PAGE}: {e}")

    if CONSULTATIONS_FALLBACK_PAGE not in pages_to_check:
        pages_to_check.append(CONSULTATIONS_FALLBACK_PAGE)

    for p_url in pages_to_check:
        try:
            lp2 = LinkParser(all_links=False)
            lp2.feed(get(p_url).text)
            for l in lp2.links:
                full_u = urljoin(p_url, l["href"])
                low_u = unquote(full_u).lower()
                if full_u not in seen_pdf and ("consult" in low_u or "консультац" in low_u or "консультац" in l["text"].lower() or p_url == CONSULTATIONS_FALLBACK_PAGE):
                    seen_pdf.add(full_u)
                    pdf_files.append({"title": l["text"] or unquote(full_u.split("/")[-1]), "url": full_u})
        except Exception as e:
            log(f"  Консультации: пропуск {p_url}: {e}")

    return pdf_files


def extract_consult_groups(raw):
    s = " ".join(str(raw or "").split()).strip()
    low = s.lower()
    if not s or "все" in low:
        return True, []
    nums = []

    def add_num(v):
        v = str(v or "").strip().upper()
        if v and v not in nums:
            nums.append(v)

    rest = s
    for m in GROUP_FULL_RE.finditer(s):
        add_num(group_num_of(m.group(0)))
        rest = rest.replace(m.group(0), " ")
    for m in re.finditer(r"\b(\d{1,3}[А-ЯЁа-яё]{0,2})-\d{2}[А-ЯЁа-яё]?\b", rest):
        add_num(m.group(1))
        rest = rest.replace(m.group(0), " ")
    for tok in re.findall(r"(?<!\d)(\d{1,3}[А-ЯЁа-яё]{0,2})(?!\d)", rest):
        if tok.isdigit() and int(tok) >= 2000:
            continue
        add_num(tok)
    return False, nums


def clean_consult_room(raw):
    s = " ".join(str(raw or "").split()).strip()
    m = re.fullmatch(r"(?:кабинет|каб\.?)\s*([0-9А-ЯЁа-яё/\-]+)", s, re.I)
    return m.group(1) if m else s


def parse_consultations_pdf(data):
    """Разбирает таблицу «График консультаций» (6 колонок: ФИО, Площадка, Дата, Время, Группы, Аудитория)."""
    items = []
    full_names = {}
    seen = set()

    with pdfplumber.open(io.BytesIO(data)) as pdf:
        for page in pdf.pages:
            for tbl in page.extract_tables() or []:
                for row in tbl:
                    if not row or len(row) < 4:
                        continue
                    cells = [" ".join((c or "").split()) for c in row]
                    if not any(cells):
                        continue
                    first_low = cells[0].lower()
                    if "фио" in first_low or "преподавател" in first_low:
                        continue

                    fio = cells[0].strip()
                    place_raw = cells[1].strip() if len(cells) > 1 else ""
                    date_raw = cells[2].strip() if len(cells) > 2 else ""
                    time_raw = cells[3].strip() if len(cells) > 3 else ""
                    groups_raw = cells[4].strip() if len(cells) > 4 else ""
                    room_raw = cells[5].strip() if len(cells) > 5 else ""

                    d = parse_date(date_raw) or parse_date(time_raw)
                    if not fio or not d:
                        continue

                    short_t = fio_to_short(fio)
                    if short_t and len(fio.split()) >= 2:
                        full_names[short_t] = fio

                    cid = campus_id_from_text(place_raw + " " + room_raw)
                    for_all, g_nums = extract_consult_groups(groups_raw)
                    room = clean_consult_room(room_raw)

                    key = (d.isoformat(), short_t, time_raw, room, groups_raw)
                    if key in seen:
                        continue
                    seen.add(key)

                    items.append(
                        {
                            "date": d.isoformat(),
                            "time": time_raw,
                            "teacher": short_t,
                            "teacher_full": fio,
                            "campus": cid,
                            "place": place_raw or CAMPUS_BY_ID.get(cid, {}).get("name", ""),
                            "groups": groups_raw or "Все",
                            "group_nums": g_nums,
                            "for_all": for_all,
                            "room": room,
                        }
                    )
    return items, full_names


# ───────────────────────── недельное расписание (все группы) ─────────────────────────
def group_headers(words):
    res = []
    used = set()
    for idx, w in enumerate(words):
        if re.fullmatch(r"\d{2}\s+\d{1,3}[А-ЯЁа-яё]{0,2}-\d{2}[А-ЯЁа-яё]?", w["text"]):
            res.append(
                {
                    "text": " ".join(w["text"].split()),
                    "cx": (w["x0"] + w["x1"]) / 2,
                    "top": w["top"],
                    "bottom": w["bottom"],
                    "x0": w["x0"],
                    "x1": w["x1"],
                }
            )
            used.add(idx)
            continue
        if not GROUP_A.match(w["text"]):
            continue
        best = None
        for j, n in enumerate(words):
            if j in used or not GROUP_B.match(n["text"]):
                continue
            if abs(n["top"] - w["top"]) < 4 and 0 <= n["x0"] - w["x1"] < 10:
                if best is None or n["x0"] < best[1]["x0"]:
                    best = (j, n)
        if best:
            j, n = best
            used.add(idx)
            used.add(j)
            res.append(
                {
                    "text": f'{w["text"]} {n["text"]}',
                    "cx": (w["x0"] + n["x1"]) / 2,
                    "top": min(w["top"], n["top"]),
                    "bottom": max(w["bottom"], n["bottom"]),
                    "x0": w["x0"],
                    "x1": n["x1"],
                }
            )
    res.sort(key=lambda h: (round(h["top"] / 10), h["cx"]))
    return res


def column_spans_all(page, headers):
    ordered = sorted(enumerate(headers), key=lambda x: x[1]["cx"])
    cxs = [h["cx"] for _, h in ordered]
    width = statistics.median(b - a for a, b in zip(cxs, cxs[1:])) if len(cxs) >= 2 else None
    edges = sorted({round(e["x0"], 1) for e in page.vertical_edges if e["bottom"] - e["top"] > 80})

    spans = {}
    for pos, (orig_i, h) in enumerate(ordered):
        cx = h["cx"]
        left_lim = (cxs[pos - 1] + cx) / 2 if pos > 0 else (cx - (width / 2 if width else 80))
        right_lim = (cx + cxs[pos + 1]) / 2 if pos + 1 < len(cxs) else (cx + (width / 2 if width else 80))

        if width:
            est_l, est_r = cx - width / 2, cx + width / 2
            L = min(edges, key=lambda x: abs(x - est_l), default=est_l)
            R = min(edges, key=lambda x: abs(x - est_r), default=est_r)
            if abs(L - est_l) > width * 0.25:
                L = est_l
            if abs(R - est_r) > width * 0.25:
                R = est_r
        else:
            left_e = [x for x in edges if x < h["x0"] - 1]
            right_e = [x for x in edges if x > h["x1"] + 1]
            L = max(left_e) if left_e else left_lim
            R = min(right_e, key=lambda x: abs((x - cx) - (cx - L))) if right_e else right_lim

        if pos > 0:
            L = max(L, left_lim - 2)
        if pos + 1 < len(cxs):
            R = min(R, right_lim + 2)

        inner = [x for x in edges if L + 0.6 * (R - L) < x < R - 0.03 * (R - L)]
        M = min(inner, key=lambda x: abs(x - (L + 0.8 * (R - L)))) if inner else L + 0.8 * (R - L)
        spans[orig_i] = (L, M, R)
    return spans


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

    out = []
    for line in lines:
        line = sorted(line, key=lambda w: w["x0"])
        hs = [w["bottom"] - w["top"] for w in line if w["bottom"] > w["top"]]
        lh = statistics.median(hs) if hs else 9.0
        broken_line = any(len(w["text"]) == 1 and w["text"] in IMPOSSIBLE_1_RU for w in line)

        s = line[0]["text"]
        prev = line[0]
        for w in line[1:]:
            gap = w["x0"] - prev["x1"]
            txt = w["text"]
            both_long = len(prev["text"]) >= 3 and len(txt) >= 3
            if both_long:
                thr = lh * 0.07
            else:
                thr = lh * (0.32 if broken_line else 0.20)
            if gap < thr or (txt in (".", ",", ":", ";") and gap < lh * 0.45):
                s += txt
            else:
                s += " " + txt
            prev = w
        out.append(s)
    return out


def join_lines(lines):
    out = ""
    for ln in lines:
        if out and ln[:1].islower() and " " not in out.split("\n")[-1].strip() and len(out) > 12:
            out += ln
        else:
            out += (" " if out else "") + ln
    return out.strip()


def clean_cell(text, room_words):
    t = fix_spaced_text(text)
    if not t or t.lower() in ("нет", "-", "—"):
        return None
    teachers = extract_teachers(t)
    subj = TEACHER_RE.sub(" ", t)
    n_sub = len(re.findall(r"[Гг]р\.?\s*\d", subj))
    subj = re.sub(r"[Гг]р\.?\s*\d\.?", " ", subj)
    subj = " ".join(subj.split()).strip(" .,-")
    rooms = [w["text"] for w in sorted(room_words, key=lambda w: (round(w["top"]), w["x0"]))]
    rooms = [r for r in rooms if r.lower() not in ("нет", "-", "—")]
    return {
        "subject": subj or t,
        "teachers": teachers,
        "rooms": rooms,
        "subgroups": n_sub >= 2,
    }


def infer_day_pair_slots(rows):
    if len(rows) == 36:
        return [(i // 6, i % 6 + 1) for i in range(36)]
    slots = []
    cur_day = 0
    prev_pair = 0
    for w in rows:
        m = TIME_SINGLE_RE.search(w["text"])
        if m:
            mins = int(m.group(1)) * 60 + int(m.group(2))
            pair = min(range(len(PAIR_START_MINS)), key=lambda k: abs(PAIR_START_MINS[k] - mins)) + 1
        else:
            pair = prev_pair + 1 if prev_pair < 6 else 1
        if prev_pair and pair <= prev_pair:
            cur_day += 1
        slots.append((cur_day, pair))
        prev_pair = pair
    return slots


def parse_week_pdf_all(data):
    groups_map = {}
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        for page in pdf.pages:
            page_h = page.filter(is_horizontal_char)
            words = page_h.extract_words(x_tolerance=2, y_tolerance=2)
            rows = sorted((w for w in words if TIME_RE.match(w["text"])), key=lambda w: w["top"])
            if len(rows) < 6:
                continue
            first_row_top = rows[0]["top"]
            headers = [h for h in group_headers(words) if h["top"] < first_row_top + 10]
            if not headers:
                continue

            spans = column_spans_all(page, headers)
            slots = infer_day_pair_slots(rows)
            centers = [(w["top"] + w["bottom"]) / 2 for w in rows]
            step = statistics.median(b - a for a, b in zip(centers, centers[1:])) if len(centers) >= 2 else 18
            n_rows = len(rows)

            per_hdr_cells = {idx: {i: {"t": [], "r": []} for i in range(n_rows)} for idx in range(len(headers))}
            min_header_bottom = min(h["bottom"] for h in headers)

            for w in words:
                cy = (w["top"] + w["bottom"]) / 2
                if cy < min_header_bottom + 1:
                    continue
                wc = (w["x0"] + w["x1"]) / 2
                row_i = min(range(n_rows), key=lambda k: abs(centers[k] - cy))
                if abs(centers[row_i] - cy) > step * 0.9:
                    continue
                for idx, h in enumerate(headers):
                    if cy < h["bottom"] + 2:
                        continue
                    L, M, R = spans[idx]
                    if L - 1 <= wc <= R + 1:
                        per_hdr_cells[idx][row_i]["r" if wc >= M else "t"].append(w)
                        break

            for idx, h in enumerate(headers):
                gname = h["text"]
                lessons = []
                for row_i in range(n_rows):
                    day_i, pair_n = slots[row_i]
                    if day_i > 5:
                        continue
                    c = clean_cell(
                        join_lines(lines_of(per_hdr_cells[idx][row_i]["t"])),
                        per_hdr_cells[idx][row_i]["r"],
                    )
                    if c:
                        lessons.append({"day": day_i, "pair": pair_n, **c})
                if lessons or gname not in groups_map:
                    groups_map[gname] = lessons
    return groups_map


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


def split_subject_teacher(lines):
    raw = fix_spaced_text(join_lines(lines))
    teachers = extract_teachers(raw)
    if teachers:
        subj = " ".join(TEACHER_RE.sub(" ", raw).split()).strip(" .,-")
        return subj or raw, teachers[0]
    if len(lines) >= 2:
        return fix_spaced_text(join_lines(lines[:-1])), norm_teacher(fix_spaced_text(lines[-1]))
    return raw, ""


# ───────────────────────── замены (все группы) ─────────────────────────
def parse_replacements_all(data):
    repl, rooms = [], []
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        for page in pdf.pages:
            page_h = page.filter(is_horizontal_char)
            words = page_h.extract_words(x_tolerance=2, y_tolerance=2)
            heads = [
                h
                for h in group_headers(words)
                if any(abs(k["top"] - h["bottom"] + 6) < 12 and k["text"].lower() == "кабинет" for k in words)
            ]
            heads.sort(key=lambda h: h["bottom"])
            stop = next(
                (
                    w["top"]
                    for w in words
                    if w["text"].upper() == "ЗАМЕНЫ"
                    and any(
                        x["text"].upper().startswith("КАБИНЕТ") and abs(x["top"] - w["top"]) < 4
                        for x in words
                    )
                ),
                page.height,
            )
            for i, h in enumerate(heads):
                y0 = h["bottom"]
                y1 = heads[i + 1]["bottom"] - 14 if i + 1 < len(heads) else stop
                cols = {}
                for name in ("пара", "Было", "Замены", "Кабинет"):
                    c = next(
                        (w for w in words if w["text"].lower() == name.lower() and abs(w["top"] - y0) < 22),
                        None,
                    )
                    if c:
                        cols[name] = (c["x0"] + c["x1"]) / 2
                if len(cols) < 4:
                    continue
                body = [w for w in words if y0 + 8 < w["top"] < y1]
                segs = segments(body)
                starts = sorted(
                    s["top"]
                    for s in segs
                    if re.fullmatch(r"[1-6]", s["text"])
                    and s["cx"] < (cols["пара"] + cols["Было"]) / 2
                )
                for k, top in enumerate(starts):
                    end = starts[k + 1] - 2 if k + 1 < len(starts) else y1
                    buckets = {n: [] for n in cols}
                    for s in segs:
                        if top - 3 <= s["top"] < end:
                            buckets[min(cols, key=lambda n: abs(cols[n] - s["cx"]))].append(s["text"])
                    pair = int("".join(buckets["пара"]) or 0)
                    if not pair:
                        continue
                    was_s, was_t = split_subject_teacher(buckets["Было"])
                    now_s, now_t = split_subject_teacher(buckets["Замены"])
                    cancelled = now_s.lower() in ("нет", "отмена", "отменена")
                    repl.append(
                        {
                            "group": h["text"],
                            "pair": pair,
                            "was": was_s,
                            "was_teacher": was_t,
                            "now": now_s,
                            "now_teacher": "" if cancelled else now_t,
                            "cancelled": cancelled,
                            "room": " ".join(buckets["Кабинет"]).strip(),
                        }
                    )

            for ln in (page_h.extract_text() or "").splitlines():
                m = re.search(
                    r"(\S+(?:\s+[А-ЯЁ]\.\s?[А-ЯЁ]\.?)?)\s+(\d)\s*пара\s+гр\.?\s*"
                    r"(\d{2}\s+\d{1,3}[А-ЯЁа-яё]?-\d{2}|\d{1,3}[А-ЯЁа-яё]?(?:-\d{2})?)\s+каб\.?\s*(\S+)",
                    ln,
                    re.I,
                )
                if m:
                    rooms.append(
                        {
                            "teacher": norm_teacher(m.group(1)),
                            "pair": int(m.group(2)),
                            "group_raw": " ".join(m.group(3).split()),
                            "room": m.group(4).strip(" .,"),
                        }
                    )
    return repl, rooms


# ───────────────────────── экзамены по ПМ и обычные РЭ_*.pdf ─────────────────────────
def strip_dates_times(s):
    s = DATE_ISO_RE.sub(" ", s)
    s = DATE_FULL_RE.sub(" ", s)
    s = DATE_2Y_RE.sub(" ", s)
    s = DATE_RU_RE.sub(" ", s)
    s = DATE_SHORT_RE.sub(" ", s)
    s = TIME_SINGLE_RE.sub(" ", s)
    return s


def parse_prof_exams_all(data, campus):
    res = []
    seen = set()

    def add_item(d_iso, tm, grp, title, place, rooms, teachers):
        title = fix_spaced_text(title).strip(" .,-|")
        if not title:
            return
        key = (d_iso, tm, grp, title[:28].lower())
        if key in seen:
            return
        seen.add(key)
        res.append(
            {
                "date": d_iso,
                "time": tm,
                "group": grp,
                "title": title,
                "place": place or campus["name"],
                "rooms": rooms,
                "teachers": teachers,
                "campus": campus["id"],
                "kind": "pm",
            }
        )

    with pdfplumber.open(io.BytesIO(data)) as pdf:
        for page in pdf.pages:
            for tbl in page.extract_tables() or []:
                for row in tbl:
                    cells = [" ".join((c or "").split()) for c in row if c and c.strip()]
                    if not cells:
                        continue
                    joined = " ".join(cells)
                    d = parse_date(joined)
                    grp_m = GROUP_FULL_RE.search(joined)
                    if not d or not grp_m:
                        continue
                    grp = " ".join(grp_m.group(0).split())
                    tm_m = TIME_SINGLE_RE.search(DATE_FULL_RE.sub("", joined))
                    tm = f"{int(tm_m.group(1)):02d}:{tm_m.group(2)}" if tm_m else ""
                    teachers = extract_teachers(joined)

                    place = campus["name"]
                    rooms = ""
                    title_parts = []
                    for c in cells:
                        if c == grp or GROUP_FULL_RE.fullmatch(c):
                            continue
                        if DATE_FULL_RE.fullmatch(c) or DATE_2Y_RE.fullmatch(c) or TIME_SINGLE_RE.fullmatch(c):
                            continue
                        pm = re.search(PLACE_PAT, c, re.I)
                        if pm:
                            place = pm.group(0).strip()
                            rest = c.replace(pm.group(0), "").strip(" ,")
                            if rest and not rooms:
                                rooms = " ".join(TEACHER_RE.sub(" ", rest).split()).strip(" ,")
                            continue
                        if re.fullmatch(r"(?:каб\.?\s*)?[\dА-ЯЁа-яё/\-,\s]{1,14}", c, re.I) and re.search(r"\d", c):
                            rooms = (rooms + " " + re.sub(r"(?i)каб\.?\s*", "", c)).strip()
                            continue
                        cl = " ".join(TEACHER_RE.sub(" ", strip_dates_times(c)).split()).strip(" .,-")
                        if cl and cl != grp:
                            title_parts.append(cl)
                    add_item(d.isoformat(), tm, grp, " ".join(title_parts), place, rooms, teachers)

        for page in pdf.pages:
            for ln in (page.extract_text() or "").splitlines():
                line = " ".join(ln.split())
                if not line:
                    continue
                m = EXAM_PM_RE.search(line)
                if m:
                    d = parse_date(m.group(1))
                    if not d:
                        continue
                    tail = m.group(6).strip()
                    teachers = extract_teachers(tail)
                    rooms = " ".join(TEACHER_RE.sub(" ", tail).split()).strip(" .,")
                    add_item(
                        d.isoformat(),
                        m.group(2).replace(".", ":"),
                        " ".join(m.group(3).split()),
                        m.group(4).strip(),
                        m.group(5).strip(),
                        rooms,
                        teachers,
                    )
                    continue
                m2 = EXAM_PM_FALLBACK_RE.search(line)
                if m2:
                    d = parse_date(m2.group(1))
                    if not d:
                        continue
                    rest = m2.group(4).strip()
                    teachers = extract_teachers(rest)
                    title = " ".join(TEACHER_RE.sub(" ", rest).split()).strip(" .,")
                    add_item(
                        d.isoformat(),
                        m2.group(2).replace(".", ":"),
                        " ".join(m2.group(3).split()),
                        title,
                        campus["name"],
                        "",
                        teachers,
                    )
    return res


def extract_group_hints(title, url):
    dec = unquote(url.split("/")[-1])
    out = []

    def add(v):
        v = " ".join(str(v or "").split()).upper()
        if v and v not in out:
            out.append(v)

    for src in (title or "", dec):
        for m in GROUP_FULL_RE.findall(src):
            add(m)
    if out:
        return out

    cleaned = DATE_FULL_RE.sub("", dec)
    cleaned = re.sub(r"\d{10,}", "", cleaned)
    m = re.search(r"РЭ[_\s-]+([0-9А-ЯЁа-яё,\s\-]+?)(?:_|\.\w+$|$)", cleaned, re.I)
    if m:
        for tok in re.findall(r"\d{1,3}[А-ЯЁа-яё]{0,2}", m.group(1)):
            add(tok)
    if not out:
        for tok in re.findall(r"(?<!\d)(\d{2,3}[А-ЯЁа-яё]{0,2})(?!\d)", cleaned):
            add(tok)
    return out


def parse_regular_exam_pdf(data, url, title, campus):
    res = []
    hints = extract_group_hints(title, url)
    group_hint = hints[0] if hints else ""

    with pdfplumber.open(io.BytesIO(data)) as pdf:
        full_text = "\n".join((p.extract_text() or "") for p in pdf.pages)
        m_grp = GROUP_FULL_RE.search(full_text)
        group_name = " ".join(m_grp.group(0).split()) if m_grp else group_hint
        seen = set()

        # 1. Матричная таблица (даты в шапке колонок, группы в строках)
        matrix_found = False
        for page in pdf.pages:
            for tbl in page.extract_tables() or []:
                if not tbl or len(tbl) < 2:
                    continue
                col_dates = {}
                for ci, cell in enumerate(tbl[0]):
                    d = parse_date(cell)
                    if d:
                        col_dates[ci] = d
                if len(col_dates) < 2:
                    continue
                matrix_found = True
                for row in tbl[1:]:
                    if not row:
                        continue
                    row_grp_txt = " ".join((row[0] or "").split())
                    gm = GROUP_FULL_RE.search(row_grp_txt)
                    row_grp = " ".join(gm.group(0).split()) if gm else row_grp_txt
                    if not row_grp:
                        continue
                    for ci, d in col_dates.items():
                        if ci >= len(row) or not row[ci]:
                            continue
                        cell_txt = " ".join((row[ci] or "").split())
                        if len(cell_txt) < 3:
                            continue
                        tm_m = TIME_SINGLE_RE.search(cell_txt)
                        tm = f"{int(tm_m.group(1)):02d}:{tm_m.group(2)}" if tm_m else ""
                        teachers = extract_teachers(cell_txt)
                        room = ""
                        rm_m = re.search(r"(?:каб\.?|ауд\.?)\s*([0-9А-ЯЁа-яё/\-]+)", cell_txt, re.I)
                        if rm_m:
                            room = rm_m.group(1)
                        kind = "consult" if "консультац" in cell_txt.lower() else "exam"
                        subj = TEACHER_RE.sub(" ", TIME_SINGLE_RE.sub(" ", cell_txt))
                        subj = re.sub(r"(?:каб\.?|ауд\.?)\s*[0-9А-ЯЁа-яё/\-]+", " ", subj, flags=re.I)
                        subj = fix_spaced_text(subj).strip(" .,-|;")
                        if len(subj) < 2:
                            continue
                        key = (d.isoformat(), tm, row_grp, subj[:30].lower())
                        if key in seen:
                            continue
                        seen.add(key)
                        res.append(
                            {
                                "date": d.isoformat(),
                                "time": tm,
                                "group": row_grp,
                                "title": subj,
                                "place": campus["name"],
                                "rooms": room,
                                "teachers": teachers,
                                "campus": campus["id"],
                                "kind": kind,
                            }
                        )

        if matrix_found and res:
            return res

        # 2. Построчный разбор стандартных РЭ_*.pdf
        rows_to_check = []
        for page in pdf.pages:
            for tbl in page.extract_tables() or []:
                for row in tbl:
                    cells = [" ".join((c or "").split()) for c in row if c and c.strip()]
                    if cells:
                        rows_to_check.append(" | ".join(cells))
            for ln in (page.extract_text() or "").splitlines():
                ln = " ".join(ln.split())
                if ln:
                    rows_to_check.append(ln)

        for row_txt in rows_to_check:
            d = parse_date(row_txt)
            if not d:
                continue
            low = row_txt.lower()
            if any(skip in low for skip in ("утверждаю", "утверждено", "директор", "согласовано", "приказ", "учебного года")):
                continue
            tm_m = TIME_SINGLE_RE.search(DATE_FULL_RE.sub("", row_txt))
            tm = f"{int(tm_m.group(1)):02d}:{tm_m.group(2)}" if tm_m else ""
            teachers = extract_teachers(row_txt)

            room = ""
            rm_m = re.search(r"(?:каб\.?|ауд\.?)\s*([0-9А-ЯЁа-яё/\-]+)", row_txt, re.I)
            if rm_m:
                room = rm_m.group(1)
            else:
                for p in reversed([x.strip() for x in row_txt.split("|")]):
                    if re.fullmatch(r"\d{1,3}[А-ЯЁа-яё]?(/\d{1,3}[А-ЯЁа-яё]?)?", p):
                        room = p
                        break

            kind = "consult" if "консультац" in low else "exam"
            clean_t = strip_dates_times(row_txt)
            clean_t = TEACHER_RE.sub(" ", clean_t)
            clean_t = re.sub(r"(?:каб\.?|ауд\.?)\s*[0-9А-ЯЁа-яё/\-]+", " ", clean_t, flags=re.I)
            clean_t = re.sub(
                r"\b(понедельник|вторник|среда|четверг|пятница|суббота|экзамен|консультация|зачет|зачёт)\b",
                " ",
                clean_t,
                flags=re.I,
            )
            parts = [p.strip(" .,-|") for p in clean_t.split("|") if p.strip(" .,-|")]
            subj_parts = [
                p
                for p in parts
                if len(p) > 2
                and not re.fullmatch(r"\d{1,3}[А-ЯЁа-яё]?(/\d{1,3}[А-ЯЁа-яё]?)?", p)
                and p != group_name
            ]
            subj = fix_spaced_text(" ".join(subj_parts)).strip()
            if len(subj) < 3:
                continue

            key = (d.isoformat(), tm, subj[:30].lower())
            if key in seen:
                continue
            seen.add(key)
            res.append(
                {
                    "date": d.isoformat(),
                    "time": tm,
                    "group": group_name,
                    "title": subj,
                    "place": campus["name"],
                    "rooms": room,
                    "teachers": teachers,
                    "campus": campus["id"],
                    "kind": kind,
                }
            )
    return res


# ───────────────────────── сборка ─────────────────────────
def compact_lesson(l):
    return {
        "d": l["day"],
        "p": l["pair"],
        "s": l["subject"],
        "t": l["teachers"],
        "r": l["rooms"],
        "sg": bool(l["subgroups"]),
    }


def expand_lesson(c):
    return {
        "day": c["d"],
        "pair": c["p"],
        "subject": c["s"],
        "teachers": c.get("t", []),
        "rooms": c.get("r", []),
        "subgroups": bool(c.get("sg", False)),
    }


def match_group_raw(raw, gname, gnum):
    r_up = str(raw or "").strip().upper()
    if not r_up:
        return False
    g_up = gname.upper()
    gn_up = gnum.upper()
    return r_up == g_up or r_up == gn_up or group_num_of(r_up) == gn_up


def exam_file_matches_group(ef, gname, gnum):
    hints = ef.get("group_hints") or ([ef["group_hint"]] if ef.get("group_hint") else [])
    if any(match_group_raw(h, gname, gnum) for h in hints):
        return True
    return gname.upper() in str(ef.get("title", "")).upper()


def build_group_payload(gname, weeks_map, campus_id, all_replacements, all_room_changes, all_exams, all_exam_files):
    gnum = group_num_of(gname)
    g_repl = [
        {
            "date": r["date"],
            "pair": r["pair"],
            "was": r["was"],
            "now": r["now"],
            "now_teacher": r["now_teacher"],
            "cancelled": r["cancelled"],
            "room": r["room"],
        }
        for r in all_replacements
        if r["group"] == gname
    ]
    g_rc = [
        {
            "date": r["date"],
            "pair": r["pair"],
            "room": r["room"],
            "teacher": r["teacher"],
        }
        for r in all_room_changes
        if same_campus_zone(r.get("campus", campus_id), campus_id) and match_group_raw(r["group_raw"], gname, gnum)
    ]
    g_exams = [
        {
            "date": e["date"],
            "time": e.get("time") or "09:00",
            "title": e["title"],
            "place": e["place"],
            "rooms": e.get("rooms", ""),
        }
        for e in all_exams
        if e.get("group") == gname
        or (match_group_raw(e.get("group"), gname, gnum) and same_campus_zone(e.get("campus", campus_id), campus_id))
    ]
    g_ef = [
        {"title": f["title"], "url": f["url"], "date": f["date"]}
        for f in all_exam_files
        if same_campus_zone(f.get("campus", campus_id), campus_id) and exam_file_matches_group(f, gname, gnum)
    ]
    return {
        "group": gname,
        "slug": group_slug(gname),
        "campus": campus_id,
        "weeks": sorted(weeks_map.values(), key=lambda w: w["start"]),
        "replacements": g_repl,
        "room_changes": g_rc,
        "exams": g_exams,
        "exam_files": g_ef,
    }


def main():
    old = {}
    if os.path.exists(OUT_FILE):
        try:
            with open(OUT_FILE, encoding="utf-8") as f:
                old = json.load(f)
        except Exception:
            old = {}

    old_all = {}
    if os.path.exists(OUT_ALL_FILE):
        try:
            with open(OUT_ALL_FILE, encoding="utf-8") as f:
                old_all = json.load(f)
        except Exception:
            old_all = {}

    old_index = {}
    if os.path.exists(OUT_INDEX_FILE):
        try:
            with open(OUT_INDEX_FILE, encoding="utf-8") as f:
                old_index = json.load(f)
        except Exception:
            old_index = {}

    old_history = {}
    if os.path.exists(OUT_HISTORY_FILE):
        try:
            with open(OUT_HISTORY_FILE, encoding="utf-8") as f:
                old_history = json.load(f)
        except Exception:
            old_history = {}

    hist_groups = {}
    for gname, smap in (old_history.get("groups") or {}).items():
        if isinstance(smap, dict):
            hist_groups[gname] = {
                sk: {
                    "n": v.get("n", sk),
                    "c": v.get("c", "uch1"),
                    "l": v.get("l", ""),
                    "t": dict(v.get("t") or {}),
                }
                for sk, v in smap.items()
                if isinstance(v, dict)
            }

    teacher_full_names = dict(old_history.get("teacher_full_names") or {})

    for w in old.get("weeks", []):
        try:
            mon = date.fromisoformat(w["start"])
            cid = w.get("campus") or old.get("campus") or "uch1"
            for l in w.get("lessons", []):
                d_iso = (mon + timedelta(days=int(l.get("day", 0)))).isoformat()
                record_history(hist_groups, old.get("group", GROUP), l.get("subject"), l.get("teachers"), d_iso, cid)
        except Exception:
            pass

    for w in old_all.get("weeks", []):
        try:
            mon = date.fromisoformat(w["start"])
            cid = w.get("campus", "uch1")
            for gname, ls in (w.get("groups") or {}).items():
                for l in ls:
                    d_iso = (mon + timedelta(days=int(l.get("d", 0)))).isoformat()
                    record_history(hist_groups, gname, l.get("s"), l.get("t"), d_iso, cid)
        except Exception:
            pass

    today = date.today()
    this_monday = today - timedelta(days=today.weekday())
    this_monday_iso = this_monday.isoformat()
    next_monday_iso = (this_monday + timedelta(days=7)).isoformat()
    old_my_weeks = {w["start"]: w for w in old.get("weeks", [])}

    all_weeks_raw = []
    all_replacements = []
    all_room_changes = []
    all_exams = []
    all_exam_files = []
    all_consultations = []
    consultation_files = []

    my_weeks = {}
    my_campus = old.get("campus") or "uch1"

    watched_seen = dict(old.get("watched_seen", {}))
    watched_seen.pop("uch3:exam_files", None)
    active_alerts = []
    new_section_alerts = []

    for campus in CAMPUSES:
        cid = campus["id"]
        print(f"\n=== Площадка: {campus['name']} ===")
        try:
            found = discover_campus(campus)
        except Exception as e:
            print(f"  ОШИБКА загрузки страницы: {e}")
            continue

        print(
            f"  Найдено: недель {len(found['weeks'])}, замен {len(found['repl'])}, "
            f"ПМ {len(found['prof'])}, РЭ {len(found['exam_files'])}"
        )

        if WATCH_NEW_SECTIONS and cid in WATCH_TARGETS:
            for sec_key, label in WATCH_TARGETS[cid].items():
                has_items = bool(found.get(sec_key))
                watch_id = f"{cid}:{sec_key}"
                if has_items:
                    alert_obj = {"id": watch_id, "text": label, "url": campus["page"]}
                    active_alerts.append(alert_obj)
                    if not watched_seen.get(watch_id):
                        watched_seen[watch_id] = today.isoformat()
                        new_section_alerts.append(alert_obj)
                else:
                    watched_seen.pop(watch_id, None)

        campus_week_dates = sorted(found["weeks"].keys())
        relevant_dates = [d for d in campus_week_dates if d >= this_monday]
        if not relevant_dates and campus_week_dates:
            relevant_dates = [campus_week_dates[-1]]
        dates_to_parse = sorted(
            set(relevant_dates) | {d for d in campus_week_dates if d >= this_monday - timedelta(days=7)}
        )

        for d in dates_to_parse:
            url = found["weeks"][d]
            d_iso = d.isoformat()
            try:
                gmap = parse_week_pdf_all(get(url).content)
                print(f"  Неделя с {d:%d.%m}: групп {len(gmap)}")
                for gname, ls in gmap.items():
                    for l in ls:
                        lesson_iso = (d + timedelta(days=l["day"])).isoformat()
                        record_history(hist_groups, gname, l["subject"], l["teachers"], lesson_iso, cid)

                if d in relevant_dates and gmap:
                    all_weeks_raw.append(
                        {
                            "start": d_iso,
                            "campus": cid,
                            "groups": {g: [compact_lesson(x) for x in ls] for g, ls in gmap.items()},
                        }
                    )
                if GROUP in gmap and gmap[GROUP]:
                    my_weeks[d_iso] = {"start": d_iso, "campus": cid, "lessons": gmap[GROUP]}
                    if d_iso >= this_monday_iso:
                        my_campus = cid
                    print(f"    -> Найдена {GROUP}: пар {len(gmap[GROUP])}")
            except Exception as e:
                print(f"  Неделя с {d:%d.%m}: ОШИБКА {e}")

        for d, url in sorted(found["repl"].items()):
            if d < this_monday:
                continue
            try:
                r_list, rc_list = parse_replacements_all(get(url).content)
                for x in r_list:
                    all_replacements.append({"date": d.isoformat(), "campus": cid, **x})
                    if not x["cancelled"] and x["now"]:
                        t_list = [x["now_teacher"]] if x.get("now_teacher") else []
                        record_history(hist_groups, x["group"], x["now"], t_list, d.isoformat(), cid)
                for x in rc_list:
                    all_room_changes.append({"date": d.isoformat(), "campus": cid, **x})
                print(f"  Замены на {d:%d.%m}: записей {len(r_list)}, кабинетов {len(rc_list)}")
            except Exception as e:
                print(f"  Замены на {d:%d.%m}: ОШИБКА {e}")

        for pf in found["prof"]:
            url = pf["url"]
            fname = unquote(url.split("/")[-1])
            all_exam_files.append(
                {
                    "campus": cid,
                    "group_hint": "",
                    "group_hints": [],
                    "title": f"ПМ: {pf['title'] or fname}",
                    "url": url,
                    "date": None,
                }
            )
            try:
                exs = parse_prof_exams_all(get(url).content, campus)
                all_exams.extend(exs)
                print(f"  ПМ ({fname}): {len(exs)}")
            except Exception as e:
                print(f"  ПМ ({fname}): ОШИБКА {e}")

        for ef in found["exam_files"]:
            hints = extract_group_hints(ef["title"], ef["url"])
            all_exam_files.append(
                {
                    "campus": cid,
                    "group_hint": ", ".join(hints),
                    "group_hints": hints,
                    "title": ef["title"],
                    "url": ef["url"],
                    "date": ef["date"].isoformat() if ef["date"] else None,
                }
            )
            try:
                exs = parse_regular_exam_pdf(get(ef["url"]).content, ef["url"], ef["title"], campus)
                if exs:
                    all_exams.extend(exs)
                    log(f"    РЭ {ef['title']}: разобрано {len(exs)} строк")
            except Exception as e:
                log(f"    РЭ {ef['title']}: ОШИБКА {e}")

    # ─── График консультаций (общий по всем площадкам) ───
    print("\n=== График консультаций ===")
    c_pdfs = discover_consultations()
    print(f"  Найдено PDF консультаций: {len(c_pdfs)}")
    parsed_consult_raw = []
    for cf in c_pdfs:
        fname = unquote(cf["url"].split("/")[-1])
        consultation_files.append({"title": cf["title"] or fname, "url": cf["url"]})
        try:
            c_items, c_fios = parse_consultations_pdf(get(cf["url"]).content)
            parsed_consult_raw.extend(c_items)
            teacher_full_names.update(c_fios)
            print(f"  Консультации ({fname}): {len(c_items)} записей")
        except Exception as e:
            print(f"  Консультации ({fname}): ОШИБКА {e}")

    # Оставляем актуальные с начала текущей недели (если пусто — берем всё из последнего PDF)
    seen_c = set()
    fresh_c = [c for c in parsed_consult_raw if c["date"] >= this_monday_iso]
    for c in (fresh_c if fresh_c else parsed_consult_raw):
        ck = (c["date"], c["teacher"], c["time"], c["room"], c["groups"])
        if ck not in seen_c:
            seen_c.add(ck)
            all_consultations.append(c)
    all_consultations.sort(key=lambda x: (x["date"], x.get("time") or "", x.get("teacher") or ""))

    for k, w in old_my_weeks.items():
        if k not in my_weeks and date.fromisoformat(k) > today - timedelta(days=21):
            my_weeks[k] = w

    all_exams = [e for e in all_exams if e["date"] >= this_monday_iso]
    all_exams.sort(key=lambda x: (x["date"], x.get("time") or "99:99", x.get("group") or ""))

    result = build_group_payload(
        GROUP, my_weeks, my_campus, all_replacements, all_room_changes, all_exams, all_exam_files
    )
    result["watched_seen"] = watched_seen

    if not any(w.get("lessons") for w in result["weeks"]):
        print("Нет ни одной разобранной недели для моей группы: schedule.json не перезаписываю")
        sys.exit(1)

    now_utc = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    old_cmp = {k: v for k, v in old.items() if k not in ("updated", "watched_seen", "slug")}
    new_cmp = {k: v for k, v in result.items() if k not in ("updated", "watched_seen", "slug")}

    if old_cmp != new_cmp or new_section_alerts or old.get("watched_seen") != watched_seen:
        if old_cmp != new_cmp or new_section_alerts:
            notify_changes(old_cmp, new_cmp, new_section_alerts)
        result["updated"] = now_utc
        with open(OUT_FILE, "w", encoding="utf-8") as f:
            f.write(json.dumps(result, ensure_ascii=False, indent=1))
        print(f"\n{OUT_FILE} обновлён")
    else:
        print(f"\n{OUT_FILE}: изменений нет")

    sorted_hist_groups = {
        g: {sk: hist_groups[g][sk] for sk in sorted(hist_groups[g].keys())}
        for g in sorted(hist_groups.keys())
    }
    sorted_fios = {k: teacher_full_names[k] for k in sorted(teacher_full_names.keys())}
    history_payload = {"groups": sorted_hist_groups, "teacher_full_names": sorted_fios}
    old_hist_cmp = {k: v for k, v in old_history.items() if k != "updated"}
    if old_hist_cmp != history_payload and sorted_hist_groups:
        history_payload["updated"] = now_utc
        with open(OUT_HISTORY_FILE, "w", encoding="utf-8") as f:
            f.write(json.dumps(history_payload, ensure_ascii=False, separators=(",", ":")))
        total_pairs = sum(len(v) for v in sorted_hist_groups.values())
        print(
            f"{OUT_HISTORY_FILE} обновлён (групп: {len(sorted_hist_groups)}, "
            f"связок: {total_pairs}, ФИО: {len(sorted_fios)})"
        )
    else:
        print(f"{OUT_HISTORY_FILE}: изменений нет")

    filtered_all_weeks = [
        w for w in all_weeks_raw if w["start"] <= next_monday_iso or w["start"] >= this_monday_iso
    ]
    filtered_all_weeks.sort(key=lambda w: (w["start"], w["campus"]))

    campuses_meta = {
        c["id"]: {
            "name": c["name"],
            "short": c["short"],
            "url": c["page"],
            "lat": c["lat"],
            "lon": c["lon"],
        }
        for c in CAMPUSES
    }

    all_result = {
        "my_group": GROUP,
        "my_campus": my_campus,
        "campuses": campuses_meta,
        "weeks": filtered_all_weeks,
        "replacements": all_replacements,
        "room_changes": all_room_changes,
        "exams": all_exams,
        "exam_files": all_exam_files,
        "consultations": all_consultations,
        "consultation_files": consultation_files,
        "teacher_full_names": sorted_fios,
        "history": sorted_hist_groups,
        "alerts": active_alerts if WATCH_NEW_SECTIONS else [],
    }
    old_all_cmp = {k: v for k, v in old_all.items() if k != "updated"}
    if old_all_cmp != all_result and filtered_all_weeks:
        all_result["updated"] = now_utc
        with open(OUT_ALL_FILE, "w", encoding="utf-8") as f:
            f.write(json.dumps(all_result, ensure_ascii=False, separators=(",", ":")))
        print(
            f"{OUT_ALL_FILE} обновлён (недель: {len(filtered_all_weeks)}, "
            f"экзаменов: {len(all_exams)}, консультаций: {len(all_consultations)})"
        )
    else:
        print(f"{OUT_ALL_FILE}: изменений нет")

    per_group_weeks = {}
    per_group_campus = {}
    for w in filtered_all_weeks:
        st = w["start"]
        cid = w["campus"]
        for gname, compact_ls in w.get("groups", {}).items():
            per_group_weeks.setdefault(gname, {})[st] = {
                "start": st,
                "campus": cid,
                "lessons": [expand_lesson(c) for c in compact_ls],
            }
            if gname not in per_group_campus or st >= this_monday_iso:
                per_group_campus[gname] = cid

    if per_group_weeks:
        os.makedirs(GROUPS_DIR, exist_ok=True)
        updated_cnt = 0
        index_groups = []
        active_files = set()

        for gname in sorted(per_group_weeks.keys()):
            cid = per_group_campus.get(gname, "uch1")
            g_payload = build_group_payload(
                gname,
                per_group_weeks[gname],
                cid,
                all_replacements,
                all_room_changes,
                all_exams,
                all_exam_files,
            )
            slug = g_payload["slug"]
            fname = f"{slug}.json"
            active_files.add(fname)
            fpath = os.path.join(GROUPS_DIR, fname)

            index_groups.append({"name": gname, "slug": slug, "campus": cid})

            old_g = {}
            if os.path.exists(fpath):
                try:
                    with open(fpath, encoding="utf-8") as f:
                        old_g = json.load(f)
                except Exception:
                    old_g = {}

            old_g_cmp = {k: v for k, v in old_g.items() if k != "updated"}
            if old_g_cmp != g_payload:
                g_payload["updated"] = now_utc
                with open(fpath, "w", encoding="utf-8") as f:
                    f.write(json.dumps(g_payload, ensure_ascii=False, separators=(",", ":")))
                updated_cnt += 1

        if len(active_files) >= 15:
            for fn in os.listdir(GROUPS_DIR):
                if fn.endswith(".json") and fn not in active_files:
                    try:
                        os.remove(os.path.join(GROUPS_DIR, fn))
                    except OSError:
                        pass

        index_result = {
            "campuses": campuses_meta,
            "groups": index_groups,
        }
        old_idx_cmp = {k: v for k, v in old_index.items() if k != "updated"}
        if old_idx_cmp != index_result:
            index_result["updated"] = now_utc
            with open(OUT_INDEX_FILE, "w", encoding="utf-8") as f:
                f.write(json.dumps(index_result, ensure_ascii=False, separators=(",", ":")))
            print(f"{OUT_INDEX_FILE} обновлён (групп: {len(index_groups)})")
        print(f"Папка {GROUPS_DIR}/: всего {len(index_groups)} групп, обновлено файлов: {updated_cnt}")

    if TEST_TG:
        send_telegram(
            f"✅ <b>Тест уведомлений пройден!</b>\n"
            f"Группа: {html.escape(GROUP)} ({html.escape(CAMPUS_BY_ID.get(my_campus, {}).get('short', my_campus))})\n"
            f"Недель в базе (все площадки): {len(filtered_all_weeks)}\n"
            f"Групп нарезано: {len(per_group_weeks)}\n"
            f"Консультаций: {len(all_consultations)}\n"
            f"Экзаменов в базе: {len(all_exams)} (PDF: {len(all_exam_files)})"
        )


if __name__ == "__main__":
    main()
