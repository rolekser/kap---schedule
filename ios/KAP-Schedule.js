// Виджет + Приложение «Расписание КАП» (все 4 площадки, выбор любой группы в ⚙️)
// Размеры виджета: большой, средний, маленький, экран блокировки.
//
// Параметры стопки (зажать виджет -> Изменить виджет -> Parameter):
//   пусто или 1  — сейчас + следующая пара + выход из дома и погода
//   2 или день   — все пары сегодня списком (+ превью завтра в большом)
//   3 или неделя — текущая неделя Пн–Сб
//   4 или след   — следующая неделя Пн–Сб

const RAW_BASE = "https://raw.githubusercontent.com/rolekser/kap---schedule/main/";
const ALL_JSON_URL = RAW_BASE + "all_schedule.json";
const INDEX_JSON_URL = RAW_BASE + "groups_index.json";

// Этажи кабинетов на Учительской: [от, до, этаж]
const UCH_FLOORS = [
  [1, 10, 1],
  [11, 16, 2],
  [17, 22, 3],
  [23, 30, 4],
];

const DEFAULT_CAMPUSES = {
  uch1: { name: "Учительская 1/5", short: "Уч. 1/5", url: "https://spbkap.ru/students/schedule/uchitelskaya", lat: 60.036, lon: 30.405 },
  uch3: { name: "Учительская 3", short: "Уч. 3", url: "https://spbkap.ru/students/schedule/uchitelskaya-3", lat: 60.036, lon: 30.405 },
  kamen: { name: "Каменноостровский", short: "Камень", url: "https://spbkap.ru/students/schedule/kamenoostrovsky", lat: 59.966, lon: 30.311 },
  baskov: { name: "Басков", short: "Басков", url: "https://spbkap.ru/students/schedule/baskov", lat: 59.940, lon: 30.358 },
};

const DEFAULT_CFG = {
  group: "",
  slug: "",
  campus: "uch1",
  subgroup: 0,
  travelUch1: 20,
  travelUch3: 15,
  travelKamen: 45,
  travelBaskov: 45,
  curator: "",
  showArchive: true,
};

const PAIR_TIMES = [
  ["9:00", "10:30"],
  ["10:40", "12:10"],
  ["12:30", "14:00"],
  ["14:20", "15:50"],
  ["16:00", "17:30"],
  ["17:40", "19:10"],
];

const TRANSLIT = {
  А:"A",Б:"B",В:"V",Г:"G",Д:"D",Е:"E",Ё:"E",Ж:"ZH",З:"Z",И:"I",Й:"Y",К:"K",Л:"L",М:"M",Н:"N",О:"O",
  П:"P",Р:"R",С:"S",Т:"T",У:"U",Ф:"F",Х:"KH",Ц:"TS",Ч:"CH",Ш:"SH",Щ:"SCH",Ъ:"",Ы:"Y",Ь:"",Э:"E",Ю:"YU",Я:"YA",
};
function groupSlug(name) {
  let out = "";
  for (const ch of String(name || "").trim().toUpperCase()) {
    if (TRANSLIT[ch] != null) out += TRANSLIT[ch];
    else if (/[A-Z0-9_-]/.test(ch)) out += ch;
    else if (/\s/.test(ch)) out += "_";
  }
  return out.replace(/_+/g, "_").replace(/^_|_$/g, "") || "group";
}

// ───────────── Конфиг в FileManager ─────────────
const fm = FileManager.local();
const docDir = fm.documentsDirectory();
const CFG_PATH = fm.joinPath(docDir, "kap_config_v1.json");

function loadConfig() {
  const cfg = Object.assign({}, DEFAULT_CFG);
  if (fm.fileExists(CFG_PATH)) {
    try { Object.assign(cfg, JSON.parse(fm.readString(CFG_PATH))); } catch (e) {}
  }
  if (cfg.group && !cfg.slug) cfg.slug = groupSlug(cfg.group);
  return cfg;
}
function saveConfig(cfg) {
  if (cfg.group && !cfg.slug) cfg.slug = groupSlug(cfg.group);
  fm.writeString(CFG_PATH, JSON.stringify(cfg));
}

function floorOf(n) {
  for (const [from, to, fl] of UCH_FLOORS) if (n >= from && n <= to) return fl;
  return null;
}
function placeOf(n, campusId = "uch1") {
  if (campusId === "kamen") return { full: "Каменноостровский", short: "Камень", tiny: "км", floor: null, campus: "kamen" };
  if (campusId === "baskov") return { full: "Басков", short: "Басков", tiny: "бс", floor: null, campus: "baskov" };
  const fl = floorOf(n);
  if (n >= 1 && n <= 30) return { full: "Уч. 1 · корпус 1", short: "Уч.1 к.1", tiny: "к1", floor: fl, campus: "uch1" };
  if (n >= 31 && n <= 79) return { full: "Уч. 1 · корпус 2", short: "Уч.1 к.2", tiny: "к2", floor: fl, campus: "uch1" };
  if (n >= 80) return { full: "Уч. 3", short: "Уч.3", tiny: "у3", floor: fl, campus: "uch3" };
  if (campusId === "uch3") return { full: "Уч. 3", short: "Уч.3", tiny: "у3", floor: null, campus: "uch3" };
  return null;
}

// ───────────── Оформление предметов ─────────────
const THEMES = [
  [/экзамен/i, "📝", ["#B3123C", "#5B0A2A"]],
  [/мдк|уп\.|пм\.|лр |практик/i, "🔧", ["#485563", "#232B33"]],
  [/иностран|англ|ин\. ?яз/i, "🇬🇧", ["#1D2671", "#C33764"]],
  [/математ|алгебр|геометр|вероятн/i, "➗", ["#F12711", "#B3123C"]],
  [/физ-ра|физкульт/i, "⚽", ["#00B09B", "#2E8B2E"]],
  [/физик/i, "⚛️", ["#4776E6", "#8E54E9"]],
  [/истори/i, "🏛️", ["#B7791F", "#6B3E0A"]],
  [/географ/i, "🌍", ["#11998E", "#0B5D6B"]],
  [/биолог/i, "🧬", ["#2E8B2E", "#0F5C3A"]],
  [/информат|програм|робот/i, "💻", ["#141E30", "#35577D"]],
  [/русск/i, "✍️", ["#2193B0", "#1B4F8F"]],
  [/литер/i, "📖", ["#614385", "#516395"]],
  [/обществ/i, "👥", ["#3A7BD5", "#1E3C9C"]],
  [/эконом|финанс/i, "💰", ["#F2994A", "#C0392B"]],
  [/электр/i, "⚡", ["#F7971E", "#B8860B"]],
  [/график|черчен/i, "📐", ["#EE0979", "#FF6A00"]],
  [/охран|обизр|бжд|безопас/i, "🦺", ["#D35400", "#8E2C00"]],
  [/индив|проект/i, "🚀", ["#3A7BD5", "#1E3C9C"]],
  [/материал/i, "🧱", ["#7F7FD5", "#5B3F8F"]],
];
const PALETTE = [
  ["#0575E6", "#021B79"], ["#11998E", "#0B5D6B"], ["#7F00FF", "#E100FF"], ["#F12711", "#B3123C"],
  ["#2193B0", "#1B4F8F"], ["#614385", "#516395"], ["#DA22FF", "#6A11CB"], ["#FF7E5F", "#E0356B"],
];
const GOLD = "#FFD479";
const MINT = "#7BF1A8";
const CORAL = "#FF8B8B";

function theme(name) {
  for (const [re, e, c] of THEMES) if (re.test(name)) return { e, c };
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return { e: "📚", c: PALETTE[h % PALETTE.length] };
}
const shortName = (s, n = 14) => (s.length <= n ? s : s.slice(0, n - 1).trimEnd() + "…");

function cleanSubject(s, compact = false) {
  const mdk = s.match(/мдк\.?\s*[\d.]+\s+(.+)/i);
  if (mdk && mdk[1].trim().length >= 2) return shortName(mdk[1].trim(), compact ? 9 : 14);
  const rules = compact ? [
    [/иностран|англ|ин\. ?яз/i, "Иностр."], [/физ-ра|физкульт/i, "Физ-ра"], [/техн.*механ/i, "ТехМех"],
    [/охран.*труд/i, "ОхрТруд"], [/бережлив/i, "БерПр."], [/инж.*график/i, "ИнжГраф"],
    [/электр.*техн/i, "Электро"], [/материаловед/i, "Матер."], [/математ/i, "Матем."],
    [/информат/i, "Информ."], [/истори/i, "История"], [/обществ/i, "Обществ."],
    [/безопас|бжд|обизр/i, "БЖД"], [/эконом/i, "Эконом."], [/русск/i, "Русский"],
    [/литер/i, "Литер."], [/физик/i, "Физика"], [/практик|^уп\./i, "Практика"],
  ] : [
    [/иностран|англ|ин\. ?яз/i, "Иностр. яз."], [/основ.*эконом/i, "Экономика"],
    [/техн.*механ/i, "Тех. механика"], [/охран.*труд/i, "Охрана труда"],
    [/инж.*график/i, "Инж. графика"], [/электр.*техн/i, "Электротехн."],
    [/материаловед/i, "Материалов."], [/безопас|бжд|обизр/i, "БЖД / ОБЗР"],
  ];
  for (const [re, label] of rules) if (re.test(s)) return label;
  return shortName(s, compact ? 9 : 15);
}

const DAY_NAMES = ["воскресенье", "понедельник", "вторник", "среду", "четверг", "пятницу", "субботу"];
const DAY_SHORT = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];

function pluralPairs(n) {
  if (n % 10 === 1 && n % 100 !== 11) return `${n} пара`;
  if (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20)) return `${n} пары`;
  return `${n} пар`;
}

function widgetDims(family) {
  const s = Device.screenSize();
  const sw = Math.min(s.width, s.height);
  let medW = 328, medH = 155, lgW = 328, lgH = 345;
  if (sw >= 428)      { medW = 364; medH = 170; lgW = 364; lgH = 382; }
  else if (sw >= 412) { medW = 360; medH = 169; lgW = 360; lgH = 378; }
  else if (sw >= 400) { medW = 352; medH = 166; lgW = 352; lgH = 368; }
  else if (sw >= 390) { medW = 338; medH = 158; lgW = 338; lgH = 354; }
  else if (sw < 375)  { medW = 292; medH = 141; lgW = 292; lgH = 311; }
  return family === "large" ? { w: lgW, h: lgH } : { w: medW, h: medH };
}

// ───────────── Загрузка данных ─────────────
async function loadJsonCached(url, filename, timeout = 15, validateFn = null) {
  const path = fm.joinPath(docDir, filename);
  try {
    const req = new Request(url + "?t=" + Date.now());
    req.timeoutInterval = timeout;
    const data = await req.loadJSON();
    if (!data || (validateFn && !validateFn(data))) throw new Error("bad json");
    fm.writeString(path, JSON.stringify(data));
    return { data, stale: false };
  } catch (e) {
    if (fm.fileExists(path)) {
      try {
        const cached = JSON.parse(fm.readString(path));
        if (!validateFn || validateFn(cached)) return { data: cached, stale: true };
      } catch (e2) {}
    }
    return { data: null, stale: true };
  }
}

async function loadGroupData(cfg) {
  if (!cfg.group) return { data: null, stale: false };
  const slug = cfg.slug || groupSlug(cfg.group);
  const url = `${RAW_BASE}groups/${encodeURIComponent(slug)}.json`;
  const res = await loadJsonCached(url, `kap_grp_${slug}.json`, 15, (d) => Array.isArray(d.weeks));
  if (res.data) return res;
  if (cfg.group === "12 83-24") {
    return loadJsonCached(RAW_BASE + "schedule.json", "kap_schedule.json", 15, (d) => Array.isArray(d.weeks));
  }
  return res;
}

const loadAllData = () => loadJsonCached(ALL_JSON_URL, "kap_all_schedule.json", 20, (d) => Array.isArray(d.weeks));
const loadIndexData = () => loadJsonCached(INDEX_JSON_URL, "kap_groups_index.json", 12, (d) => Array.isArray(d.groups));

async function loadWeather(campusId = "uch1") {
  const ci = DEFAULT_CAMPUSES[campusId] || DEFAULT_CAMPUSES.uch1;
  const path = fm.joinPath(docDir, `kap_weather_${campusId}.json`);
  let cached = null;
  if (fm.fileExists(path)) {
    try {
      cached = JSON.parse(fm.readString(path));
      if (cached && cached._ts && Date.now() - cached._ts < 40 * 60 * 1000) return cached;
    } catch (e) {}
  }
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${ci.lat}&longitude=${ci.lon}`
      + `&current=temperature_2m,weather_code&daily=temperature_2m_min,temperature_2m_max,precipitation_probability_max,weather_code`
      + `&timezone=auto&forecast_days=2`;
    const req = new Request(url);
    req.timeoutInterval = 8;
    const w = await req.loadJSON();
    if (w && w.current && w.daily) {
      w._ts = Date.now();
      fm.writeString(path, JSON.stringify(w));
      return w;
    }
  } catch (e) {}
  return cached;
}

function wmoInfo(code) {
  if (code === 0) return { icon: "☀️", rain: false, snow: false };
  if (code <= 3) return { icon: "⛅", rain: false, snow: false };
  if (code === 45 || code === 48) return { icon: "🌫", rain: false, snow: false };
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return { icon: "🌧", rain: true, snow: false };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { icon: "❄️", rain: false, snow: true };
  if (code >= 95) return { icon: "⛈", rain: true, snow: false };
  return { icon: "☁️", rain: false, snow: false };
}
function formatTemp(t) { const n = Math.round(t); return (n > 0 ? "+" : "") + n + "°"; }
function weatherSummary(weather, offset) {
  if (!weather || !weather.daily || offset > 1 || offset < 0) return "";
  const prob = (weather.daily.precipitation_probability_max || [])[offset] || 0;
  const dCode = (weather.daily.weather_code || [])[offset] || 0;
  const cCode = weather.current ? weather.current.weather_code : dCode;
  const info = wmoInfo(offset === 0 ? cCode : dCode), dInfo = wmoInfo(dCode);
  const tempStr = offset === 0 && weather.current
    ? formatTemp(weather.current.temperature_2m)
    : `${formatTemp(weather.daily.temperature_2m_min[offset])}..${formatTemp(weather.daily.temperature_2m_max[offset])}`;
  let tip = "";
  if (info.rain || dInfo.rain || prob >= 55) tip = " · зонт";
  else if (info.snow || dInfo.snow) tip = " · снег";
  return `${info.icon} ${tempStr}${tip}`;
}

// ───────────── Даты ─────────────
const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const ymd = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const ddmmyy = (d) => `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}`;
function atTime(base, hhmm) { const [h, m] = hhmm.split(":").map(Number); const d = new Date(base); d.setHours(h, m, 0, 0); return d; }
const fmt = (d) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
function humanMins(from, to) {
  const m = Math.max(1, Math.ceil((to - from) / 60000));
  if (m < 60) return `${m} мин`;
  const h = Math.floor(m / 60), r = m % 60;
  return r === 0 ? `${h} ч` : `${h} ч ${r} мин`;
}

// ───────────── Где пара (по реальному кабинету + этажи + подгруппа) ─────────────
function whereOf(rooms, campusId, subgroup) {
  let list = (rooms || []).flatMap((r) => String(r).split("/")).map((s) => s.trim()).filter(Boolean);
  if (!list.length) {
    const fb = campusId !== "uch1" ? placeOf(0, campusId) : null;
    return {
      room: "", rawRooms: "",
      place: fb ? { full: fb.full, fullWithFloor: fb.full, short: fb.short, tiny: fb.tiny, campus: fb.campus } : null,
      subgroupPicked: 0,
    };
  }
  let subgroupPicked = 0;
  if (subgroup > 0 && list.length >= subgroup) { list = [list[subgroup - 1]]; subgroupPicked = subgroup; }
  const allNum = list.every((r) => /^\d+[а-яА-ЯёЁ]?$/i.test(r));
  const rawRooms = list.join("/");
  const room = (allNum ? "каб. " : "") + list.join(" / ");
  const places = [];
  for (const r of list) {
    const m = r.match(/^(\d+)/), num = m ? Number(m[1]) : 0;
    const p = (campusId === "kamen" || campusId === "baskov" || num > 0) ? placeOf(num, campusId) : null;
    if (p) places.push(p);
  }
  if (!places.length && campusId !== "uch1") { const fb = placeOf(0, campusId); if (fb) places.push(fb); }
  const uniq = (arr) => arr.filter((v, i) => v && arr.indexOf(v) === i);
  const place = places.length ? {
    full: uniq(places.map((p) => p.full)).join(" / "),
    fullWithFloor: uniq(places.map((p) => p.full + (p.floor ? ` · ${p.floor} эт.` : ""))).join(" / "),
    short: uniq(places.map((p) => p.short + (p.floor ? ` · ${p.floor} эт.` : ""))).join(" / "),
    tiny: uniq(places.map((p) => p.tiny)).join("/"),
    campus: places[0].campus,
  } : null;
  return { room, rawRooms, place, subgroupPicked };
}

function getCommuteMins(lesson, cfg) {
  const cid = (lesson && lesson.place && lesson.place.campus) || (lesson && lesson.campus) || cfg.campus || "uch1";
  if (cid === "uch3") return Number(cfg.travelUch3) || 15;
  if (cid === "uch1") return Number(cfg.travelUch1) || 20;
  if (cid === "kamen") return Number(cfg.travelKamen) || 45;
  if (cid === "baskov") return Number(cfg.travelBaskov) || 45;
  return Number(cfg.travelUch1) || 20;
}

function getLeaveBanner(all, current, next, now, weather, cfg) {
  if (current || !next || next.offset > 1) return null;
  const dayList = all.filter((l) => l.offset === next.offset);
  if (!dayList.length || dayList[0].start.getTime() !== next.start.getTime()) return null;
  const mins = getCommuteMins(next, cfg);
  const leaveAt = new Date(next.start.getTime() - mins * 60000);
  const wStr = weatherSummary(weather, next.offset);
  if (next.offset === 0) {
    const late = now >= leaveAt;
    return { text: late ? `🏃 Пора выходить! (в ${fmt(leaveAt)})` : `🚶 Выходи в ${fmt(leaveAt)}`, weather: wStr, late, leaveAt, offset: 0 };
  }
  return { text: `🚶 Завтра выход в ${fmt(leaveAt)}`, weather: wStr, late: false, leaveAt, offset: 1 };
}

// ───────────── Сборка пар на день ─────────────
function buildDayLessons(data, day, today, subgroup) {
  const weeks = data.weeks.map((w) => ({ start: ymd(w.start), campus: w.campus || data.campus || "uch1", lessons: w.lessons || [] }));
  const wk = weeks.find((w) => day >= w.start && day < addDays(w.start, 7));
  const offset = Math.round((day - today) / 86400000), di = (day.getDay() + 6) % 7, dateStr = iso(day), out = [];
  if (wk) {
    for (const l of wk.lessons.filter((x) => x.day === di)) {
      const t = PAIR_TIMES[l.pair - 1]; if (!t) continue;
      let name = l.subject, rooms = l.rooms || [], changed = false, was = null, teachers = l.teachers || [];
      const r = (data.replacements || []).find((x) => x.date === dateStr && x.pair === l.pair);
      if (r) {
        if (r.cancelled) continue;
        was = name; name = r.now || name; changed = true;
        if (r.now_teacher) teachers = [r.now_teacher];
        if (r.room) rooms = [r.room];
      }
      const rc = (data.room_changes || []).find((x) => x.date === dateStr && x.pair === l.pair);
      if (rc) { rooms = [rc.room]; changed = true; }
      out.push({
        num: l.pair, name, was, changed, offset, dow: day.getDay(), campus: wk.campus, teachers, subgroups: !!l.subgroups,
        start: atTime(day, t[0]), end: atTime(day, t[1]), ...whereOf(rooms, wk.campus, subgroup),
      });
    }
  }
  for (const e of (data.exams || []).filter((x) => x.date === dateStr)) {
    const start = atTime(day, (e.time || "9:00").replace(/^0/, ""));
    const rooms = String(e.rooms || "").split(/[,\s]+/).filter(Boolean);
    const wh = whereOf(rooms, data.campus || "uch1", subgroup);
    out.push({
      num: null, name: "Экзамен " + e.title, changed: false, offset, dow: day.getDay(),
      campus: data.campus || "uch1", teachers: [], subgroups: false,
      start, end: new Date(start.getTime() + 90 * 60000), room: wh.room, rawRooms: wh.rawRooms,
      subgroupPicked: wh.subgroupPicked,
      place: wh.place || { full: e.place, fullWithFloor: e.place, short: e.place, tiny: "", campus: data.campus || "uch1" },
    });
  }
  return out.sort((a, b) => a.start - b.start);
}

function buildUpcoming(data, now, subgroup) {
  const today = startOfDay(now), out = [];
  for (let offset = 0; offset < 10; offset++) out.push(...buildDayLessons(data, addDays(today, offset), today, subgroup));
  return out.sort((a, b) => a.start - b.start);
}

function getTargetWeekMonday(data, now) {
  const today = startOfDay(now), dow = (today.getDay() + 6) % 7, thisMon = addDays(today, -dow), nextMon = addDays(thisMon, 7);
  const hasWeek = (m) => data.weeks.some((w) => w.start === iso(m));
  if (dow === 6 && hasWeek(nextMon)) return nextMon;
  if (hasWeek(thisMon)) return thisMon;
  if (hasWeek(nextMon)) return nextMon;
  return data.weeks.length ? ymd(data.weeks[data.weeks.length - 1].start) : thisMon;
}

function dayLabel(l) { return l.offset === 0 ? "Сегодня" : (l.offset === 1 ? "Завтра" : ("В " + DAY_NAMES[l.dow])); }
function parseMode(raw) {
  const s = (raw || "").trim().toLowerCase();
  if (!s || s === "1") return { type: "card1" };
  if (s === "2" || s === "день" || s === "сегодня" || s === "today") return { type: "day", offset: 0 };
  if (s === "3" || s === "неделя" || s === "week") return { type: "week", weekOffset: 0 };
  if (s === "4" || s === "неделя+1" || s === "след" || s === "next" || s === "nextweek") return { type: "week", weekOffset: 1 };
  if (s === "завтра" || s === "tomorrow") return { type: "day", offset: 1 };
  if (/^\+\d+$/.test(s)) return { type: "day", offset: Math.min(8, Number(s)) };
  return { type: "card1" };
}

// ───────────── UI-элементы виджета ─────────────
function setGradient(w, colors) {
  const grad = new LinearGradient(); grad.colors = colors.map((c) => new Color(c)); grad.locations = [0, 1];
  grad.startPoint = new Point(0, 0); grad.endPoint = new Point(1, 1); w.backgroundGradient = grad;
}
function addLiveWhen(parent, l, now, fontSize, compact = false) {
  if (l.end <= now) { const t = parent.addText("закончилась"); t.font = Font.semiboldSystemFont(fontSize); t.textColor = new Color("#ffffff", 0.55); t.lineLimit = 1; return; }
  if (l.start <= now && now < l.end) {
    const st = parent.addStack(); st.layoutHorizontally(); st.centerAlignContent();
    const p = st.addText("ост. "); p.font = Font.semiboldSystemFont(fontSize); p.textColor = new Color(GOLD); p.lineLimit = 1;
    const dt = st.addDate(l.end); dt.applyTimerStyle(); dt.font = Font.semiboldSystemFont(fontSize); dt.textColor = new Color(GOLD); dt.lineLimit = 1; dt.minimumScaleFactor = 0.7; return;
  }
  if (l.offset === 0) {
    const st = parent.addStack(); st.layoutHorizontally(); st.centerAlignContent();
    const p = st.addText(compact ? "⏱ " : "через "); p.font = Font.semiboldSystemFont(fontSize); p.textColor = new Color(GOLD); p.lineLimit = 1;
    const dt = st.addDate(l.start); dt.applyTimerStyle(); dt.font = Font.semiboldSystemFont(fontSize); dt.textColor = new Color(GOLD); dt.lineLimit = 1; dt.minimumScaleFactor = 0.7; return;
  }
  const t = parent.addText(dayLabel(l)); t.font = Font.semiboldSystemFont(fontSize); t.textColor = new Color(GOLD); t.lineLimit = 1; t.minimumScaleFactor = 0.7;
}
function progressBarImage(ratio, width, height) {
  const r = Math.max(0.03, Math.min(1, ratio)), size = new Size(width, height), dc = new DrawContext();
  dc.size = size; dc.opaque = false; dc.respectScreenScale = true;
  const draw = (w, color) => { dc.setFillColor(color); const p = new Path(); p.addRoundedRect(new Rect(0, 0, Math.max(height, w), height), height / 2, height / 2); dc.addPath(p); dc.fillPath(); };
  draw(width, new Color("#ffffff", 0.22)); draw(width * r, new Color(GOLD)); return { img: dc.getImage(), size };
}
function dotsImage(lessons, now, focusLesson, h) {
  const gap = 5, activeW = h * 3.5; let total = 0;
  lessons.forEach((l, i) => { total += (l.start <= now && now < l.end ? activeW : h) + (i ? gap : 0); });
  const size = new Size(Math.max(total, 1), h), dc = new DrawContext(); dc.size = size; dc.opaque = false; dc.respectScreenScale = true;
  const pill = (x, width, color) => { dc.setFillColor(color); const p = new Path(); p.addRoundedRect(new Rect(x, 0, width, h), h / 2, h / 2); dc.addPath(p); dc.fillPath(); };
  let x = 0;
  for (const l of lessons) {
    const cur = l.start <= now && now < l.end, done = l.end <= now;
    if (cur) { pill(x, activeW, new Color("#ffffff", 0.3)); pill(x, Math.max(h, activeW * ((now - l.start) / (l.end - l.start))), new Color(GOLD)); x += activeW + gap; }
    else { const isFocus = focusLesson && l.start.getTime() === focusLesson.start.getTime(); pill(x, h, new Color("#ffffff", done ? 0.9 : isFocus ? 0.65 : 0.28)); x += h + gap; }
  }
  return { img: dc.getImage(), size };
}
function addBadge(parent, emoji, size, fontSize) {
  const b = parent.addStack(); b.size = new Size(size, size); b.cornerRadius = size * 0.28; b.backgroundColor = new Color("#ffffff", 0.18); b.centerAlignContent(); b.addSpacer();
  const t = b.addText(emoji); t.font = Font.systemFont(fontSize); b.addSpacer();
}
function addPill(parent, text, fontSize, bgOpacity = 0.26, textColor = "#ffffff") {
  const p = parent.addStack(); p.backgroundColor = new Color("#000000", bgOpacity); p.cornerRadius = 7; p.setPadding(2, 7, 2, 7);
  const t = p.addText(text); t.font = Font.semiboldSystemFont(fontSize); t.textColor = new Color(textColor); t.lineLimit = 1; t.minimumScaleFactor = 0.65;
}
function addLabel(parent, text, color, opacity) {
  const t = parent.addText(text); t.font = Font.heavySystemFont(9.5); t.textColor = new Color(color || "#ffffff", opacity == null ? 0.68 : opacity); t.lineLimit = 1; t.minimumScaleFactor = 0.7;
}
function buildingChanged(a, b) { return a && b && a.offset === b.offset && a.place && b.place && a.place.full !== b.place.full; }

// ───────────── КАРТОЧКА 1 ─────────────
function renderCard1(w, family, next, all, current, examFile, stale, now, emptyMsg, weather, cfg) {
  const topLesson = current || next;
  if (!topLesson) {
    setGradient(w, ["#232526", "#414345"]); w.setPadding(16, 16, 16, 16); w.addSpacer();
    const t = w.addText(emptyMsg); t.font = Font.heavySystemFont(18); t.textColor = Color.white();
    if (examFile) { w.addSpacer(6); const s = w.addText("📄 Опубликовано расписание экзаменов. Нажми, чтобы открыть"); s.font = Font.mediumSystemFont(11); s.textColor = new Color("#ffffff", 0.8); }
    w.addSpacer(); return;
  }
  const botLesson = current ? next : all.find((l) => l.start > topLesson.start);
  const hasGap = topLesson && botLesson && topLesson.offset === botLesson.offset && topLesson.num && botLesson.num && botLesson.num - topLesson.num > 1;
  const moveBldg = buildingChanged(topLesson, botLesson);
  const leave = getLeaveBanner(all, current, next, now, weather, cfg);
  const th = theme(topLesson.name); setGradient(w, th.c);
  const activeOffset = current ? 0 : topLesson.offset, dayList = all.filter((l) => l.offset === activeOffset);

  if (family === "small") {
    w.setPadding(11, 12, 11, 12);
    if (current) {
      const h1 = w.addStack(); h1.centerAlignContent(); addLabel(h1, `● СЕЙЧАС · ${current.num || "★"}П`, GOLD, 1); h1.addSpacer(); addLiveWhen(h1, current, now, 9.5, true); w.addSpacer(3);
      const t1 = w.addText(`${theme(current.name).e} ${current.name}`); t1.font = Font.heavySystemFont(12.5); t1.textColor = Color.white(); t1.lineLimit = 1; t1.minimumScaleFactor = 0.7;
      const s1 = w.addText(`${fmt(current.start)}–${fmt(current.end)}${current.room ? " · " + current.room.replace("каб. ", "к.") : ""}`); s1.font = Font.mediumSystemFont(10); s1.textColor = new Color("#ffffff", 0.8); s1.lineLimit = 1;
      w.addSpacer(6); const sep = w.addStack(); sep.size = new Size(0, 1); sep.backgroundColor = new Color("#ffffff", 0.2); sep.addSpacer(); w.addSpacer(6);
      if (botLesson) {
        const h2 = w.addStack(); h2.centerAlignContent(); addLabel(h2, botLesson.offset === 0 ? `ДАЛЬШЕ · ${botLesson.num || "★"}П` : dayLabel(botLesson).toUpperCase(), "#ffffff", 0.7); h2.addSpacer(); addLiveWhen(h2, botLesson, now, 9.5, true); w.addSpacer(3);
        const t2 = w.addText(`${theme(botLesson.name).e} ${botLesson.name}`); t2.font = Font.boldSystemFont(12); t2.textColor = Color.white(); t2.lineLimit = 1; t2.minimumScaleFactor = 0.7;
        const s2 = w.addText([fmt(botLesson.start), botLesson.room.replace("каб. ", "к."), botLesson.place && botLesson.place.tiny].filter(Boolean).join(" · ")); s2.font = Font.mediumSystemFont(10); s2.textColor = new Color("#ffffff", 0.85); s2.lineLimit = 1;
      } else { const t2 = w.addText("Последняя пара 🎉"); t2.font = Font.boldSystemFont(11.5); t2.textColor = new Color("#ffffff", 0.85); }
      w.addSpacer(); return;
    }
    const top = w.addStack(); top.centerAlignContent(); addBadge(top, th.e, 30, 17); top.addSpacer(); addLiveWhen(top, topLesson, now, 10.5, true); w.addSpacer(4);
    const title = w.addText((topLesson.changed ? "⚠️ " : "") + topLesson.name); title.font = Font.heavySystemFont(13.5); title.textColor = Color.white(); title.lineLimit = 2; title.minimumScaleFactor = 0.65; w.addSpacer(2);
    const time = w.addText(`${fmt(topLesson.start)}–${fmt(topLesson.end)}`); time.font = Font.boldSystemFont(12.5); time.textColor = new Color("#ffffff", 0.95); w.addSpacer(2);
    const loc = [topLesson.room, topLesson.place && topLesson.place.short].filter(Boolean).join(" · ");
    if (loc) { const lt = w.addText(loc); lt.font = Font.mediumSystemFont(9.5); lt.textColor = new Color("#ffffff", 0.85); lt.lineLimit = 1; lt.minimumScaleFactor = 0.65; }
    w.addSpacer();
    if (leave) { const lv = w.addText(`${leave.late ? "🏃 Пора!" : "🚶 " + fmt(leave.leaveAt)}${leave.weather ? " · " + leave.weather : ""}`); lv.font = Font.semiboldSystemFont(9.5); lv.textColor = new Color(leave.late ? CORAL : MINT); lv.lineLimit = 1; lv.minimumScaleFactor = 0.65; }
    else { const d = dotsImage(dayList, now, topLesson, 5.5); const im = w.addImage(d.img); im.imageSize = d.size; }
    return;
  }

  if (family === "large") {
    const dim = widgetDims("large"); w.setPadding(12, 14, 11, 14);
    if (leave) {
      const bar = w.addStack(); bar.layoutHorizontally(); bar.centerAlignContent(); bar.backgroundColor = new Color("#000000", 0.28); bar.cornerRadius = 11; bar.setPadding(6, 10, 6, 10);
      const lt = bar.addText(leave.text); lt.font = Font.boldSystemFont(11); lt.textColor = new Color(leave.late ? CORAL : MINT); lt.lineLimit = 1; lt.minimumScaleFactor = 0.75;
      if (leave.weather) { bar.addSpacer(); const wt = bar.addText(leave.weather); wt.font = Font.semiboldSystemFont(11); wt.textColor = new Color("#ffffff", 0.92); wt.lineLimit = 1; wt.minimumScaleFactor = 0.75; }
      w.addSpacer(8);
    }
    const compactCard = !!leave;
    const renderBlock = (lesson, isPrimary, headerTitle, extraTag) => {
      const box = w.addStack(); box.layoutVertically(); box.backgroundColor = new Color(isPrimary ? "#ffffff" : "#000000", isPrimary ? 0.13 : 0.24); box.cornerRadius = 15; box.setPadding(compactCard ? 9 : 11, 13, compactCard ? 9 : 11, 13);
      const hRow = box.addStack(); hRow.layoutHorizontally(); hRow.centerAlignContent();
      addLabel(hRow, headerTitle + (lesson.changed ? " · ⚠️ ЗАМЕНА" : "") + (isPrimary && stale ? " · ОФЛАЙН" : ""), isPrimary && current ? GOLD : "#ffffff", isPrimary && current ? 1 : 0.72);
      hRow.addSpacer(); addLiveWhen(hRow, lesson, now, isPrimary ? 11.5 : 11, false); box.addSpacer(compactCard ? 6 : 8);
      const mid = box.addStack(); mid.layoutHorizontally(); mid.centerAlignContent();
      addBadge(mid, theme(lesson.name).e, isPrimary ? (compactCard ? 38 : 44) : (compactCard ? 36 : 40), isPrimary ? 22 : 20); mid.addSpacer(10);
      const info = mid.addStack(); info.layoutVertically();
      const title = info.addText(lesson.name); title.font = Font.heavySystemFont(isPrimary ? (compactCard ? 16 : 17) : (compactCard ? 14.5 : 15.5)); title.textColor = Color.white(); title.lineLimit = 2; title.minimumScaleFactor = 0.72;
      const metaParts = [];
      if (lesson.teachers && lesson.teachers.length) metaParts.push(lesson.teachers.join(", "));
      if (lesson.subgroupPicked) metaParts.push(`${lesson.subgroupPicked} подгр.`);
      else if (lesson.subgroups) metaParts.push("2 подгр.");
      if (lesson.was) metaParts.push(`было: ${shortName(lesson.was, 16)}`);
      if (metaParts.length) { info.addSpacer(2); const mt = info.addText(metaParts.join(" · ")); mt.font = Font.mediumSystemFont(10.5); mt.textColor = new Color("#ffffff", 0.72); mt.lineLimit = 1; mt.minimumScaleFactor = 0.75; }
      box.addSpacer(compactCard ? 7 : 9);
      const bot = box.addStack(); bot.layoutHorizontally(); bot.centerAlignContent();
      const tm = bot.addText(`${fmt(lesson.start)} – ${fmt(lesson.end)}`); tm.font = Font.heavySystemFont(isPrimary ? (compactCard ? 17.5 : 19) : (compactCard ? 15.5 : 16.5)); tm.textColor = Color.white(); tm.lineLimit = 1; tm.minimumScaleFactor = 0.8; bot.addSpacer();
      if (lesson.room) addPill(bot, lesson.room, 11, 0.28);
      if (lesson.place) { bot.addSpacer(6); const pl = bot.addText(extraTag ? `🚶 ${lesson.place.short}` : lesson.place.short); pl.font = Font.semiboldSystemFont(11); pl.textColor = new Color(extraTag ? MINT : "#ffffff", extraTag ? 1 : 0.88); pl.lineLimit = 1; pl.minimumScaleFactor = 0.7; }
      if (isPrimary && current) { box.addSpacer(8); const bar = progressBarImage((now - lesson.start) / (lesson.end - lesson.start), dim.w - 54, 4); const bi = box.addImage(bar.img); bi.imageSize = bar.size; }
    };
    renderBlock(topLesson, true, current ? `● СЕЙЧАС · ${current.num ? current.num + " ПАРА" : "ЭКЗАМЕН"}` : `БЛИЖАЙШАЯ · ${topLesson.num ? topLesson.num + " ПАРА" : "ЭКЗАМЕН"}`, false);
    w.addSpacer(compactCard ? 8 : 10);
    if (botLesson) {
      const botTitle = botLesson.offset !== topLesson.offset ? `${dayLabel(botLesson).toUpperCase()} · ${botLesson.num ? botLesson.num + " ПАРА" : "ЭКЗАМЕН"}`
        : hasGap ? `🕐 ОКНО ${humanMins(topLesson.end, botLesson.start).toUpperCase()} · ${botLesson.num} ПАРА` : `${current ? "СЛЕДУЮЩАЯ" : "ПОТОМ"} · ${botLesson.num ? botLesson.num + " ПАРА" : "ЭКЗАМЕН"}`;
      renderBlock(botLesson, false, botTitle, moveBldg);
    } else {
      const box = w.addStack(); box.layoutVertically(); box.backgroundColor = new Color("#000000", 0.22); box.cornerRadius = 15; box.setPadding(12, 14, 12, 14);
      addLabel(box, "ПОСЛЕ ЭТОЙ ПАРЫ", "#ffffff", 0.65); box.addSpacer(5);
      const t = box.addText(examFile ? "📄 Выложено расписание экзаменов" : "Пар больше нет — можно отдыхать 🎉"); t.font = Font.boldSystemFont(13.5); t.textColor = Color.white();
    }
    w.addSpacer();
    const foot = w.addStack(); foot.layoutHorizontally(); foot.centerAlignContent();
    const d = dotsImage(dayList, now, current || topLesson, 7); const im = foot.addImage(d.img); im.imageSize = d.size; foot.addSpacer();
    if (dayList.length) { const ft = foot.addText(`${activeOffset === 0 ? "Сегодня" : dayLabel(dayList[0])}: ${pluralPairs(dayList.length)} · до ${fmt(dayList[dayList.length - 1].end)}`); ft.font = Font.semiboldSystemFont(10.5); ft.textColor = new Color("#ffffff", 0.78); ft.lineLimit = 1; }
    return;
  }

  const dim = widgetDims("medium"), padX = 12, gap = 8, colW = Math.floor((dim.w - padX * 2 - gap) / 2);
  w.setPadding(10, padX, 10, padX);
  const root = w.addStack(); root.layoutHorizontally();
  const renderHalf = (lesson, isLeft, headerTxt, extraTag) => {
    const col = root.addStack(); col.layoutVertically(); col.size = new Size(colW, 0);
    col.backgroundColor = new Color(isLeft ? "#ffffff" : "#000000", isLeft ? 0.12 : 0.24); col.cornerRadius = 14; col.setPadding(8, 10, 8, 10);
    addLabel(col, headerTxt + (lesson.changed ? " ⚠" : ""), isLeft && current ? GOLD : "#ffffff", isLeft && current ? 1 : 0.7); col.addSpacer(4);
    const row = col.addStack(); row.layoutHorizontally(); row.centerAlignContent(); addBadge(row, theme(lesson.name).e, 26, 14); row.addSpacer(6);
    const title = row.addText(lesson.name); title.font = Font.heavySystemFont(12.5); title.textColor = Color.white(); title.lineLimit = 2; title.minimumScaleFactor = 0.68; col.addSpacer(5);
    const tm = col.addText(`${fmt(lesson.start)} – ${fmt(lesson.end)}`); tm.font = Font.heavySystemFont(15); tm.textColor = Color.white(); tm.lineLimit = 1; tm.minimumScaleFactor = 0.8; col.addSpacer(2);
    if (isLeft && leave) { const lv = col.addText(`${leave.late ? "🏃 Пора!" : "🚶 в " + fmt(leave.leaveAt)}${leave.weather ? " · " + leave.weather : ""}`); lv.font = Font.semiboldSystemFont(10); lv.textColor = new Color(leave.late ? CORAL : MINT); lv.lineLimit = 1; lv.minimumScaleFactor = 0.65; }
    else addLiveWhen(col, lesson, now, 10.5, false);
    col.addSpacer();
    const locRow = col.addStack(); locRow.layoutHorizontally(); locRow.centerAlignContent();
    if (lesson.room) addPill(locRow, lesson.room.replace("каб. ", "к."), 10, 0.28);
    if (lesson.place) { locRow.addSpacer(5); const pl = locRow.addText(extraTag ? `🚶${lesson.place.short}` : lesson.place.short); pl.font = Font.semiboldSystemFont(9.5); pl.textColor = new Color(extraTag ? MINT : "#ffffff", extraTag ? 1 : 0.85); pl.lineLimit = 1; pl.minimumScaleFactor = 0.65; }
    if (isLeft) { col.addSpacer(4); const d = dotsImage(dayList, now, current || topLesson, 5); const im = col.addImage(d.img); im.imageSize = d.size; }
  };
  renderHalf(topLesson, true, current ? `● СЕЙЧАС · ${current.num ? current.num + " ПАРА" : "ЭКЗ"}` : `БЛИЖАЙШАЯ · ${topLesson.num ? topLesson.num + " ПАРА" : "ЭКЗ"}`, false);
  root.addSpacer(gap);
  if (botLesson) {
    const rightHead = botLesson.offset !== topLesson.offset ? `${dayLabel(botLesson).toUpperCase()} · ${botLesson.num || "★"}П`
      : hasGap ? `🕐 ОКНО · ${botLesson.num} ПАРА` : `${current ? "СЛЕДУЮЩАЯ" : "ПОТОМ"} · ${botLesson.num ? botLesson.num + " ПАРА" : "ЭКЗ"}`;
    renderHalf(botLesson, false, rightHead, moveBldg);
  } else {
    const col = root.addStack(); col.layoutVertically(); col.size = new Size(colW, 0); col.backgroundColor = new Color("#000000", 0.22); col.cornerRadius = 14; col.setPadding(10, 10, 10, 10);
    addLabel(col, "ПОТОМ", "#ffffff", 0.65); col.addSpacer();
    const t = col.addText(examFile ? "📄 Есть расписание экзаменов" : "Последняя пара 🎉"); t.font = Font.boldSystemFont(12); t.textColor = new Color("#ffffff", 0.88); col.addSpacer();
  }
}

// ───────────── КАРТОЧКА 2 ─────────────
function renderDayList(w, family, offset, all, next, now, emptyMsg, stale, weather) {
  setGradient(w, ["#1C2434", "#111622"]);
  const day = addDays(startOfDay(now), offset), list = all.filter((l) => l.offset === offset);
  const prefix = offset === 0 ? "СЕГОДНЯ" : offset === 1 ? "ЗАВТРА" : DAY_SHORT[day.getDay()].toUpperCase();
  const isLarge = family === "large", isSmall = family === "small";
  w.setPadding(isLarge ? 13 : 11, isSmall ? 11 : 14, isLarge ? 12 : 11, isSmall ? 11 : 14);
  const head = w.addStack(); head.layoutHorizontally(); head.centerAlignContent();
  addLabel(head, `${prefix} · ${DAY_SHORT[day.getDay()].toUpperCase()}, ${ddmmyy(day)}`, GOLD, 1); head.addSpacer();
  const endInfo = list.length && !isSmall ? ` · ДО ${fmt(list[list.length - 1].end)}` : "";
  const wBadge = isLarge && offset <= 1 ? weatherSummary(weather, offset) : "";
  addLabel(head, ((list.length ? pluralPairs(list.length) + endInfo : "выходной") + (wBadge ? " · " + wBadge : "") + (stale ? " · офл." : "")).toUpperCase(), "#ffffff", 0.65);
  w.addSpacer(isLarge ? 9 : 6);
  if (!list.length) {
    w.addSpacer();
    const t = w.addText(offset === 0 ? "Сегодня пар нет 🎉" : emptyMsg); t.font = Font.boldSystemFont(isSmall ? 13 : 17); t.textColor = Color.white();
    if (next) { w.addSpacer(6); const s = w.addText(`Дальше: ${DAY_SHORT[next.dow]} ${fmt(next.start)} · ${next.name}${next.room ? " (" + next.room + ")" : ""}`); s.font = Font.mediumSystemFont(11.5); s.textColor = new Color("#ffffff", 0.72); s.lineLimit = 2; }
    w.addSpacer(); return;
  }
  const compact = list.length >= 5 && !isLarge, denseLarge = isLarge && list.length >= 5;
  for (let idx = 0; idx < Math.min(list.length, isSmall ? 5 : 6); idx++) {
    const l = list[idx], prev = idx > 0 ? list[idx - 1] : null;
    const isCur = l.start <= now && now < l.end, isNext = !isCur && next && l.start.getTime() === next.start.getTime(), isDone = l.end <= now;
    const dim = isDone ? 0.42 : 1;
    if (isLarge) {
      if (prev && prev.num && l.num && l.num - prev.num > 1 && list.length <= 5) { const g = w.addText(`   🕐 окно ${humanMins(prev.end, l.start)}`); g.font = Font.mediumSystemFont(9.5); g.textColor = new Color("#ffffff", 0.45); w.addSpacer(3); }
      const card = w.addStack(); card.layoutVertically(); card.backgroundColor = new Color("#ffffff", isCur ? 0.19 : isNext ? 0.12 : 0.06); card.cornerRadius = 11; card.setPadding(denseLarge ? 5 : 7, 10, denseLarge ? 5 : 7, 10);
      const top = card.addStack(); top.layoutHorizontally(); top.centerAlignContent();
      const subj = top.addText(`${l.num ? l.num + " · " : ""}${theme(l.name).e} ${l.changed ? "⚠️ " : ""}${l.name}`); subj.font = Font.boldSystemFont(denseLarge ? 11.5 : 12.5); subj.textColor = new Color(isCur ? GOLD : "#ffffff", dim); subj.lineLimit = 1; subj.minimumScaleFactor = 0.75; top.addSpacer(8);
      const tm = top.addText(`${fmt(l.start)}–${fmt(l.end)}`); tm.font = Font.semiboldSystemFont(denseLarge ? 10.5 : 11); tm.textColor = new Color("#ffffff", isDone ? 0.4 : 0.88); tm.lineLimit = 1;
      card.addSpacer(denseLarge ? 2 : 3);
      const bot = card.addStack(); bot.layoutHorizontally(); bot.centerAlignContent();
      const locParts = [l.room, l.place && (isCur || isNext ? l.place.short : (l.place.fullWithFloor || l.place.full))];
      if (!isCur && !isNext && l.teachers && l.teachers.length) locParts.push(l.teachers[0]);
      const lt = bot.addText(locParts.filter(Boolean).join(" · ") || "—"); lt.font = Font.mediumSystemFont(denseLarge ? 10 : 10.5); lt.textColor = new Color("#ffffff", isDone ? 0.35 : 0.72); lt.lineLimit = 1; lt.minimumScaleFactor = 0.7;
      if (isCur || (isNext && l.offset === 0)) { bot.addSpacer(8); addLiveWhen(bot, l, now, denseLarge ? 10 : 10.5, false); }
      w.addSpacer(denseLarge ? 5 : 6);
    } else {
      const row = w.addStack(); row.layoutHorizontally(); row.centerAlignContent();
      if (isCur || isNext) { row.backgroundColor = new Color("#ffffff", isCur ? 0.16 : 0.09); row.cornerRadius = 6; row.setPadding(2, 5, 2, 5); } else row.setPadding(1, 5, 1, 5);
      const numT = row.addText(l.num ? `${l.num}` : "★"); numT.font = Font.heavySystemFont(compact ? 10 : 11); numT.textColor = new Color(isCur || isNext ? GOLD : "#ffffff", isCur || isNext ? 1 : isDone ? 0.35 : 0.7); row.addSpacer(5);
      if (!isSmall) { const tm = row.addText(fmt(l.start)); tm.font = Font.mediumSystemFont(compact ? 10 : 10.5); tm.textColor = new Color("#ffffff", isDone ? 0.35 : 0.65); tm.lineLimit = 1; row.addSpacer(6); }
      const subj = row.addText((l.changed ? "⚠️ " : "") + (isSmall ? cleanSubject(l.name, true) : l.name)); subj.font = Font.semiboldSystemFont(compact ? 10.5 : 11.5); subj.textColor = new Color("#ffffff", dim); subj.lineLimit = 1; subj.minimumScaleFactor = 0.7; row.addSpacer(6);
      const roomShort = l.room.replace("каб. ", "к.");
      const loc = isSmall ? [roomShort, l.place && l.place.tiny].filter(Boolean).join("·") : [roomShort, l.place && l.place.short].filter(Boolean).join(" · ");
      if (loc) { const lt = row.addText(loc); lt.font = Font.semiboldSystemFont(compact ? 9.5 : 10); lt.textColor = new Color(isCur ? GOLD : "#ffffff", isCur ? 1 : isDone ? 0.35 : 0.78); lt.lineLimit = 1; lt.minimumScaleFactor = 0.62; }
      w.addSpacer(compact ? 3 : 5);
    }
  }
  if (isLarge && list.length <= 4) {
    w.addSpacer();
    const tmrwDay = addDays(day, 1), tmrw = all.filter((l) => l.offset === offset + 1);
    const foot = w.addStack(); foot.layoutVertically(); foot.backgroundColor = new Color("#ffffff", 0.05); foot.cornerRadius = 10; foot.setPadding(7, 10, 7, 10);
    const fh = foot.addStack(); fh.layoutHorizontally(); fh.centerAlignContent();
    addLabel(fh, `ЗАВТРА · ${DAY_SHORT[tmrwDay.getDay()].toUpperCase()}, ${ddmmyy(tmrwDay)}`, "#ffffff", 0.62); fh.addSpacer();
    addLabel(fh, (tmrw.length ? `${pluralPairs(tmrw.length)} · ${fmt(tmrw[0].start)}–${fmt(tmrw[tmrw.length - 1].end)}` : "выходной").toUpperCase(), tmrw.length ? GOLD : "#ffffff", tmrw.length ? 0.9 : 0.45);
    if (tmrw.length) { foot.addSpacer(3); const ft = foot.addText(tmrw.map((x) => `${x.num || "★"}) ${cleanSubject(x.name, true)}${x.rawRooms ? " " + x.rawRooms : ""}`).join("  ·  ")); ft.font = Font.mediumSystemFont(10); ft.textColor = new Color("#ffffff", 0.78); ft.lineLimit = 1; ft.minimumScaleFactor = 0.75; }
  } else w.addSpacer();
}

// ───────────── КАРТОЧКА 3 и 4 ─────────────
function renderWeekGrid(w, family, data, now, stale, weekOffset, cfg) {
  setGradient(w, weekOffset > 0 ? ["#191B2E", "#0E101E"] : ["#161D2B", "#0E131E"]);
  const today = startOfDay(now), baseMon = getTargetWeekMonday(data, now), mon = addDays(baseMon, weekOffset * 7), sat = addDays(mon, 5);
  const hasWeek = data.weeks.some((wk) => wk.start === iso(mon));
  const isLarge = family === "large", isSmall = family === "small";
  const padX = isLarge ? 12 : 9, padY = isLarge ? 11 : 7;
  w.setPadding(padY, padX, padY, padX);
  const head = w.addStack(); head.layoutHorizontally(); head.centerAlignContent();
  addLabel(head, `${weekOffset > 0 ? "СЛЕД. НЕДЕЛЯ" : "НЕДЕЛЯ"} · ${ddmmyy(mon)}–${ddmmyy(sat)}`, weekOffset > 0 ? MINT : GOLD, 1); head.addSpacer();
  addLabel(head, stale ? "ОФЛАЙН" : (cfg.subgroup > 0 ? `${cfg.subgroup}П · ${cfg.group}` : cfg.group), "#ffffff", 0.5);
  w.addSpacer(isLarge ? 7 : 4);
  if (weekOffset > 0 && !hasWeek) {
    w.addSpacer();
    const t = w.addText("Следующая неделя ещё не выложена ⏳"); t.font = Font.heavySystemFont(isSmall ? 13 : 16); t.textColor = Color.white(); w.addSpacer(5);
    const s = w.addText("Обычно её публикуют в пятницу или на выходных."); s.font = Font.mediumSystemFont(isSmall ? 10 : 12); s.textColor = new Color("#ffffff", 0.65);
    w.addSpacer(); return;
  }
  const days = [];
  for (let i = 0; i < 6; i++) { const d = addDays(mon, i); days.push({ date: d, isToday: iso(d) === iso(today), isPast: d < today, lessons: buildDayLessons(data, d, today, cfg.subgroup) }); }
  if (isSmall) {
    for (const d of days) {
      const r = w.addStack(); r.layoutHorizontally(); r.centerAlignContent();
      const dt = r.addText(DAY_SHORT[d.date.getDay()]); dt.font = Font.heavySystemFont(9.5); dt.textColor = new Color(d.isToday ? GOLD : "#ffffff", d.isPast ? 0.4 : 0.92); r.addSpacer(5);
      const t = r.addText(d.lessons.length ? d.lessons.map((l) => `${l.num || "★"}(${l.rawRooms || "—"})`).join(" ") : "выходной"); t.font = Font.mediumSystemFont(9); t.textColor = new Color("#ffffff", d.isPast ? 0.35 : 0.8); t.lineLimit = 1; t.minimumScaleFactor = 0.65;
      w.addSpacer(4);
    }
    w.addSpacer(); return;
  }
  const dim = widgetDims(family), cols = isLarge ? 2 : 3, rows = isLarge ? 3 : 2, gap = isLarge ? 7 : 5, headerH = isLarge ? 19 : 15;
  const colW = Math.floor((dim.w - padX * 2 - gap * (cols - 1)) / cols), rowH = Math.floor((dim.h - padY * 2 - headerH - gap * (rows - 1)) / rows);
  for (let r = 0; r < rows; r++) {
    const rowStack = w.addStack(); rowStack.layoutHorizontally();
    for (let c = 0; c < cols; c++) {
      const d = days[r * cols + c];
      const box = rowStack.addStack(); box.layoutVertically(); box.size = new Size(colW, rowH);
      box.backgroundColor = new Color("#ffffff", d.isToday ? 0.16 : 0.06); box.cornerRadius = isLarge ? 11 : 8; box.setPadding(isLarge ? 6 : 3.5, isLarge ? 8 : 5, isLarge ? 5 : 3, isLarge ? 8 : 5);
      const dh = box.addStack(); dh.layoutHorizontally(); dh.centerAlignContent();
      const dTitle = dh.addText(`${DAY_SHORT[d.date.getDay()].toUpperCase()} ${ddmmyy(d.date)}`); dTitle.font = Font.heavySystemFont(isLarge ? 10 : 8); dTitle.textColor = new Color(d.isToday ? GOLD : "#ffffff", d.isPast ? 0.45 : 0.95); dTitle.lineLimit = 1; dh.addSpacer();
      if (d.lessons.length) { const cnt = dh.addText(isLarge ? `${fmt(d.lessons[0].start)}–${fmt(d.lessons[d.lessons.length - 1].end)}` : `${d.lessons.length}`); cnt.font = Font.semiboldSystemFont(isLarge ? 8.5 : 7.5); cnt.textColor = new Color("#ffffff", d.isPast ? 0.3 : 0.5); cnt.lineLimit = 1; }
      box.addSpacer(isLarge ? 4 : 2);
      if (!d.lessons.length) { box.addSpacer(); const em = box.addText("выходной"); em.font = Font.mediumSystemFont(isLarge ? 10.5 : 8); em.textColor = new Color("#ffffff", 0.35); box.addSpacer(); }
      else {
        const cntL = d.lessons.length;
        const fSize = isLarge ? (cntL >= 6 ? 9 : cntL === 5 ? 9.5 : 10.5) : (cntL >= 5 ? 7 : cntL === 4 ? 7.8 : 8.2);
        const rowGap = isLarge ? (cntL >= 6 ? 1 : cntL === 5 ? 2 : 3) : (cntL >= 5 ? 0 : 1);
        for (const l of d.lessons.slice(0, 6)) {
          const lr = box.addStack(); lr.layoutHorizontally(); lr.centerAlignContent();
          const done = l.end <= now, isCur = l.start <= now && now < l.end;
          const num = lr.addText(l.num ? `${l.num} ` : "★ "); num.font = Font.heavySystemFont(fSize); num.textColor = new Color(isCur || (d.isToday && !done) ? GOLD : "#ffffff", isCur ? 1 : done ? 0.35 : 0.65);
          const subj = lr.addText((l.changed ? "⚠" : "") + cleanSubject(l.name, !isLarge)); subj.font = Font.semiboldSystemFont(fSize); subj.textColor = new Color("#ffffff", done ? 0.4 : 0.95); subj.lineLimit = 1; subj.minimumScaleFactor = 0.65; lr.addSpacer();
          const loc = [l.rawRooms, l.place && l.place.tiny].filter(Boolean).join("·");
          if (loc) { const lt = lr.addText(loc); lt.font = Font.mediumSystemFont(fSize - 0.3); lt.textColor = new Color(isCur ? GOLD : "#ffffff", isCur ? 1 : done ? 0.35 : 0.78); lt.lineLimit = 1; lt.minimumScaleFactor = 0.65; }
          if (rowGap) box.addSpacer(rowGap);
        }
        box.addSpacer();
      }
      if (c < cols - 1) rowStack.addSpacer(gap);
    }
    if (r < rows - 1) w.addSpacer(gap);
  }
}

// ───────────── WebView Приложение (7 вкладок + выбор группы/куратора + инструкция ❓) ─────────────
function safeJson(obj) {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c").replace(/>/g, "\\u003e")
    .replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

function buildAppHtml(payload) {
  const dataJson = safeJson(payload);
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">
<title>Расписание КАП</title>
<style>
  :root{
    --bg:#0d111a; --card:#161d2b; --card2:#1d273a; --line:rgba(255,255,255,.08);
    --text:#f4f6fb; --muted:rgba(244,246,251,.62); --gold:#ffd479; --mint:#7bf1a8;
    --coral:#ff8b8b; --blue:#64a8ff; --arch:#c4a7ff; --cur:#ff9f43;
    --mine-bg:linear-gradient(135deg,rgba(26,64,52,.52),#161d2b);
    --arch-bg:linear-gradient(135deg,rgba(62,43,96,.48),#161d2b);
    --cur-bg:linear-gradient(135deg,rgba(98,56,16,.54),#161d2b);
  }
  *{box-sizing:border-box;-webkit-tap-highlight-color:transparent;}
  body{margin:0;padding:0 0 44px;background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif;font-size:14px;line-height:1.38;}
  .sticky{position:sticky;top:0;z-index:20;background:rgba(13,17,26,.94);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);border-bottom:1px solid var(--line);padding:10px 14px;}
  .topbar{display:flex;flex-direction:column;align-items:center;text-align:center;padding:4px 54px 8px;}
  .brand{font-size:16px;font-weight:800;letter-spacing:-.2px;}
  .submeta{font-size:10.5px;color:var(--muted);margin-top:2px;}
  .btn{background:var(--card2);color:var(--text);border:1px solid var(--line);border-radius:10px;padding:6px 10px;font-size:12px;font-weight:600;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;gap:4px;cursor:pointer;}
  .btn:active{opacity:.72;}
  .btn.primary{background:var(--gold);color:#131722;border-color:var(--gold);font-weight:800;}
  .search-row{display:flex;gap:6px;align-items:center;margin-bottom:8px;}
  .search-wrap{position:relative;flex:1;}
  .act-btn{height:38px;width:36px;padding:0;border-radius:11px;font-size:15px;flex:0 0 auto;}
  .search{width:100%;background:var(--card2);color:var(--text);border:1px solid var(--line);border-radius:12px;padding:9px 30px 9px 30px;font-size:14.5px;outline:none;}
  .search:focus{border-color:var(--gold);}
  .search-ic{position:absolute;left:9px;top:50%;transform:translateY(-50%);opacity:.6;font-size:13.5px;pointer-events:none;}
  .clear-btn{position:absolute;right:6px;top:50%;transform:translateY(-50%);background:rgba(255,255,255,.14);color:#fff;border:0;border-radius:50%;width:21px;height:21px;font-size:11.5px;display:none;align-items:center;justify-content:center;cursor:pointer;}
  .tabs{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;}
  .tabs::-webkit-scrollbar{display:none;}
  .tab{flex:0 0 auto;padding:6px 12px;border-radius:999px;font-size:12.5px;font-weight:700;background:var(--card);color:var(--muted);border:1px solid var(--line);cursor:pointer;display:inline-flex;align-items:center;gap:5px;}
  .tab.active{background:var(--gold);color:#131722;border-color:var(--gold);}
  .tab-badge{background:var(--coral);color:#131722;font-size:10.5px;font-weight:800;padding:1px 6px;border-radius:999px;line-height:1.2;}
  .tab.active .tab-badge{background:#131722;color:var(--gold);}
  .wrap{padding:12px 14px;}
  .chips{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;}
  .chip{padding:4px 10px;border-radius:999px;font-size:11.5px;font-weight:600;background:var(--card);color:var(--muted);border:1px solid var(--line);cursor:pointer;}
  .chip.active{background:rgba(100,168,255,.22);color:var(--blue);border-color:rgba(100,168,255,.45);}
  .chip.mint.active{background:rgba(123,241,168,.2);color:var(--mint);border-color:rgba(123,241,168,.5);}
  .chip.arch.active{background:rgba(196,167,255,.2);color:var(--arch);border-color:rgba(196,167,255,.5);}
  .card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px;margin-bottom:10px;}
  .card.clickable{cursor:pointer;}
  .card.clickable:active{background:var(--card2);}
  .card.mine{border-color:rgba(255,212,121,.5);background:linear-gradient(135deg,#1f273b,#161d2b);}
  .card.mine-active{border-color:rgba(123,241,168,.48);border-left:3.5px solid var(--mint);background:var(--mine-bg);}
  .card.mine-arch{border-color:rgba(196,167,255,.45);border-left:3.5px solid var(--arch);background:var(--arch-bg);}
  .card.is-curator{border-color:rgba(255,159,67,.58);border-left:3.5px solid var(--cur);background:var(--cur-bg);}
  .card.past-item{opacity:.68;}
  .row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;}
  .title{font-weight:700;font-size:14.5px;}
  .muted{color:var(--muted);font-size:12px;}
  .pill{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:8px;font-size:11px;font-weight:700;background:rgba(255,255,255,.08);color:var(--text);}
  .pill.gold{background:rgba(255,212,121,.16);color:var(--gold);}
  .pill.mint{background:rgba(123,241,168,.18);color:var(--mint);}
  .pill.coral{background:rgba(255,139,139,.16);color:var(--coral);}
  .pill.blue{background:rgba(100,168,255,.16);color:var(--blue);}
  .pill.arch{background:rgba(196,167,255,.18);color:var(--arch);}
  .pill.cur{background:rgba(255,159,67,.22);color:var(--cur);}
  .day-head{font-size:12px;font-weight:800;letter-spacing:.3px;text-transform:uppercase;color:var(--muted);margin:14px 2px 6px;display:flex;justify-content:space-between;align-items:center;}
  .day-head.today{color:var(--gold);}
  .lesson{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:9px 11px;margin-bottom:6px;}
  .lesson.cur{border-color:var(--gold);background:rgba(255,212,121,.08);}
  .lesson.mine-active{border-left:3.5px solid var(--mint);border-color:rgba(123,241,168,.4);}
  .lesson.cancelled{opacity:.52;text-decoration:line-through;}
  .lesson-top{display:flex;justify-content:space-between;align-items:flex-start;gap:8px;}
  .l-num{font-weight:800;color:var(--gold);margin-right:4px;}
  .l-time{font-size:11.5px;color:var(--muted);white-space:nowrap;}
  .l-meta{margin-top:5px;display:flex;flex-wrap:wrap;gap:5px;align-items:center;}
  .link-tag{color:var(--blue);background:rgba(100,168,255,.12);padding:2px 7px;border-radius:7px;font-size:11.5px;font-weight:600;cursor:pointer;display:inline-block;}
  .link-tag.mint{color:var(--mint);background:rgba(123,241,168,.15);}
  .link-tag.arch{color:var(--arch);background:rgba(196,167,255,.16);}
  .link-tag.cur{color:var(--cur);background:rgba(255,159,67,.2);}
  .link-tag:active{opacity:.65;}
  .status-box{background:linear-gradient(135deg,#1b263b,#141b29);border:1px solid rgba(123,241,168,.3);border-radius:14px;padding:12px;margin-bottom:12px;}
  .our-box{background:var(--mine-bg);border:1px solid rgba(123,241,168,.42);border-left:4px solid var(--mint);border-radius:14px;padding:11px 12px;margin-bottom:12px;}
  .our-box.arch-only{background:var(--arch-bg);border-color:rgba(196,167,255,.42);border-left-color:var(--arch);}
  .our-box.cur-box{background:var(--cur-bg);border-color:rgba(255,159,67,.5);border-left-color:var(--cur);}
  .our-title{font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:.25px;color:var(--mint);margin-bottom:6px;}
  .our-box.arch-only .our-title{color:var(--arch);}
  .our-box.cur-box .our-title{color:var(--cur);}
  .status-line{margin:4px 0;font-size:13px;}
  .alert-box{background:rgba(255,212,121,.12);border:1px solid rgba(255,212,121,.35);border-radius:12px;padding:9px 11px;margin-bottom:10px;display:flex;gap:8px;align-items:flex-start;}
  .hero{background:linear-gradient(135deg,#1c2a4a,#141b29);border:1px solid rgba(255,212,121,.32);border-radius:14px;padding:12px;margin-bottom:10px;}
  .hero-label{font-size:10.5px;font-weight:800;text-transform:uppercase;color:var(--gold);letter-spacing:.3px;}
  .hero-main{font-size:15.5px;font-weight:800;margin-top:3px;}
  .hero-sub{font-size:12.5px;color:var(--muted);margin-top:3px;}
  .curator-strip{background:var(--cur-bg);border:1px solid rgba(255,159,67,.45);border-left:3.5px solid var(--cur);border-radius:12px;padding:8px 11px;margin-bottom:10px;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;}
  .back-bar{display:flex;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap;}
  .sec-title{font-size:12px;font-weight:800;text-transform:uppercase;color:var(--muted);margin:14px 2px 6px;}
  .empty{text-align:center;color:var(--muted);padding:28px 10px;font-size:13.5px;}
  .dot-live{display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--mint);margin-right:5px;}
  .dot-soon{display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--gold);margin-right:5px;}
  .was-line{margin-top:5px;font-size:12px;color:var(--muted);}
  .was-line s{opacity:.85;}
  .past-divider{margin:18px 2px 8px;padding-top:12px;border-top:1px solid var(--line);font-size:11.5px;font-weight:800;text-transform:uppercase;color:var(--muted);}
  .legend{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:8px;font-size:11px;color:var(--muted);}
  .lg-dot{display:inline-block;width:9px;height:9px;border-radius:3px;margin-right:4px;vertical-align:middle;}
  .modal-back{position:fixed;inset:0;z-index:50;background:rgba(6,9,15,.85);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);display:none;align-items:flex-end;justify-content:center;padding:10px;}
  .modal-back.open{display:flex;}
  .modal{background:#121826;border:1px solid rgba(255,255,255,.12);border-radius:18px;width:100%;max-height:86vh;display:flex;flex-direction:column;overflow:hidden;}
  .modal-head{padding:12px 14px;border-bottom:1px solid var(--line);display:flex;justify-content:space-between;align-items:center;}
  .modal-body{padding:12px 14px;overflow-y:auto;}
  .modal-foot{padding:10px 14px;border-top:1px solid var(--line);display:flex;gap:8px;justify-content:flex-end;}
  .field-label{font-size:11px;font-weight:800;text-transform:uppercase;color:var(--muted);margin:12px 0 6px;}
  .field-label:first-child{margin-top:0;}
  .grp-list{max-height:140px;overflow-y:auto;border:1px solid var(--line);border-radius:12px;background:#0d111a;padding:4px;}
  .grp-opt{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 10px;border-radius:9px;cursor:pointer;font-size:13px;font-weight:600;}
  .grp-opt.sel{background:rgba(255,212,121,.18);color:var(--gold);}
  .grp-opt.sel-cur{background:rgba(255,159,67,.22);color:var(--cur);}
  .sel-summary{margin-top:6px;font-size:12px;color:var(--muted);display:flex;align-items:center;justify-content:space-between;gap:8px;}
  .seg{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;}
  .seg button{background:var(--card);color:var(--muted);border:1px solid var(--line);border-radius:10px;padding:8px 6px;font-size:12.5px;font-weight:700;cursor:pointer;}
  .seg button.active{background:var(--gold);color:#131722;border-color:var(--gold);}
  .num-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;}
  .num-item label{display:block;font-size:11px;color:var(--muted);margin-bottom:4px;}
  .num-item input{width:100%;background:var(--card2);color:var(--text);border:1px solid var(--line);border-radius:10px;padding:8px 10px;font-size:14px;outline:none;text-align:center;}
  .toggle-row{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:9px 11px;border-radius:11px;background:var(--card);border:1px solid var(--line);margin-top:8px;cursor:pointer;}
  .guide-banner{background:rgba(255,212,121,.11);border:1px solid rgba(255,212,121,.34);border-radius:12px;padding:9px 11px;margin-bottom:12px;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:8px;}
  .guide-sec{margin-bottom:12px;}
  .guide-sec h4{margin:0 0 5px;font-size:13.5px;color:var(--gold);}
  .guide-sec ol,.guide-sec ul{margin:4px 0 0;padding-left:18px;font-size:12.5px;color:var(--text);}
  .guide-sec li{margin:4px 0;}
  .guide-sec code{background:rgba(255,255,255,.1);padding:1px 5px;border-radius:5px;font-size:11.5px;color:var(--gold);}
  .toast{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);z-index:70;background:#1f2a40;color:#fff;border:1px solid var(--line);border-radius:999px;padding:8px 16px;font-size:12.5px;font-weight:600;display:none;}
</style>
</head>
<body>
<div class="sticky">
  <div class="topbar">
    <div class="brand" id="brandTitle">КАП · Расписание</div>
    <div class="submeta" id="subMeta">Загрузка…</div>
  </div>
  <div class="search-row">
    <div class="search-wrap">
      <span class="search-ic">🔍</span>
      <input class="search" id="searchInput" type="search" placeholder="Препод, предмет, конс., группа…">
      <button class="clear-btn" id="clearBtn">✕</button>
    </div>
    <button class="btn act-btn" id="helpBtn" title="Инструкция">❓</button>
    <button class="btn act-btn" id="settingsBtn" title="Настройки">⚙️</button>
    <a class="btn act-btn" id="siteBtn" href="https://spbkap.ru/students/schedule/uchitelskaya">🌐</a>
  </div>
  <div class="tabs" id="tabsBar"></div>
</div>
<div class="wrap" id="app"></div>

<div class="modal-back" id="settingsModal">
  <div class="modal">
    <div class="modal-head">
      <div style="font-size:15.5px;font-weight:800;">⚙️ Моя группа и настройки</div>
      <button class="btn" id="modalCloseBtn" style="padding:4px 9px;">✕</button>
    </div>
    <div class="modal-body" id="modalBody"></div>
    <div class="modal-foot">
      <button class="btn" id="modalCancelBtn">Отмена</button>
      <button class="btn primary" id="modalSaveBtn">Сохранить</button>
    </div>
  </div>
</div>

<div class="modal-back" id="guideModal" style="z-index:55;">
  <div class="modal">
    <div class="modal-head">
      <div style="font-size:15.5px;font-weight:800;">📖 Инструкция по настройке</div>
      <button class="btn" id="guideCloseBtn" style="padding:4px 9px;">✕</button>
    </div>
    <div class="modal-body" id="guideBody"></div>
    <div class="modal-foot">
      <button class="btn primary" id="guideOkBtn">Понятно</button>
    </div>
  </div>
</div>

<div class="toast" id="toast"></div>

<script>
var PAYLOAD = ${dataJson};
var CFG = Object.assign({}, PAYLOAD.cfg);
var PAIR_TIMES = [["9:00","10:30"],["10:40","12:10"],["12:30","14:00"],["14:20","15:50"],["16:00","17:30"],["17:40","19:10"]];
var DAY_FULL = ["Понедельник","Вторник","Среда","Четверг","Пятница","Суббота"];
var DAY_FULL_BY_JS = ["Воскресенье","Понедельник","Вторник","Среда","Четверг","Пятница","Суббота"];

function esc(s){ return String(s == null ? "" : s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }
function pad2(n){ return n < 10 ? "0" + n : String(n); }
function parseIso(s){ var p = String(s).split("-"); return new Date(+p[0], +p[1]-1, +p[2]); }
function toIso(d){ return d.getFullYear() + "-" + pad2(d.getMonth()+1) + "-" + pad2(d.getDate()); }
function addDays(d, n){ var x = new Date(d.getTime()); x.setDate(x.getDate()+n); return x; }
function fmtDM(d){ return pad2(d.getDate()) + "." + pad2(d.getMonth()+1); }
function fmtDMY(s){ var p = String(s||"").split("-"); return p.length === 3 ? (p[2] + "." + p[1] + "." + p[0]) : (s || ""); }
function fmtHM(d){ return d.getHours() + ":" + pad2(d.getMinutes()); }
function atTime(d, hhmm){ var p = hhmm.split(":"); var x = new Date(d.getTime()); x.setHours(+p[0], +p[1], 0, 0); return x; }
function humanMins(ms){ var m = Math.max(1, Math.ceil(ms / 60000)); if(m < 60) return m + " мин"; var h = Math.floor(m / 60), r = m % 60; return r === 0 ? (h + " ч") : (h + " ч " + r + " мин"); }
function normSubjKey(s){ return String(s||"").toLowerCase().replace(/ё/g,"е").replace(/\\s+/g," ").trim().replace(/[.,]+$/,""); }
function normTeacher(s){ return String(s||"").replace(/\\s+/g," ").replace(/([А-ЯЁ])\\.\\s+([А-ЯЁ])\\.?/g,"$1.$2.").replace(/(\\s[А-ЯЁ]\\.[А-ЯЁ])$/,"$1.").trim(); }
function groupNum(g){ var p = String(g||"").trim().split(" "); return ((p.length >= 2 ? p[1] : p[0]) || "").split("-")[0].toUpperCase(); }
function showToast(msg){ var el = document.getElementById("toast"); el.textContent = msg; el.style.display = "block"; clearTimeout(showToast._t); showToast._t = setTimeout(function(){ el.style.display = "none"; }, 2200); }
function campusInfo(cid){ var m = (PAYLOAD.all && PAYLOAD.all.campuses) || (PAYLOAD.index && PAYLOAD.index.campuses) || PAYLOAD.campuses; return (m && m[cid]) || PAYLOAD.campuses[cid] || PAYLOAD.campuses.uch1; }
function floorOf(n){ var fls = PAYLOAD.uchFloors || []; for(var i=0;i<fls.length;i++) if(n >= fls[i][0] && n <= fls[i][1]) return fls[i][2]; return null; }
function resolveRoomMeta(rooms, cid){
  if(cid !== "uch1" && cid !== "uch3") return {place: campusInfo(cid).short, campuses:[cid], mainCampus:cid};
  var labels = [], cids = [];
  for(var i=0;i<rooms.length;i++){
    var parts = String(rooms[i]).split(/[\\/,\\s]+/);
    for(var j=0;j<parts.length;j++){
      var m = parts[j].match(/^(\\d+)/); if(!m) continue;
      var n = parseInt(m[1], 10), lbl = "", rCid = "";
      if(n >= 1 && n <= 30){ lbl = "Уч.1 к.1"; rCid = "uch1"; }
      else if(n >= 31 && n <= 79){ lbl = "Уч.1 к.2"; rCid = "uch1"; }
      else if(n >= 80){ lbl = "Уч.3"; rCid = "uch3"; }
      if(lbl){ var fl = floorOf(n), flbl = fl ? (lbl + " · " + fl + " эт.") : lbl; if(labels.indexOf(flbl) === -1) labels.push(flbl); if(cids.indexOf(rCid) === -1) cids.push(rCid); }
    }
  }
  return labels.length ? {place:labels.join(" / "), campuses:cids, mainCampus:cids[0]} : {place:campusInfo(cid).short, campuses:[cid], mainCampus:cid};
}
function pickRooms(rooms, isMine){
  var list = []; (rooms || []).forEach(function(r){ String(r).split("/").forEach(function(p){ p = p.trim(); if(p) list.push(p); }); });
  var picked = 0; if(isMine && CFG.subgroup > 0 && list.length >= CFG.subgroup){ list = [list[CFG.subgroup - 1]]; picked = CFG.subgroup; }
  return {rooms:list, picked:picked};
}

var NOW = new Date(PAYLOAD.nowMs), TODAY = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate());
var TODAY_ISO = toIso(TODAY), TMRW_ISO = toIso(addDays(TODAY, 1));
var DB = { weeksList:[], entries:[], entryBySlot:{}, teachers:{}, subjects:{}, groups:{}, exams:[], examFiles:[], replItems:[], consultations:[], consultationFiles:[], teacherFullNames:{}, alerts:[], slugByGroup:{} };
var MY = { group:"", campus:"uch1", replCount:0, activeSubj:{}, histSubj:{}, activeTeachers:{}, histTeachers:{} };

function findTeacherKey(raw){ var n = normTeacher(raw); if(!n) return ""; if(DB.teachers[n]) return n; var low = n.toLowerCase(), keys = Object.keys(DB.teachers); for(var i=0;i<keys.length;i++) if(keys[i].toLowerCase() === low) return keys[i]; var m = keys.filter(function(k){ return k.toLowerCase().indexOf(low + " ") === 0; }); return m.length === 1 ? m[0] : ""; }
function findGroupKey(raw, cid){ var s = String(raw||"").trim(); if(!s) return ""; if(DB.groups[s]) return s; var num = groupNum(s); if(!num) return ""; var cands = Object.keys(DB.groups).filter(function(k){ return groupNum(k) === num; }); if(cands.length === 1) return cands[0]; if(cid){ var bc = cands.filter(function(k){ return DB.groups[k].campus === cid; }); if(bc.length === 1) return bc[0]; } return ""; }
function findSubjKey(raw){ var k = normSubjKey(raw); return (k && DB.subjects[k]) ? k : ""; }
function isMyGroupMatch(raw){ if(!CFG.group) return false; var s = String(raw||"").trim().toUpperCase(); return !!s && (s === CFG.group.toUpperCase() || s === groupNum(CFG.group) || groupNum(s) === groupNum(CFG.group)); }
function examFileHasGroup(ef, gname){
  if(!gname) return false; var gUp = gname.toUpperCase(), gNum = groupNum(gname);
  var hints = ef.group_hints && ef.group_hints.length ? ef.group_hints : (ef.group_hint ? String(ef.group_hint).split(",") : []);
  for(var i=0;i<hints.length;i++){ var h = String(hints[i]||"").trim().toUpperCase(); if(h && (h === gUp || h === gNum || groupNum(h) === gNum)) return true; }
  return String(ef.title||"").toUpperCase().indexOf(gUp) !== -1;
}
function ensureTeacher(tn){ tn = normTeacher(tn); if(!tn) return null; if(!DB.teachers[tn]) DB.teachers[tn] = {name:tn, fullName:DB.teacherFullNames[tn] || "", entries:[], subjects:{}, histSubjects:{}, campuses:{}, rooms:{}, exams:[], consultations:[], isArchive:true}; return DB.teachers[tn]; }
function ensureSubject(sk, name){ if(!sk) return null; if(!DB.subjects[sk]) DB.subjects[sk] = {key:sk, name:name || sk, entries:[], teachers:{}, histTeachers:{}, histGroups:{}, campuses:{}, exams:[], isArchive:true}; return DB.subjects[sk]; }
function ensureGroup(gn, cid){ if(!gn) return null; if(!DB.groups[gn]) DB.groups[gn] = {name:gn, campus:cid || "uch1", entries:[], exams:[], examFiles:[], histMap:{}, isArchive:true}; return DB.groups[gn]; }

function buildIndex(){
  if(PAYLOAD.index && PAYLOAD.index.groups) PAYLOAD.index.groups.forEach(function(g){ DB.slugByGroup[g.name] = g.slug; });
  var all = PAYLOAD.all; if(!all) return;
  DB.alerts = all.alerts || []; DB.exams = all.exams || []; DB.examFiles = all.exam_files || [];
  DB.consultationFiles = all.consultation_files || []; DB.teacherFullNames = all.teacher_full_names || {};
  var replMap = {}; (all.replacements || []).forEach(function(r){ replMap[r.date + "|" + r.group + "|" + r.pair] = r; });
  var rcList = all.room_changes || [], weeksSet = {};

  (all.weeks || []).forEach(function(wk){
    weeksSet[wk.start] = true; var mon = parseIso(wk.start), cid = wk.campus || "uch1", gmap = wk.groups || {};
    Object.keys(gmap).forEach(function(gname){
      var gr = ensureGroup(gname, cid); gr.campus = cid; gr.isArchive = false; var gNum = groupNum(gname);
      (gmap[gname] || []).forEach(function(l){
        var pt = PAIR_TIMES[(l.p||1)-1]; if(!pt) return;
        var dayDate = addDays(mon, l.d), dIso = toIso(dayDate);
        var subj = l.s || "", teachers = (l.t || []).map(normTeacher).filter(Boolean), rooms = (l.r || []).slice();
        var changed = false, cancelled = false, was = "";
        var rep = replMap[dIso + "|" + gname + "|" + l.p];
        if(rep){ changed = true; if(rep.cancelled) cancelled = true; else { was = subj; if(rep.now) subj = rep.now; if(rep.now_teacher){ var nt = normTeacher(rep.now_teacher); teachers = nt ? [nt] : teachers; } if(rep.room) rooms = [rep.room]; } }
        for(var k=0;k<rcList.length;k++){ var rc = rcList[k]; if(rc.date === dIso && rc.pair === l.p && (rc.group_raw === gname || groupNum(rc.group_raw) === gNum)){ rooms = [rc.room]; changed = true; } }
        var rMeta = resolveRoomMeta(rooms, cid);
        var entry = {date:dIso, weekStart:wk.start, day:l.d, pair:l.p, startStr:pt[0], endStr:pt[1], startMs:atTime(dayDate, pt[0]).getTime(), endMs:atTime(dayDate, pt[1]).getTime(), campus:rMeta.mainCampus, realCampuses:rMeta.campuses, sourceCampus:cid, group:gname, subject:subj, subjKey:normSubjKey(subj), teachers:teachers, rooms:rooms, place:rMeta.place, changed:changed, cancelled:cancelled, was:was};
        DB.entries.push(entry); DB.entryBySlot[dIso + "|" + gname + "|" + l.p] = entry; gr.entries.push(entry);
        if(!cancelled && entry.subjKey){ var sb = ensureSubject(entry.subjKey, subj); sb.isArchive = false; sb.entries.push(entry); rMeta.campuses.forEach(function(c){ sb.campuses[c] = true; }); teachers.forEach(function(tn){ sb.teachers[tn] = (sb.teachers[tn]||0) + 1; }); }
        teachers.forEach(function(tn){ var tc = ensureTeacher(tn); tc.isArchive = false; tc.entries.push(entry); rMeta.campuses.forEach(function(c){ tc.campuses[c] = true; }); if(!cancelled){ if(entry.subjKey) tc.subjects[entry.subjKey] = subj; rooms.forEach(function(rm){ tc.rooms[rm] = (tc.rooms[rm]||0) + 1; }); } });
      });
    });
  });

  var hist = all.history || {};
  Object.keys(hist).forEach(function(gname){
    var smap = hist[gname] || {}, fk = Object.keys(smap)[0]; var gr = ensureGroup(gname, fk ? smap[fk].c : "uch1"); gr.histMap = smap;
    Object.keys(smap).forEach(function(sk){
      var item = smap[sk]; if(!item) return; var sb = ensureSubject(sk, item.n || sk);
      if(item.c) sb.campuses[item.c] = true; if(!sb.lastHistDate || (item.l||"") > sb.lastHistDate) sb.lastHistDate = item.l || ""; sb.histGroups[gname] = item.l || "";
      Object.keys(item.t || {}).forEach(function(tn){
        var nt = normTeacher(tn); if(!nt) return; var dt = item.t[tn] || item.l || "";
        if(!sb.histTeachers[nt] || dt > sb.histTeachers[nt]) sb.histTeachers[nt] = dt;
        var tc = ensureTeacher(nt); if(item.c) tc.campuses[item.c] = true;
        if(!tc.histSubjects[sk]) tc.histSubjects[sk] = {name:item.n || sk, lastDate:dt, groups:{}}; else if(dt > tc.histSubjects[sk].lastDate) tc.histSubjects[sk].lastDate = dt;
        tc.histSubjects[sk].groups[gname] = dt;
      });
    });
  });

  (all.replacements || []).forEach(function(r){ var cid = r.campus || "uch1", gRes = findGroupKey(r.group, cid) || r.group || "", rm = String(r.room||"").trim(), rMeta = resolveRoomMeta(rm ? [rm] : [], cid); DB.replItems.push({kind:"repl", date:r.date, campus:rMeta.mainCampus, realCampuses:rMeta.campuses, pair:r.pair||0, group:gRes, groupRaw:r.group||"", cancelled:!!r.cancelled, was:r.was||"", wasTeacher:normTeacher(r.was_teacher||""), now:r.now||"", nowTeacher:normTeacher(r.now_teacher||""), room:rm, place:rMeta.place}); });
  (all.room_changes || []).forEach(function(rc){ var cid = rc.campus || "uch1", gRes = findGroupKey(rc.group_raw, cid), gDisp = gRes || rc.group_raw || "", slot = gRes ? DB.entryBySlot[rc.date + "|" + gRes + "|" + rc.pair] : null, rm = String(rc.room||"").trim(), rMeta = resolveRoomMeta(rm ? [rm] : [], cid); DB.replItems.push({kind:"room", date:rc.date, campus:rMeta.mainCampus, realCampuses:rMeta.campuses, pair:rc.pair||0, group:gRes||"", groupRaw:gDisp, cancelled:false, was:"", wasTeacher:"", now:slot ? slot.subject : "", nowTeacher:normTeacher(rc.teacher||""), room:rm, place:rMeta.place}); });
  (all.consultations || []).forEach(function(c){
    var tKey = findTeacherKey(c.teacher) || normTeacher(c.teacher), cid = c.campus || "uch1", rm = String(c.room||"").trim();
    var rMeta = ((cid === "uch1" || cid === "uch3") && /^\\d+/.test(rm)) ? resolveRoomMeta([rm], cid) : {place:campusInfo(cid).short, campuses:[cid], mainCampus:cid};
    var obj = {date:c.date, time:c.time||"", teacher:tKey, teacherFull:c.teacher_full || DB.teacherFullNames[tKey] || "", campus:rMeta.mainCampus, realCampuses:rMeta.campuses, place:rMeta.place, placeRaw:c.place||"", groups:c.groups||"Все", groupNums:(c.group_nums||[]).map(function(x){ return String(x).toUpperCase(); }), forAll:!!c.for_all, room:rm};
    DB.consultations.push(obj);
    if(tKey){ var tc = ensureTeacher(tKey); if(obj.teacherFull && !tc.fullName) tc.fullName = obj.teacherFull; tc.consultations.push(obj); rMeta.campuses.forEach(function(x){ tc.campuses[x] = true; }); }
  });
  DB.exams.forEach(function(ex){
    var cid = ex.campus || "uch1";
    if((cid === "uch1" || cid === "uch3") && ex.rooms && /\\d/.test(ex.rooms)){ var em = resolveRoomMeta([ex.rooms], cid); ex._realPlace = em.place; ex._realCampuses = em.campuses; }
    else { ex._realPlace = ex.place || campusInfo(cid).short; ex._realCampuses = [cid]; }
    var g = ex.group || "";
    if(g && DB.groups[g]) DB.groups[g].exams.push(ex); else if(g){ var gu = groupNum(g); Object.keys(DB.groups).forEach(function(gn){ if(groupNum(gn) === gu) DB.groups[gn].exams.push(ex); }); }
    (ex.teachers || []).forEach(function(tn){ var tc = ensureTeacher(tn); if(tc){ tc.exams.push(ex); ex._realCampuses.forEach(function(x){ tc.campuses[x] = true; }); } });
    var exLow = normSubjKey(ex.title || ""); Object.keys(DB.subjects).forEach(function(sk){ if(exLow && (exLow.indexOf(sk) !== -1 || sk.indexOf(exLow) !== -1)) DB.subjects[sk].exams.push(ex); });
  });
  DB.examFiles.forEach(function(ef){ Object.keys(DB.groups).forEach(function(gn){ if(examFileHasGroup(ef, gn)) DB.groups[gn].examFiles.push(ef); }); });

  DB.weeksList = Object.keys(weeksSet).sort();
  Object.keys(DB.teachers).forEach(function(k){ DB.teachers[k].entries.sort(function(a,b){ return a.startMs - b.startMs; }); });
  Object.keys(DB.groups).forEach(function(k){ DB.groups[k].entries.sort(function(a,b){ return a.startMs - b.startMs; }); });
}

function computeMyHighlights(){
  MY = { group:CFG.group, campus:CFG.campus || "uch1", replCount:0, activeSubj:{}, histSubj:{}, activeTeachers:{}, histTeachers:{} };
  if(!CFG.group) return;
  var gr = DB.groups[CFG.group];
  if(gr){
    MY.campus = gr.campus || MY.campus; CFG.campus = MY.campus; if(DB.slugByGroup[CFG.group]) CFG.slug = DB.slugByGroup[CFG.group];
    gr.entries.forEach(function(e){
      if(e.cancelled) return;
      if(e.subjKey){ if(!MY.activeSubj[e.subjKey]) MY.activeSubj[e.subjKey] = {name:e.subject, teachers:{}}; e.teachers.forEach(function(tn){ MY.activeSubj[e.subjKey].teachers[tn] = true; }); }
      e.teachers.forEach(function(tn){ if(!MY.activeTeachers[tn]) MY.activeTeachers[tn] = {subjects:{}}; if(e.subjKey) MY.activeTeachers[tn].subjects[e.subjKey] = e.subject; });
    });
    Object.keys(gr.histMap || {}).forEach(function(sk){
      var item = gr.histMap[sk]; if(!item) return; MY.histSubj[sk] = item;
      Object.keys(item.t || {}).forEach(function(tn){
        var nt = normTeacher(tn); if(!nt) return; var dt = item.t[tn] || item.l || "";
        if(!MY.histTeachers[nt]) MY.histTeachers[nt] = {lastDate:dt, subjects:{}};
        if(dt >= MY.histTeachers[nt].lastDate) MY.histTeachers[nt].lastDate = dt;
        MY.histTeachers[nt].subjects[sk] = {name:item.n || sk, lastDate:dt};
      });
    });
  }
  DB.replItems.forEach(function(it){ it.isMine = isMyGroupMatch(it.group) || isMyGroupMatch(it.groupRaw); });
  MY.replCount = DB.replItems.filter(function(x){ return x.date >= TODAY_ISO && x.isMine; }).length;
}

function isCurator(tn){ return !!(CFG.curator && normTeacher(tn) === CFG.curator); }
function subjRelation(sk){ return MY.activeSubj[sk] ? "active" : (MY.histSubj[sk] ? "archive" : ""); }
function teacherRelation(tn){ return MY.activeTeachers[tn] ? "active" : (MY.histTeachers[tn] ? "archive" : ""); }
function teacherPriority(tn){ return isCurator(tn) ? 3 : (teacherRelation(tn) === "active" ? 2 : (teacherRelation(tn) === "archive" ? 1 : 0)); }
function consultForMyGroup(c){ return !!(CFG.group && c.groupNums.indexOf(groupNum(CFG.group)) !== -1); }
function consultRelation(c){ if(isCurator(c.teacher)) return "curator"; if(consultForMyGroup(c)) return "active"; return teacherRelation(c.teacher) || ""; }
function teacherTagClass(tn){ return isCurator(tn) ? " cur" : (teacherRelation(tn) === "active" ? " mint" : (teacherRelation(tn) === "archive" ? " arch" : "")); }

function teacherLiveInfo(tc){
  var active = (tc.entries || []).filter(function(e){ return !e.cancelled; }), bySlot = [], seen = {};
  active.forEach(function(e){ var sk = e.date + "|" + e.pair; if(seen[sk]){ if(seen[sk].groups.indexOf(e.group) === -1) seen[sk].groups.push(e.group); } else { seen[sk] = {date:e.date, pair:e.pair, startStr:e.startStr, endStr:e.endStr, startMs:e.startMs, endMs:e.endMs, subject:e.subject, rooms:e.rooms, place:e.place, campus:e.campus, groups:[e.group]}; bySlot.push(seen[sk]); } });
  var nowMs = NOW.getTime(), cur = null, nxt = null;
  for(var i=0;i<bySlot.length;i++) if(bySlot[i].startMs <= nowMs && nowMs < bySlot[i].endMs){ cur = bySlot[i]; break; }
  for(var j=0;j<bySlot.length;j++) if(bySlot[j].startMs > nowMs){ nxt = bySlot[j]; break; }
  function winFor(dIso){
    var ds = bySlot.filter(function(x){ return x.date === dIso; }).sort(function(a,b){ return a.pair - b.pair; });
    if(ds.length < 2) return {count:ds.length, wins:[], span:ds.length ? (ds[0].startStr + "–" + ds[ds.length-1].endStr) : ""};
    var wins = [];
    for(var k=0;k<ds.length-1;k++){ var a = ds[k], b = ds[k+1]; if(b.pair - a.pair > 1){ var ms = []; for(var p=a.pair+1;p<b.pair;p++) ms.push(p); wins.push({pairs:ms.join(", ") + " пара", time:a.endStr + "–" + b.startStr, before:(a.rooms.length ? "каб. " + a.rooms.join("/") + " " : "") + "(" + a.place + ")", after:(b.rooms.length ? "каб. " + b.rooms.join("/") + " " : "") + "(" + b.place + ")"}); } }
    return {count:ds.length, wins:wins, span:ds[0].startStr + "–" + ds[ds.length-1].endStr};
  }
  return {current:cur, next:nxt, todayWin:winFor(TODAY_ISO), tmrwWin:winFor(TMRW_ISO)};
}
function getCommuteMins(e){ if(e && e.campus === "uch3") return +CFG.travelUch3 || 15; if(e && e.campus === "uch1") return +CFG.travelUch1 || 20; if(e && e.campus === "kamen") return +CFG.travelKamen || 45; if(e && e.campus === "baskov") return +CFG.travelBaskov || 45; return +CFG.travelUch1 || 20; }

function renderMyHero(){
  var gr = DB.groups[CFG.group]; if(!gr) return "";
  var nowMs = NOW.getTime(), active = gr.entries.filter(function(e){ return !e.cancelled; }), cur = null, nxt = null;
  for(var i=0;i<active.length;i++) if(active[i].startMs <= nowMs && nowMs < active[i].endMs){ cur = active[i]; break; }
  for(var j=0;j<active.length;j++) if(active[j].startMs > nowMs){ nxt = active[j]; break; }
  var wNow = PAYLOAD.weatherNow || "", wTmrw = PAYLOAD.weatherTmrw || "", h = "";
  if(cur){
    var p = pickRooms(cur.rooms, true), rm = p.rooms.length ? ("каб. " + p.rooms.join("/")) : "";
    h = '<div class="hero"><div class="row"><span class="hero-label">● Сейчас · ' + cur.pair + ' пара · ост. ' + humanMins(cur.endMs - nowMs) + '</span>' + (wNow ? '<span class="pill">' + esc(wNow) + '</span>' : '') + '</div><div class="hero-main">' + esc(cur.subject) + '</div><div class="hero-sub">' + cur.startStr + '–' + cur.endStr + (rm ? ' · ' + esc(rm) : '') + (cur.place ? ' · ' + esc(cur.place) : '') + (nxt && nxt.date === cur.date ? ('<br>Дальше: ' + nxt.pair + ' п. ' + esc(nxt.subject) + ' (' + nxt.startStr + ')') : '') + '</div></div>';
  } else if(nxt){
    var dl = active.filter(function(x){ return x.date === nxt.date; }), isF = dl.length && dl[0].startMs === nxt.startMs, pN = pickRooms(nxt.rooms, true), rmN = pN.rooms.length ? ("каб. " + pN.rooms.join("/")) : "";
    var leaveLine = "", wStr = nxt.date === TODAY_ISO ? wNow : (nxt.date === TMRW_ISO ? wTmrw : wNow);
    if(isF && (nxt.date === TODAY_ISO || nxt.date === TMRW_ISO)){ var lvAt = new Date(nxt.startMs - getCommuteMins(nxt) * 60000); leaveLine = nxt.date === TODAY_ISO ? (NOW >= lvAt ? "🏃 Пора выходить! (в " + fmtHM(lvAt) + ")" : "🚶 Выходи в " + fmtHM(lvAt)) : ("🚶 Завтра выход в " + fmtHM(lvAt)); }
    var dLbl = nxt.date === TODAY_ISO ? "Сегодня" : (nxt.date === TMRW_ISO ? "Завтра" : fmtDM(parseIso(nxt.date)));
    h = '<div class="hero"><div class="row"><span class="hero-label">' + (leaveLine ? esc(leaveLine) : ('Ближайшая · ' + dLbl)) + '</span>' + (wStr ? '<span class="pill">' + esc(wStr) + '</span>' : '') + '</div><div class="hero-main">' + nxt.pair + ' п. · ' + esc(nxt.subject) + '</div><div class="hero-sub">' + dLbl + ', ' + nxt.startStr + '–' + nxt.endStr + (rmN ? ' · ' + esc(rmN) : '') + (nxt.place ? ' · ' + esc(nxt.place) : '') + '</div></div>';
  } else if(wNow) h = '<div class="hero"><div class="row"><span class="hero-label">Ближайших пар нет 🎉</span><span class="pill">' + esc(wNow) + '</span></div></div>';
  if(CFG.curator && DB.teachers[CFG.curator]){
    var ctc = DB.teachers[CFG.curator], ci = teacherLiveInfo(ctc), sb = '<span class="pill">расписание ↗</span>';
    if(ci.current) sb = '<span class="pill mint"><span class="dot-live"></span>каб. ' + esc(ci.current.rooms.join("/") || "?") + ' · ' + esc(ci.current.place) + '</span>';
    else if(ci.next && ci.next.date === TODAY_ISO) sb = '<span class="pill gold"><span class="dot-soon"></span>в ' + ci.next.startStr + ' · каб. ' + esc(ci.next.rooms.join("/") || "?") + '</span>';
    else if(ci.next) sb = '<span class="pill">след. ' + (ci.next.date === TMRW_ISO ? "завтра" : fmtDM(parseIso(ci.next.date))) + ' ' + ci.next.startStr + '</span>';
    h += '<div class="curator-strip" data-open-teacher="' + esc(ctc.name) + '"><div style="font-size:13px;font-weight:700;color:var(--cur);">⭐ Куратор · ' + esc(ctc.name) + '</div>' + sb + '</div>';
  }
  return h;
}

var STATE = { tab:"my", query:"", campus:"all", weekIdx:0, detail:null, history:[], onlyMyRepl:false, onlyMyExams:false, onlyMyConsult:false, onlyMyTeachers:false, onlyMySubjects:false, dismissedAlerts:{}, modalCampus:"all", modalGroupQuery:"", modalCurQuery:"", modalDraft:null };
function openDetail(type, id){ if(STATE.detail) STATE.history.push(STATE.detail); STATE.detail = {type:type, id:id}; window.scrollTo(0, 0); render(); }
function goBack(){ STATE.detail = STATE.history.length ? STATE.history.pop() : null; window.scrollTo(0, 0); render(); }

function renderTabs(){
  var list = [["my","Моё"],["repl","Замены"],["consult","Консультации"],["teachers","Преподы"],["subjects","Предметы"],["groups","Группы"],["exams","Экзамены"]];
  document.getElementById("tabsBar").innerHTML = list.map(function(it){ var b = (it[0] === "repl" && MY.replCount > 0) ? '<span class="tab-badge">' + MY.replCount + '</span>' : ''; return '<button class="tab' + (STATE.tab === it[0] && !STATE.detail ? ' active' : '') + '" data-tab="' + it[0] + '">' + it[1] + b + '</button>'; }).join("");
  document.querySelectorAll("#tabsBar .tab").forEach(function(btn){ btn.onclick = function(){ STATE.tab = this.getAttribute("data-tab"); STATE.detail = null; STATE.history = []; render(); }; });
}
function renderCampusChips(){ return '<div class="chips">' + [["all","Все"],["uch1","Уч. 1/5"],["uch3","Уч. 3"],["kamen","Камень"],["baskov","Басков"]].map(function(it){ return '<button class="chip' + (STATE.campus === it[0] ? ' active' : '') + '" data-campus="' + it[0] + '">' + it[1] + '</button>'; }).join("") + '</div>'; }
function renderWeekChips(){ if(DB.weeksList.length <= 1) return ""; return '<div class="chips">' + DB.weeksList.map(function(ws, i){ var mon = parseIso(ws), sat = addDays(mon, 5); return '<button class="chip' + (STATE.weekIdx === i ? ' active' : '') + '" data-wk="' + i + '">' + (i === 0 ? "Текущая" : "След.") + " · " + fmtDM(mon) + "–" + fmtDM(sat) + '</button>'; }).join("") + '</div>'; }
function renderLegend(){ if(!CFG.group && !CFG.curator) return ""; return '<div class="legend">' + (CFG.curator ? '<span><span class="lg-dot" style="background:var(--cur);"></span>куратор</span>' : '') + (CFG.group ? '<span><span class="lg-dot" style="background:var(--mint);"></span>у ' + esc(CFG.group) + ' сейчас</span><span><span class="lg-dot" style="background:var(--arch);"></span>было (архив)</span>' : '') + '</div>'; }

function renderLessonCard(e, opts){
  opts = opts || {}; var nowMs = NOW.getTime(), isCur = !e.cancelled && e.startMs <= nowMs && nowMs < e.endMs, isMine = CFG.group && e.group === CFG.group;
  var p = pickRooms(e.rooms, isMine && !opts.showGroup), rMeta = p.picked ? resolveRoomMeta(p.rooms, e.sourceCampus) : {place:e.place};
  var cls = "lesson" + (isCur ? " cur" : "") + (opts.showGroup && isMine ? " mine-active" : "") + (e.cancelled ? " cancelled" : "");
  var h = '<div class="' + cls + '"><div class="lesson-top"><div><span class="l-num">' + e.pair + '</span>' + (e.changed ? '⚠️ ' : '') + '<span class="link-subj" data-subj="' + esc(e.subjKey) + '" style="font-weight:700;cursor:pointer;">' + esc(e.subject) + '</span>' + (e.cancelled ? ' <span class="pill coral">ОТМЕНА</span>' : '') + '</div><div class="l-time">' + e.startStr + '–' + e.endStr + '</div></div><div class="l-meta">';
  if(p.rooms.length) h += '<span class="pill gold">каб. ' + esc(p.rooms.join("/")) + '</span>';
  if(p.picked) h += '<span class="pill blue">' + p.picked + ' подгр.</span>';
  if(rMeta.place) h += '<span class="pill">' + esc(rMeta.place) + '</span>';
  if(opts.showGroup) h += '<span class="link-tag' + (isMine ? ' mint' : '') + '" data-group="' + esc(e.group) + '">👥 ' + esc(e.group) + (isMine ? ' ★' : '') + '</span>';
  if(opts.showTeachers && e.teachers) e.teachers.forEach(function(tn){ h += '<span class="link-tag' + teacherTagClass(tn) + '" data-teacher="' + esc(tn) + '">' + (isCurator(tn) ? '⭐ ' : '👤 ') + esc(tn) + '</span>'; });
  if(e.was) h += '<span class="muted">было: ' + esc(e.was) + '</span>';
  return h + '</div></div>';
}
function renderScheduleByDays(entries, opts){
  var wkStart = DB.weeksList[STATE.weekIdx] || DB.weeksList[0]; if(!wkStart) return '<div class="empty">Нет расписания</div>';
  var mon = parseIso(wkStart), wkE = entries.filter(function(e){ return e.weekStart === wkStart; }); if(!wkE.length) return '<div class="empty">На неделе с ' + fmtDM(mon) + ' пар нет</div>';
  var h = "";
  for(var d=0;d<6;d++){
    var dDate = addDays(mon, d), dIso = toIso(dDate), list = wkE.filter(function(e){ return e.date === dIso; }).sort(function(a,b){ return a.pair - b.pair; });
    if(!list.length && opts && opts.hideEmptyDays) continue;
    h += '<div class="day-head' + (dIso === TODAY_ISO ? ' today' : '') + '"><span>' + DAY_FULL[d] + ' · ' + fmtDM(dDate) + (dIso === TODAY_ISO ? ' (сегодня)' : '') + '</span><span>' + (list.length ? list.length + ' п.' : 'выходной') + '</span></div>';
    if(!list.length) h += '<div class="muted" style="padding:2px 4px 6px;">Пар нет</div>'; else list.forEach(function(e){ h += renderLessonCard(e, opts); });
  }
  return h;
}
function renderAlerts(){ if(!DB.alerts || !DB.alerts.length) return ""; return DB.alerts.filter(function(a){ return !STATE.dismissedAlerts[a.id]; }).map(function(a){ return '<div class="alert-box"><div style="flex:1;"><div style="font-weight:700;color:var(--gold);">🆕 Новый раздел на сайте</div><div style="font-size:12.5px;margin-top:2px;">' + esc(a.text) + '</div></div><button class="btn" data-dismiss="' + esc(a.id) + '" style="padding:4px 8px;">✕</button></div>'; }).join(""); }

function renderTeacherRow(tc){
  var curFlag = isCurator(tc.name), rel = teacherRelation(tc.name), info = teacherLiveInfo(tc);
  var cls = "card clickable" + (curFlag ? " is-curator" : (rel === "active" ? " mine-active" : (rel === "archive" ? " mine-arch" : "")));
  var cNames = Object.keys(tc.campuses).map(function(c){ return campusInfo(c).short; }).join(" · "), ourNote = "";
  if(rel === "active") ourNote = '<div style="margin-top:4px;font-size:12px;color:var(--mint);font-weight:600;">★ У нас ведёт: ' + esc(Object.keys(MY.activeTeachers[tc.name].subjects).map(function(k){ return MY.activeTeachers[tc.name].subjects[k]; }).join(", ") || "—") + '</div>';
  else if(rel === "archive"){ var hi = MY.histTeachers[tc.name]; ourNote = '<div style="margin-top:4px;font-size:12px;color:var(--arch);font-weight:600;">🕓 Вёл у нас: ' + esc(Object.keys(hi.subjects).map(function(k){ return hi.subjects[k].name; }).join(", ")) + (hi.lastDate ? (' (до ' + fmtDMY(hi.lastDate) + ')') : '') + '</div>'; }
  var sNames = Object.keys(tc.subjects).map(function(k){ return tc.subjects[k]; }); if(!sNames.length) sNames = Object.keys(tc.histSubjects).map(function(k){ return tc.histSubjects[k].name; });
  var badges = []; if(curFlag) badges.push('<span class="pill cur">⭐ КУРАТОР</span>');
  if(info.current) badges.push('<span class="pill mint"><span class="dot-live"></span>каб. ' + esc(info.current.rooms.join("/") || "?") + ' · ' + esc(info.current.place) + '</span>');
  else if(info.next && info.next.date === TODAY_ISO) badges.push('<span class="pill gold"><span class="dot-soon"></span>в ' + info.next.startStr + ' · каб. ' + esc(info.next.rooms.join("/") || "?") + '</span>');
  else if(tc.isArchive) badges.push('<span class="pill arch">АРХИВ</span>');
  else if(!curFlag && rel === "active") badges.push('<span class="pill mint">НАШ</span>');
  else if(!curFlag && rel === "archive") badges.push('<span class="pill arch">БЫЛ У НАС</span>');
  return '<div class="' + cls + '" data-open-teacher="' + esc(tc.name) + '"><div class="row"><div class="title">' + (curFlag ? '⭐ ' : '👤 ') + esc(tc.name) + '</div><div style="display:flex;gap:4px;flex-wrap:wrap;">' + badges.join("") + '</div></div>'
    + (tc.fullName && tc.fullName !== tc.name ? '<div class="muted" style="font-size:11.5px;margin-top:1px;">' + esc(tc.fullName) + '</div>' : '') + ourNote + '<div class="muted" style="margin-top:4px;">' + esc(cNames) + (sNames.length ? ' · ' + esc(sNames.slice(0,3).join(", ")) : '') + (tc.consultations.length ? (' · конс.: ' + tc.consultations.length) : '') + '</div></div>';
}
function renderSubjectRow(sb){
  var rel = subjRelation(sb.key), cls = "card clickable" + (rel === "active" ? " mine-active" : (rel === "archive" ? " mine-arch" : ""));
  var cNames = Object.keys(sb.campuses).map(function(c){ return campusInfo(c).short; }).join(" · "), totalT = Object.keys(Object.assign({}, sb.teachers, sb.histTeachers)).length, ourNote = "";
  if(rel === "active") ourNote = '<div style="margin-top:4px;font-size:12px;color:var(--mint);font-weight:600;">★ У нас: ' + esc(Object.keys(MY.activeSubj[sb.key].teachers).join(", ") || "—") + '</div>';
  else if(rel === "archive"){ var hi = MY.histSubj[sb.key]; ourNote = '<div style="margin-top:4px;font-size:12px;color:var(--arch);font-weight:600;">🕓 Было у нас: ' + esc(Object.keys(hi.t||{}).join(", ") || "—") + (hi.l ? (' · до ' + fmtDMY(hi.l)) : '') + '</div>'; }
  var badge = rel === "active" ? '<span class="pill mint">МОЙ</span>' : (rel === "archive" ? '<span class="pill arch">БЫЛ У НАС</span>' : (sb.isArchive ? '<span class="pill arch">АРХИВ</span>' : '<span class="pill blue">' + Object.keys(sb.teachers).length + ' преп.</span>'));
  return '<div class="' + cls + '" data-open-subj="' + esc(sb.key) + '"><div class="row"><div class="title">📚 ' + esc(sb.name) + '</div>' + badge + '</div>' + ourNote + '<div class="muted" style="margin-top:4px;">' + esc(cNames) + (sb.entries.length ? (' · пар: ' + sb.entries.length) : (' · архив')) + (totalT ? (' · преп.: ' + totalT) : '') + '</div></div>';
}
function renderGroupRow(gr){ var isMine = CFG.group && gr.name === CFG.group; return '<div class="card clickable' + (isMine ? ' mine' : '') + '" data-open-group="' + esc(gr.name) + '"><div class="row"><div class="title">👥 ' + esc(gr.name) + (isMine ? ' <span class="pill gold">МОЯ</span>' : '') + '</div><span class="pill">' + esc(campusInfo(gr.campus).short) + '</span></div><div class="muted" style="margin-top:4px;">' + (gr.entries.length ? ('Пар: ' + gr.entries.length) : 'Только архив') + (gr.exams.length ? (' · экз.: ' + gr.exams.length) : '') + '</div></div>'; }

function renderConsultCard(c, opts){
  opts = opts || {}; var rel = consultRelation(c), direct = consultForMyGroup(c);
  var cls = "card" + (rel === "curator" ? " is-curator" : (rel === "active" ? " mine-active" : (rel === "archive" ? " mine-arch" : ""))) + (opts.isPast ? " past-item" : "");
  var d = parseIso(c.date), headLeft = opts.showDate ? (fmtDM(d) + (c.time ? (' · ' + esc(c.time)) : '')) : (esc(c.time || "По расписанию"));
  var badge = rel === "curator" ? '<span class="pill cur">⭐ КУРАТОР</span>' : (direct ? '<span class="pill mint">ДЛЯ ' + esc(CFG.group) + '</span>' : (rel === "active" ? '<span class="pill mint">НАШ ПРЕПОД</span>' : (rel === "archive" ? '<span class="pill arch">БЫЛ У НАС</span>' : '<span class="pill blue">КОНСУЛЬТАЦИЯ</span>')));
  var h = '<div class="' + cls + '"><div class="row"><div class="title">' + headLeft + '</div>' + badge + '</div>';
  if(!opts.hideTeacher) h += '<div style="margin-top:5px;"><span class="link-tag' + teacherTagClass(c.teacher) + '" data-teacher="' + esc(c.teacher) + '">' + (isCurator(c.teacher) ? '⭐ ' : '👤 ') + esc(c.teacherFull || c.teacher) + '</span></div>';
  h += '<div class="l-meta">'; if(c.room) h += '<span class="pill gold">' + (/^\\d/.test(c.room) ? ('каб. ' + esc(c.room)) : esc(c.room)) + '</span>'; if(c.place) h += '<span class="pill">' + esc(c.place) + '</span>';
  return h + '<span class="pill">👥 ' + esc(c.forAll ? "Все группы" : c.groups) + '</span></div></div>';
}
function renderConsultationsTab(ql){
  var h = renderCampusChips(); if(CFG.group || CFG.curator) h += '<div class="chips"><button class="chip mint' + (STATE.onlyMyConsult ? ' active' : '') + '" id="myConsBtn">★ Наши преподы и ' + esc(CFG.group || "куратор") + '</button></div>'; h += renderLegend();
  var flt = DB.consultations.filter(function(c){ return (STATE.campus === "all" || c.realCampuses.indexOf(STATE.campus) !== -1) && (!STATE.onlyMyConsult || consultRelation(c)) && (!ql || [c.teacher, c.teacherFull, c.groups, c.room, c.place, c.time].join(" ").toLowerCase().indexOf(ql) !== -1); });
  if(flt.length){
    var byD = {}; flt.forEach(function(c){ (byD[c.date] = byD[c.date] || []).push(c); });
    var up = Object.keys(byD).filter(function(d){ return d >= TODAY_ISO; }).sort(), past = Object.keys(byD).filter(function(d){ return d < TODAY_ISO; }).sort().reverse();
    var rDay = function(dIso, isPast){ var dO = parseIso(dIso), wd = DAY_FULL_BY_JS[dO.getDay()] || "", tag = dIso === TODAY_ISO ? " (сегодня)" : (dIso === TMRW_ISO ? " (завтра)" : ""); var lst = byD[dIso].slice().sort(function(a,b){ var pa = consultForMyGroup(a) ? 4 : teacherPriority(a.teacher), pb = consultForMyGroup(b) ? 4 : teacherPriority(b.teacher); return pa !== pb ? (pb - pa) : (a.time||"").localeCompare(b.time||"") || a.teacher.localeCompare(b.teacher,"ru"); }); return '<div class="day-head' + (dIso === TODAY_ISO ? ' today' : '') + '"><span>' + wd + ' · ' + fmtDM(dO) + tag + '</span><span>' + lst.length + '</span></div>' + lst.map(function(c){ return renderConsultCard(c, {isPast:isPast}); }).join(""); };
    up.forEach(function(d){ h += rDay(d, false); });
    if(past.length){ h += up.length ? '<div class="past-divider">Прошедшие консультации</div>' : '<div class="muted" style="margin:2px 2px 6px;">Актуальных нет — ниже прошедшие</div>'; past.forEach(function(d){ h += rDay(d, true); }); }
  } else h += '<div class="empty">Консультаций не найдено</div>';
  if(DB.consultationFiles.length) h += '<div class="sec-title">PDF графика консультаций</div>' + DB.consultationFiles.map(function(cf){ return '<div class="card"><div class="row"><div class="title">📄 ' + esc(cf.title) + '</div><a class="btn" href="' + esc(cf.url) + '">PDF ↗</a></div></div>'; }).join("");
  return h;
}
function renderReplCard(it, isPast){
  var pt = PAIR_TIMES[(it.pair||1)-1], tm = pt ? (pt[0] + "–" + pt[1]) : "";
  var h = '<div class="card' + (it.isMine ? ' mine' : '') + (isPast ? ' past-item' : '') + '"><div class="row"><div><span class="l-num">' + it.pair + ' пара</span>' + (tm ? '<span class="l-time">' + tm + '</span>' : '') + '</div>' + (it.kind === "room" ? '<span class="pill blue">🚪 КАБИНЕТ</span>' : (it.cancelled ? '<span class="pill coral">❌ ОТМЕНА</span>' : '<span class="pill gold">⚠️ ЗАМЕНА</span>')) + '</div>';
  if(it.kind === "room"){ var sk = findSubjKey(it.now); h += '<div style="margin-top:6px;font-weight:700;font-size:14.5px;">→ каб. ' + esc(it.room||"—") + (it.now ? (' · ' + (sk ? '<span class="link-subj" data-subj="' + esc(sk) + '" style="cursor:pointer;color:var(--blue);">' + esc(it.now) + '</span>' : esc(it.now))) : '') + '</div>'; }
  else if(it.cancelled){ h += '<div style="margin-top:6px;font-weight:700;font-size:14px;color:var(--coral);">Пара отменена</div>'; if(it.was || it.wasTeacher) h += '<div class="was-line">было: <s>' + esc(it.was||"—") + '</s>' + (it.wasTeacher ? (' · ' + esc(it.wasTeacher)) : '') + '</div>'; }
  else { var nk = findSubjKey(it.now); h += '<div style="margin-top:6px;font-weight:700;font-size:14.5px;">' + (nk ? '<span class="link-subj" data-subj="' + esc(nk) + '" style="cursor:pointer;">' + esc(it.now) + '</span>' : esc(it.now||"—")) + '</div>'; if(it.was || it.wasTeacher) h += '<div class="was-line">было: <s>' + esc(it.was||"—") + '</s>' + (it.wasTeacher ? (' · ' + esc(it.wasTeacher)) : '') + '</div>'; }
  h += '<div class="l-meta">'; if(it.isMine) h += '<span class="pill gold">МОЯ</span>';
  var gKey = it.group && DB.groups[it.group] ? it.group : findGroupKey(it.groupRaw, it.campus), gLbl = gKey || it.groupRaw || "";
  if(gLbl) h += gKey ? '<span class="link-tag" data-group="' + esc(gKey) + '">👥 ' + esc(gLbl) + '</span>' : '<span class="pill">👥 ' + esc(gLbl) + '</span>';
  if(it.room && it.kind !== "room") h += '<span class="pill gold">каб. ' + esc(it.room) + '</span>'; if(it.place) h += '<span class="pill">' + esc(it.place) + '</span>';
  var tRaw = it.nowTeacher || (it.cancelled ? it.wasTeacher : ""); if(tRaw){ var tk = findTeacherKey(tRaw); h += tk ? '<span class="link-tag' + teacherTagClass(tk) + '" data-teacher="' + esc(tk) + '">' + (isCurator(tk) ? '⭐ ' : '👤 ') + esc(tk) + '</span>' : '<span class="pill">👤 ' + esc(tRaw) + '</span>'; }
  return h + '</div></div>';
}
function renderReplacementsTab(ql){
  var h = renderCampusChips(); if(CFG.group) h += '<div class="chips"><button class="chip' + (STATE.onlyMyRepl ? ' active' : '') + '" id="myReplBtn">Только ' + esc(CFG.group) + '</button></div>';
  var flt = DB.replItems.filter(function(it){ return (STATE.campus === "all" || it.realCampuses.indexOf(STATE.campus) !== -1) && (!STATE.onlyMyRepl || it.isMine) && (!ql || [it.group, it.groupRaw, it.was, it.now, it.nowTeacher, it.room, it.place].join(" ").toLowerCase().indexOf(ql) !== -1); });
  if(!flt.length) return h + '<div class="empty">' + (DB.replItems.length ? "По фильтру не найдено" : "Замен пока нет 🎉") + '</div>';
  var byD = {}; flt.forEach(function(it){ (byD[it.date] = byD[it.date] || []).push(it); });
  var up = Object.keys(byD).filter(function(d){ return d >= TODAY_ISO; }).sort(), past = Object.keys(byD).filter(function(d){ return d < TODAY_ISO; }).sort().reverse();
  var rDay = function(dIso, isPast){ var dO = parseIso(dIso), wd = DAY_FULL_BY_JS[dO.getDay()] || "", tag = dIso === TODAY_ISO ? " (сегодня)" : (dIso === TMRW_ISO ? " (завтра)" : ""); var lst = byD[dIso].slice().sort(function(a,b){ return (a.isMine !== b.isMine ? (a.isMine ? -1 : 1) : (a.pair - b.pair || (a.group||a.groupRaw).localeCompare(b.group||b.groupRaw,"ru"))); }); return '<div class="day-head' + (dIso === TODAY_ISO ? ' today' : '') + '"><span>' + wd + ' · ' + fmtDM(dO) + tag + '</span><span>' + lst.length + '</span></div>' + lst.map(function(it){ return renderReplCard(it, isPast); }).join(""); };
  up.forEach(function(d){ h += rDay(d, false); });
  if(past.length){ h += up.length ? '<div class="past-divider">Прошедшие на этой неделе</div>' : '<div class="muted" style="margin:2px 2px 6px;">Актуальных нет — ниже прошедшие</div>'; past.forEach(function(d){ h += rDay(d, true); }); }
  return h;
}
function renderExamCard(ex){
  var d = parseIso(ex.date), isMine = isMyGroupMatch(ex.group), badge = ex.kind === "consult" ? '<span class="pill blue">КОНСУЛЬТАЦИЯ</span>' : (ex.kind === "pm" ? '<span class="pill coral">ЭКЗАМЕН ПМ</span>' : '<span class="pill gold">ЭКЗАМЕН</span>');
  return '<div class="card' + (isMine ? ' mine' : '') + '"><div class="row"><div class="title">' + fmtDM(d) + (ex.time ? ' · ' + esc(ex.time) : '') + '</div>' + badge + '</div><div style="margin-top:4px;font-weight:600;">' + esc(ex.title) + '</div><div class="l-meta">' + (isMine ? '<span class="pill gold">МОЯ</span>' : '') + (ex.group ? '<span class="link-tag" data-group="' + esc(ex.group) + '">👥 ' + esc(ex.group) + '</span>' : '') + (ex.rooms ? '<span class="pill gold">каб. ' + esc(ex.rooms) + '</span>' : '') + ((ex._realPlace || ex.place) ? '<span class="pill">' + esc(ex._realPlace || ex.place) + '</span>' : '') + (ex.teachers || []).map(function(tn){ return '<span class="link-tag' + teacherTagClass(tn) + '" data-teacher="' + esc(tn) + '">' + (isCurator(tn) ? '⭐ ' : '👤 ') + esc(tn) + '</span>'; }).join("") + '</div></div>';
}
function renderExamFileCard(ef){ return '<div class="card"><div class="row"><div><div class="title">📄 ' + esc(ef.title) + '</div><div class="muted">' + esc(campusInfo(ef.campus).short) + (ef.group_hint ? ' · гр. ' + esc(ef.group_hint) : '') + '</div></div><a class="btn" href="' + esc(ef.url) + '">PDF ↗</a></div></div>'; }

function renderTeacherDetail(name){
  var tc = DB.teachers[name]; if(!tc) return '<div class="empty">Преподаватель не найден</div>';
  var curFlag = isCurator(tc.name), rel = teacherRelation(tc.name), info = teacherLiveInfo(tc);
  var h = '<div class="back-bar"><button class="btn" id="backBtn">← Назад</button><div class="title">' + (curFlag ? '⭐ ' : '👤 ') + esc(tc.name) + '</div>' + (curFlag ? '<span class="pill cur">КУРАТОР</span>' : '') + (rel === "active" ? '<span class="pill mint">НАШ</span>' : (rel === "archive" ? '<span class="pill arch">ВЁЛ У НАС</span>' : '')) + '</div>';
  if(tc.fullName && tc.fullName !== tc.name) h += '<div class="muted" style="margin:-4px 2px 10px;">' + esc(tc.fullName) + '</div>';
  if(curFlag || rel){
    h += '<div class="' + (curFlag ? "our-box cur-box" : (rel === "active" ? "our-box" : "our-box arch-only")) + '"><div class="our-title">' + (curFlag ? '⭐ Куратор группы ' : (rel === "active" ? '★ У вашей группы ' : '🕓 Вёл у вашей группы ')) + esc(CFG.group) + '</div>';
    if(MY.activeTeachers[tc.name]) h += '<div class="status-line">Сейчас: ' + Object.keys(MY.activeTeachers[tc.name].subjects).map(function(sk){ return '<span class="link-tag mint" data-subj="' + esc(sk) + '">📚 ' + esc(MY.activeTeachers[tc.name].subjects[sk]) + '</span>'; }).join(" ") + '</div>';
    if(MY.histTeachers[tc.name]){ var hs = MY.histTeachers[tc.name].subjects, hl = Object.keys(hs).filter(function(sk){ return !MY.activeTeachers[tc.name] || !MY.activeTeachers[tc.name].subjects[sk]; }).map(function(sk){ return '<span class="link-tag arch" data-subj="' + esc(sk) + '">📚 ' + esc(hs[sk].name) + (hs[sk].lastDate ? ' · до ' + fmtDMY(hs[sk].lastDate) : '') + '</span>'; }); if(hl.length) h += '<div class="status-line">В архиве: ' + hl.join(" ") + '</div>'; }
    h += '</div>';
  }
  if(tc.entries.length){
    h += '<div class="status-box">';
    if(info.current) h += '<div class="status-line"><span class="dot-live"></span><strong>Сейчас (' + info.current.pair + ' п., ост. ' + humanMins(info.current.endMs - NOW.getTime()) + '):</strong> ' + esc(info.current.subject) + ' · <strong>каб. ' + esc(info.current.rooms.join("/") || "—") + '</strong> (' + esc(info.current.place) + ') · гр. ' + esc(info.current.groups.join(", ")) + '</div>';
    else h += '<div class="status-line">⚪ <strong>Прямо сейчас пары нет</strong></div>';
    if(info.next) h += '<div class="status-line">⏭ <strong>Ближайшая:</strong> ' + (info.next.date === TODAY_ISO ? "Сегодня" : (info.next.date === TMRW_ISO ? "Завтра" : fmtDM(parseIso(info.next.date)))) + ', ' + info.next.pair + ' п. (' + info.next.startStr + '–' + info.next.endStr + ') · каб. ' + esc(info.next.rooms.join("/") || "—") + ' (' + esc(info.next.place) + ') · гр. ' + esc(info.next.groups.join(", ")) + '</div>';
    var wb = function(lbl, w){ if(!w.count) return '<div class="status-line muted">🪟 <strong>' + lbl + ':</strong> пар нет</div>'; if(!w.wins.length) return '<div class="status-line">🪟 <strong>Окна ' + lbl.toLowerCase() + ':</strong> нет (' + w.span + ')</div>'; return '<div class="status-line">🪟 <strong>Окна ' + lbl.toLowerCase() + ':</strong><br>' + w.wins.map(function(x){ return '<strong>' + x.time + '</strong> (' + x.pairs + ') · до: ' + esc(x.before) + ' → после: ' + esc(x.after); }).join('<br>') + '</div>'; };
    h += wb("Сегодня", info.todayWin) + wb("Завтра", info.tmrwWin) + '</div>';
  }
  if(tc.consultations.length) h += '<div class="sec-title">Консультации (' + tc.consultations.length + ')</div>' + tc.consultations.map(function(c){ return renderConsultCard(c, {showDate:true, hideTeacher:true, isPast:c.date < TODAY_ISO}); }).join("");
  var allSK = Object.keys(Object.assign({}, tc.subjects, tc.histSubjects));
  if(allSK.length) h += '<div class="sec-title">Предметы</div><div class="chips">' + allSK.map(function(sk){ var sr = subjRelation(sk), cl = sr === "active" ? " mint" : (sr === "archive" ? " arch" : ""); return '<span class="link-tag' + cl + '" data-subj="' + esc(sk) + '">📚 ' + esc(tc.subjects[sk] || tc.histSubjects[sk].name) + (tc.subjects[sk] ? '' : ' (архив)') + '</span>'; }).join("") + '</div>';
  var topR = Object.keys(tc.rooms).sort(function(a,b){ return tc.rooms[b] - tc.rooms[a]; }).slice(0, 8);
  h += '<div class="muted" style="margin-bottom:8px;">📍 ' + esc(Object.keys(tc.campuses).map(function(c){ return campusInfo(c).name; }).join(", ")) + (topR.length ? (' · частые каб.: ' + esc(topR.join(", "))) : '') + '</div>';
  if(tc.exams.length) h += '<div class="sec-title">Экзамены</div>' + tc.exams.map(renderExamCard).join("");
  if(tc.entries.length) h += '<div class="sec-title">Расписание</div>' + renderWeekChips() + renderScheduleByDays(tc.entries, {showGroup:true, showTeachers:false, hideEmptyDays:true});
  return h;
}
function renderSubjectDetail(sk){
  var sb = DB.subjects[sk]; if(!sb) return '<div class="empty">Предмет не найден</div>';
  var rel = subjRelation(sk), h = '<div class="back-bar"><button class="btn" id="backBtn">← Назад</button><div class="title">📚 ' + esc(sb.name) + '</div>' + (rel === "active" ? '<span class="pill mint">МОЙ</span>' : (rel === "archive" ? '<span class="pill arch">БЫЛ У НАС</span>' : '')) + '</div>';
  if(rel){
    h += '<div class="' + (rel === "active" ? "our-box" : "our-box arch-only") + '"><div class="our-title">' + (rel === "active" ? '★ У вашей группы ' : '🕓 Было у вашей группы ') + esc(CFG.group) + '</div>';
    if(MY.activeSubj[sk]) h += '<div class="status-line">Сейчас: ' + (Object.keys(MY.activeSubj[sk].teachers).map(function(tn){ return '<span class="link-tag' + teacherTagClass(tn) + '" data-teacher="' + esc(tn) + '">' + (isCurator(tn) ? '⭐ ' : '👤 ') + esc(tn) + '</span>'; }).join(" ") || "—") + '</div>';
    if(MY.histSubj[sk]){ var hi = MY.histSubj[sk], th = Object.keys(hi.t||{}); h += '<div class="status-line">' + (rel === "active" ? 'История: ' : 'Вёл: ') + (th.map(function(tn){ return '<span class="link-tag arch" data-teacher="' + esc(tn) + '">👤 ' + esc(tn) + (hi.t[tn] ? ' (до ' + fmtDMY(hi.t[tn]) + ')' : '') + '</span>'; }).join(" ") || "—") + '</div>'; }
    h += '</div>';
  }
  var tAll = Object.keys(Object.assign({}, sb.teachers, sb.histTeachers)).sort(function(a,b){ var pa = teacherPriority(a), pb = teacherPriority(b); return pa !== pb ? (pb - pa) : ((sb.teachers[b]||0) - (sb.teachers[a]||0) || a.localeCompare(b,"ru")); });
  h += '<div class="sec-title">Преподаватели (' + tAll.length + ')</div>' + (tAll.length ? tAll.map(function(tn){ return DB.teachers[tn] ? renderTeacherRow(DB.teachers[tn]) : ""; }).join("") : '<div class="muted">Не указаны</div>');
  if(sb.exams.length) h += '<div class="sec-title">Экзамены</div>' + sb.exams.map(renderExamCard).join("");
  if(sb.entries.length) h += '<div class="sec-title">Все пары</div>' + renderWeekChips() + renderScheduleByDays(sb.entries, {showGroup:true, showTeachers:true, hideEmptyDays:true});
  return h;
}
function renderGroupDetail(gn){
  var gr = DB.groups[gn]; if(!gr) return '<div class="empty">Группа не найдена</div>';
  var isMine = CFG.group && gr.name === CFG.group, h = '<div class="back-bar"><button class="btn" id="backBtn">← Назад</button><div class="title">👥 ' + esc(gr.name) + ' · ' + esc(campusInfo(gr.campus).short) + '</div>' + (isMine ? '<span class="pill gold">МОЯ</span>' : '') + '</div>';
  if(gr.exams.length || gr.examFiles.length) h += '<div class="sec-title">Экзамены</div>' + gr.exams.map(renderExamCard).join("") + gr.examFiles.map(renderExamFileCard).join("");
  if(gr.entries.length) h += '<div class="sec-title">Расписание</div>' + renderWeekChips() + renderScheduleByDays(gr.entries, {showGroup:false, showTeachers:true, hideEmptyDays:false});
  var ak = {}; gr.entries.forEach(function(e){ if(!e.cancelled) ak[e.subjKey] = true; });
  var arch = Object.keys(gr.histMap||{}).filter(function(sk){ return !ak[sk]; }).sort(function(a,b){ return (gr.histMap[b].l||"").localeCompare(gr.histMap[a].l||""); });
  if(arch.length) h += '<div class="past-divider">Архив прошлых предметов (' + arch.length + ')</div>' + arch.map(function(sk){ var it = gr.histMap[sk]; return '<div class="card clickable' + (isMine ? ' mine-arch' : '') + '" data-open-subj="' + esc(sk) + '"><div class="row"><div class="title">📚 ' + esc(it.n||sk) + '</div><span class="pill arch">до ' + fmtDMY(it.l) + '</span></div><div class="muted" style="margin-top:4px;">Вёл: ' + esc(Object.keys(it.t||{}).join(", ") || "не указан") + '</div></div>'; }).join("");
  return h;
}
function renderGlobalSearch(q){
  var ql = q.toLowerCase();
  var tM = Object.keys(DB.teachers).filter(function(k){ var tc = DB.teachers[k]; return (CFG.showArchive || !tc.isArchive || teacherPriority(k)) && (k.toLowerCase().indexOf(ql) !== -1 || (tc.fullName && tc.fullName.toLowerCase().indexOf(ql) !== -1)); }).sort(function(a,b){ var pa = teacherPriority(a), pb = teacherPriority(b); return pa !== pb ? (pb - pa) : a.localeCompare(b,"ru"); }).slice(0, 12);
  var sM = Object.keys(DB.subjects).filter(function(k){ var sb = DB.subjects[k]; return (CFG.showArchive || !sb.isArchive || subjRelation(k)) && sb.name.toLowerCase().indexOf(ql) !== -1; }).sort(function(a,b){ var ra = subjRelation(a)==="active"?2:(subjRelation(a)==="archive"?1:0), rb = subjRelation(b)==="active"?2:(subjRelation(b)==="archive"?1:0); return ra !== rb ? (rb - ra) : DB.subjects[a].name.localeCompare(DB.subjects[b].name,"ru"); }).slice(0, 15);
  var gM = Object.keys(DB.groups).filter(function(k){ return k.toLowerCase().indexOf(ql) !== -1; }).sort().slice(0, 10);
  if(!tM.length && !sM.length && !gM.length) return '<div class="empty">Ничего не найдено</div>';
  var h = renderLegend();
  if(tM.length) h += '<div class="sec-title">Преподаватели (' + tM.length + ')</div>' + tM.map(function(k){ return renderTeacherRow(DB.teachers[k]); }).join("");
  if(sM.length) h += '<div class="sec-title">Предметы (' + sM.length + ')</div>' + sM.map(function(k){ return renderSubjectRow(DB.subjects[k]); }).join("");
  if(gM.length) h += '<div class="sec-title">Группы (' + gM.length + ')</div>' + gM.map(function(k){ return renderGroupRow(DB.groups[k]); }).join("");
  return h;
}

function render(){
  renderTabs();
  var app = document.getElementById("app"), q = STATE.query.trim(), ql = q.toLowerCase(), h = renderAlerts();
  if(!PAYLOAD.all){ app.innerHTML = '<div class="empty">Нет данных. Проверь интернет.</div>'; return; }
  if(STATE.detail){
    if(STATE.detail.type === "teacher") h += renderTeacherDetail(STATE.detail.id);
    else if(STATE.detail.type === "subject") h += renderSubjectDetail(STATE.detail.id);
    else if(STATE.detail.type === "group") h += renderGroupDetail(STATE.detail.id);
  } else if(q && STATE.tab === "my"){ h += renderGlobalSearch(q); }
  else if(STATE.tab === "my"){
    var my = DB.groups[CFG.group];
    if(!CFG.group) h += '<div class="card"><div class="title">Выбери свою группу и куратора</div><div class="muted" style="margin:6px 0 10px;">Настройки сохранятся локально и сразу подтянутся в виджеты.</div><div style="display:flex;gap:8px;flex-wrap:wrap;"><button class="btn primary" id="openPickerInline">Настроить ⚙️</button><button class="btn" id="openGuideInline">📖 Инструкция</button></div></div>';
    else if(!my) h += '<div class="empty">Группа ' + esc(CFG.group) + ' не найдена. Выбери в ⚙️.</div>';
    else {
      h += renderMyHero() + renderWeekChips() + renderScheduleByDays(my.entries, {showGroup:false, showTeachers:true, hideEmptyDays:false});
      var ak = {}; my.entries.forEach(function(e){ if(!e.cancelled) ak[e.subjKey] = true; });
      var myArch = Object.keys(my.histMap||{}).filter(function(sk){ return !ak[sk]; }).sort(function(a,b){ return (my.histMap[b].l||"").localeCompare(my.histMap[a].l||""); });
      if(myArch.length && CFG.showArchive) h += '<div class="past-divider">Прошлые предметы группы (архив · ' + myArch.length + ')</div>' + myArch.map(function(sk){ var it = my.histMap[sk]; return '<div class="card clickable mine-arch" data-open-subj="' + esc(sk) + '"><div class="row"><div class="title">📚 ' + esc(it.n||sk) + '</div><span class="pill arch">до ' + fmtDMY(it.l) + '</span></div><div class="muted" style="margin-top:4px;">Вёл: ' + esc(Object.keys(it.t||{}).join(", ") || "не указан") + '</div></div>'; }).join("");
    }
  } else if(STATE.tab === "repl") h += renderReplacementsTab(ql);
  else if(STATE.tab === "consult") h += renderConsultationsTab(ql);
  else if(STATE.tab === "teachers"){
    h += renderCampusChips() + (CFG.group || CFG.curator ? '<div class="chips"><button class="chip mint' + (STATE.onlyMyTeachers ? ' active' : '') + '" id="myTeachBtn">★ Только наши (с куратором и архивом)</button></div>' : '') + renderLegend();
    var lst = Object.keys(DB.teachers).map(function(k){ return DB.teachers[k]; }).filter(function(tc){
      var pr = teacherPriority(tc.name); if(!CFG.showArchive && tc.isArchive && !pr) return false; if(STATE.onlyMyTeachers && !pr) return false; if(STATE.campus !== "all" && !tc.campuses[STATE.campus]) return false;
      if(!ql) return true; if(tc.name.toLowerCase().indexOf(ql) !== -1 || (tc.fullName && tc.fullName.toLowerCase().indexOf(ql) !== -1)) return true;
      return Object.keys(tc.subjects).map(function(k){ return tc.subjects[k].toLowerCase(); }).concat(Object.keys(tc.histSubjects).map(function(k){ return tc.histSubjects[k].name.toLowerCase(); })).join(" ").indexOf(ql) !== -1;
    }).sort(function(a,b){ var pa = teacherPriority(a.name), pb = teacherPriority(b.name); if(pa !== pb) return pb - pa; var ia = teacherLiveInfo(a), ib = teacherLiveInfo(b), sa = ia.current?2:(ia.next&&ia.next.date===TODAY_ISO?1:0), sb = ib.current?2:(ib.next&&ib.next.date===TODAY_ISO?1:0); return sa !== sb ? (sb - sa) : a.name.localeCompare(b.name,"ru"); });
    h += lst.length ? ('<div class="muted" style="margin-bottom:8px;">Найдено: ' + lst.length + '</div>' + lst.slice(0, 120).map(renderTeacherRow).join("")) : '<div class="empty">Не найдено</div>';
  } else if(STATE.tab === "subjects"){
    h += renderCampusChips() + (CFG.group ? '<div class="chips"><button class="chip arch' + (STATE.onlyMySubjects ? ' active' : '') + '" id="mySubjBtn">★ Только мои (с архивом)</button></div>' : '') + renderLegend();
    var sl = Object.keys(DB.subjects).map(function(k){ return DB.subjects[k]; }).filter(function(sb){ var r = subjRelation(sb.key); return (CFG.showArchive || !sb.isArchive || r) && (!STATE.onlyMySubjects || r) && (STATE.campus === "all" || sb.campuses[STATE.campus]) && (!ql || sb.name.toLowerCase().indexOf(ql) !== -1); }).sort(function(a,b){ var ra = subjRelation(a.key)==="active"?2:(subjRelation(a.key)==="archive"?1:0), rb = subjRelation(b.key)==="active"?2:(subjRelation(b.key)==="archive"?1:0); return ra !== rb ? (rb - ra) : a.name.localeCompare(b.name,"ru"); });
    h += sl.length ? ('<div class="muted" style="margin-bottom:8px;">Найдено: ' + sl.length + '</div>' + sl.slice(0, 120).map(renderSubjectRow).join("")) : '<div class="empty">Не найдено</div>';
  } else if(STATE.tab === "groups"){
    h += renderCampusChips();
    var gl = Object.keys(DB.groups).map(function(k){ return DB.groups[k]; }).filter(function(gr){ return (STATE.campus === "all" || gr.campus === STATE.campus) && (!ql || gr.name.toLowerCase().indexOf(ql) !== -1); }).sort(function(a,b){ return a.name === CFG.group ? -1 : (b.name === CFG.group ? 1 : a.name.localeCompare(b.name,"ru")); });
    h += gl.length ? ('<div class="muted" style="margin-bottom:8px;">Найдено: ' + gl.length + '</div>' + gl.map(renderGroupRow).join("")) : '<div class="empty">Не найдено</div>';
  } else if(STATE.tab === "exams"){
    h += renderCampusChips() + (CFG.group ? '<div class="chips"><button class="chip' + (STATE.onlyMyExams ? ' active' : '') + '" id="myExBtn">Только ' + esc(CFG.group) + '</button></div>' : '');
    var exL = DB.exams.filter(function(ex){ return (STATE.campus === "all" || (ex._realCampuses && ex._realCampuses.indexOf(STATE.campus) !== -1)) && (!STATE.onlyMyExams || isMyGroupMatch(ex.group)) && (!ql || ((ex.title||"") + " " + (ex.group||"") + " " + (ex.teachers||[]).join(" ")).toLowerCase().indexOf(ql) !== -1); });
    var efL = DB.examFiles.filter(function(ef){ return (STATE.campus === "all" || ef.campus === STATE.campus) && (!STATE.onlyMyExams || examFileHasGroup(ef, CFG.group)) && (!ql || ((ef.title||"") + " " + (ef.group_hint||"")).toLowerCase().indexOf(ql) !== -1); });
    if(!exL.length && !efL.length) h += '<div class="empty">Экзаменов не найдено</div>';
    else { if(exL.length) h += '<div class="sec-title">Разобранные экзамены (' + exL.length + ')</div>' + exL.slice(0,60).map(renderExamCard).join(""); if(efL.length) h += '<div class="sec-title">PDF-файлы экзаменов (' + efL.length + ')</div>' + efL.slice(0,40).map(renderExamFileCard).join(""); }
  }
  app.innerHTML = h; bindEvents();
}

function updateHeader(){
  document.getElementById("brandTitle").textContent = "КАП · " + (CFG.group || "Выбери группу");
  var ci = campusInfo(CFG.campus || "uch1"); document.getElementById("siteBtn").href = ci.url;
  var upd = (PAYLOAD.all && PAYLOAD.all.updated) || "", uTxt = upd ? ("обн. " + new Date(upd).toLocaleString("ru-RU",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"})) : "кэш";
  document.getElementById("subMeta").textContent = (CFG.group ? (ci.short + " · ") : "") + Object.keys(DB.teachers).length + " преп. · " + Object.keys(DB.groups).length + " гр. · " + uTxt;
}
function bindEvents(){
  var b = document.getElementById("backBtn"); if(b) b.onclick = goBack;
  var ip = document.getElementById("openPickerInline"); if(ip) ip.onclick = openSettings;
  var gi = document.getElementById("openGuideInline"); if(gi) gi.onclick = function(){ openGuide("ios"); };
  var mr = document.getElementById("myReplBtn"); if(mr) mr.onclick = function(){ STATE.onlyMyRepl = !STATE.onlyMyRepl; render(); };
  var mc = document.getElementById("myConsBtn"); if(mc) mc.onclick = function(){ STATE.onlyMyConsult = !STATE.onlyMyConsult; render(); };
  var me = document.getElementById("myExBtn"); if(me) me.onclick = function(){ STATE.onlyMyExams = !STATE.onlyMyExams; render(); };
  var mt = document.getElementById("myTeachBtn"); if(mt) mt.onclick = function(){ STATE.onlyMyTeachers = !STATE.onlyMyTeachers; render(); };
  var ms = document.getElementById("mySubjBtn"); if(ms) ms.onclick = function(){ STATE.onlyMySubjects = !STATE.onlyMySubjects; render(); };
  document.querySelectorAll("[data-campus]").forEach(function(el){ el.onclick = function(){ STATE.campus = this.getAttribute("data-campus"); render(); }; });
  document.querySelectorAll("[data-wk]").forEach(function(el){ el.onclick = function(){ STATE.weekIdx = Number(this.getAttribute("data-wk")); render(); }; });
  document.querySelectorAll("[data-dismiss]").forEach(function(el){ el.onclick = function(){ STATE.dismissedAlerts[this.getAttribute("data-dismiss")] = true; render(); }; });
  document.querySelectorAll("[data-open-teacher],[data-teacher]").forEach(function(el){ el.onclick = function(ev){ ev.stopPropagation(); var k = findTeacherKey(this.getAttribute("data-open-teacher") || this.getAttribute("data-teacher")); if(k) openDetail("teacher", k); }; });
  document.querySelectorAll("[data-open-subj],[data-subj]").forEach(function(el){ el.onclick = function(ev){ ev.stopPropagation(); var id = this.getAttribute("data-open-subj") || this.getAttribute("data-subj"); if(id && DB.subjects[id]) openDetail("subject", id); }; });
  document.querySelectorAll("[data-open-group],[data-group]").forEach(function(el){ el.onclick = function(ev){ ev.stopPropagation(); var id = this.getAttribute("data-open-group") || this.getAttribute("data-group"); var k = DB.groups[id] ? id : findGroupKey(id, ""); if(k) openDetail("group", k); }; });
}

function renderGuideContent(tab){
  var b = document.getElementById("guideBody"); if(!b) return;
  var tabs = [["ios","🍏 iPhone"],["android","🤖 Android"],["web","🌐 Сайт и фишки"]];
  var h = '<div class="chips">' + tabs.map(function(it){ return '<button class="chip' + (tab === it[0] ? ' active' : '') + '" data-gtab="' + it[0] + '">' + it[1] + '</button>'; }).join("") + '</div>';
  if(tab === "ios"){
    h += '<div class="guide-sec"><h4>1. Первая настройка</h4><ol>'
      + '<li>В <b>⚙️</b> выбери <b>группу</b> (площадка и погода привяжутся сами), по желанию <b>куратора</b>, <b>подгруппу</b> и минуты до 4 площадок → <b>Сохранить</b>.</li></ol></div>'
      + '<div class="guide-sec"><h4>2. Стопка из 4 виджетов на рабочем столе</h4><ol>'
      + '<li>Зажми пустое место экрана → <b>+</b> сверху → <b>Scriptable</b> → выбери размер (<b>Большой</b> или <b>Средний</b>) → <b>Добавить виджет</b>.</li>'
      + '<li>Зажми виджет → <b>Изменить виджет</b>:<ul>'
      + '<li><b>Script:</b> <code>Расписание КАП</code></li>'
      + '<li><b>When Interacting:</b> <code>Run Script</code> (тап откроет поиск)</li>'
      + '<li><b>Parameter:</b> <code>1</code> (или пусто)</li></ul></li>'
      + '<li>Добавь ещё 3 виджета с <b>Parameter</b>:<ul>'
      + '<li><code>1</code> — сейчас + следующая + выход и погода</li>'
      + '<li><code>2</code> — все пары сегодня списком</li>'
      + '<li><code>3</code> — текущая неделя Пн–Сб</li>'
      + '<li><code>4</code> — следующая неделя Пн–Сб</li></ul></li>'
      + '<li>Перетащи виджеты <b>друг на друга</b> — iOS склеит их в стопку, которую можно листать вверх-вниз.</li></ol></div>'
      + '<div class="guide-sec"><h4>3. Экран блокировки</h4><ul><li>Можно добавить мини-виджет <b>Scriptable → Расписание КАП</b> на экран блокировки.</li></ul></div>';
  } else if(tab === "android"){
    h += '<div class="guide-sec"><h4>Android APK для друзей</h4><ul>'
      + '<li>Ссылка на скачивание APK и инструкция лежат в репозитории GitHub (раздел <b>Releases</b>).</li>'
      + '<li>На Android 4 виджета уже отдельные (цифры 1–4 вводить не надо) + есть встроенные фоновые пуши о заменах.</li></ul></div>';
  } else {
    h += '<div class="guide-sec"><h4>🎨 Что значат цвета</h4><ul>'
      + '<li><b style="color:var(--cur);">Оранжевый (⭐)</b> — твой куратор.</li>'
      + '<li><b style="color:var(--mint);">Зелёный</b> — текущие предметы и преподы твоей группы.</li>'
      + '<li><b style="color:var(--arch);">Фиолетовый</b> — <b>архив</b> прошлых предметов и преподов.</li></ul></div>'
      + '<div class="guide-sec"><h4>🌐 Веб-версия для ПК</h4><ul><li><code>https://rolekser.github.io/kap---schedule/</code></li></ul></div>';
  }
  b.innerHTML = h;
  b.querySelectorAll("[data-gtab]").forEach(function(el){ el.onclick = function(){ renderGuideContent(this.getAttribute("data-gtab")); }; });
}
function openGuide(tab){ document.getElementById("guideModal").classList.add("open"); renderGuideContent(tab || "ios"); }
function closeGuide(){ document.getElementById("guideModal").classList.remove("open"); }

function getIndexGroups(){ if(PAYLOAD.index && PAYLOAD.index.groups && PAYLOAD.index.groups.length) return PAYLOAD.index.groups; return Object.keys(DB.groups).sort().map(function(gn){ return {name:gn, slug:DB.slugByGroup[gn] || "", campus:DB.groups[gn].campus || "uch1"}; }); }
function teachersForDraftGroup(gn){ var m = {}, gr = gn ? DB.groups[gn] : null; if(!gr) return m; gr.entries.forEach(function(e){ (e.teachers||[]).forEach(function(t){ m[t] = true; }); }); Object.keys(gr.histMap||{}).forEach(function(sk){ Object.keys((gr.histMap[sk] && gr.histMap[sk].t)||{}).forEach(function(t){ m[normTeacher(t)] = true; }); }); return m; }
function updateModalGroupList(){
  var d = STATE.modalDraft, groups = getIndexGroups(), ql = STATE.modalGroupQuery.trim().toLowerCase();
  var flt = groups.filter(function(g){ return (STATE.modalCampus === "all" || g.campus === STATE.modalCampus) && (!ql || g.name.toLowerCase().indexOf(ql) !== -1); });
  var box = document.getElementById("mGroupList"); if(!box) return;
  box.innerHTML = flt.length ? flt.map(function(g){ return '<div class="grp-opt' + (d.group === g.name ? ' sel' : '') + '" data-mgrp="' + esc(g.name) + '" data-mcid="' + esc(g.campus) + '" data-mslug="' + esc(g.slug||"") + '"><span>' + esc(g.name) + '</span><span class="pill">' + esc(campusInfo(g.campus).short) + '</span></div>'; }).join("") : '<div class="muted" style="padding:10px;text-align:center;">Ничего не найдено</div>';
  box.querySelectorAll("[data-mgrp]").forEach(function(el){ el.onclick = function(){ d.group = this.getAttribute("data-mgrp"); d.campus = this.getAttribute("data-mcid"); d.slug = this.getAttribute("data-mslug") || DB.slugByGroup[d.group] || ""; updateModalGroupList(); updateModalCuratorList(); }; });
  var selObj = groups.find(function(g){ return g.name === d.group; });
  document.getElementById("mGroupSel").innerHTML = selObj ? ('<span>Выбрана: <b style="color:var(--gold);">' + esc(selObj.name) + '</b> · ' + esc(campusInfo(selObj.campus).name) + '</span>') : '<span>Группа не выбрана</span>';
}
function updateModalCuratorList(){
  var d = STATE.modalDraft, ql = STATE.modalCurQuery.trim().toLowerCase(), gt = teachersForDraftGroup(d.group);
  var allT = Object.keys(DB.teachers).map(function(k){ return DB.teachers[k]; }).filter(function(tc){ return !ql || tc.name.toLowerCase().indexOf(ql) !== -1 || (tc.fullName && tc.fullName.toLowerCase().indexOf(ql) !== -1); }).sort(function(a,b){ if(a.name === d.curator) return -1; if(b.name === d.curator) return 1; var ga = gt[a.name]?1:0, gb = gt[b.name]?1:0; return ga !== gb ? (gb - ga) : a.name.localeCompare(b.name,"ru"); });
  var box = document.getElementById("mCurList"); if(!box) return;
  box.innerHTML = allT.length ? allT.slice(0, 60).map(function(tc){ var isS = d.curator === tc.name; var tag = gt[tc.name] ? '<span class="pill mint">ваша гр.</span>' : '<span class="pill">' + esc(Object.keys(tc.campuses).map(function(c){ return campusInfo(c).short; }).slice(0,2).join(" · ")) + '</span>'; return '<div class="grp-opt' + (isS ? ' sel-cur' : '') + '" data-mcur="' + esc(tc.name) + '"><span>' + (isS ? '⭐ ' : '') + esc(tc.name) + '</span>' + tag + '</div>'; }).join("") : '<div class="muted" style="padding:10px;text-align:center;">Не найден</div>';
  box.querySelectorAll("[data-mcur]").forEach(function(el){ el.onclick = function(){ var v = this.getAttribute("data-mcur"); d.curator = (d.curator === v) ? "" : v; updateModalCuratorList(); }; });
  document.getElementById("mCurSel").innerHTML = d.curator ? ('<span>Куратор: <b style="color:var(--cur);">⭐ ' + esc(d.curator) + '</b></span><button class="btn" id="mClearCur" style="padding:3px 8px;font-size:11px;">Убрать ✕</button>') : '<span>Куратор не выбран (по желанию)</span>';
  var cc = document.getElementById("mClearCur"); if(cc) cc.onclick = function(){ d.curator = ""; updateModalCuratorList(); };
}
function openSettings(){
  STATE.modalDraft = Object.assign({}, CFG); STATE.modalCampus = "all"; STATE.modalGroupQuery = ""; STATE.modalCurQuery = "";
  document.getElementById("settingsModal").classList.add("open");
  document.getElementById("modalCancelBtn").style.display = CFG.group ? "" : "none";
  document.getElementById("modalCloseBtn").style.display = CFG.group ? "" : "none";
  var d = STATE.modalDraft, body = document.getElementById("modalBody");
  body.innerHTML = ''
    + '<div class="guide-banner" id="openGuideFromModal"><div><b>📖 Инструкция: 4 виджета и стопка</b><div class="muted" style="font-size:11px;">Как поставить виджеты 1–4 на экран</div></div><span class="pill gold">Открыть →</span></div>'
    + '<div class="field-label">Группа (площадка привяжется сама)</div>'
    + '<div class="chips">' + [["all","Все"],["uch1","Уч. 1/5"],["uch3","Уч. 3"],["kamen","Камень"],["baskov","Басков"]].map(function(it){ return '<button class="chip' + (STATE.modalCampus === it[0] ? ' active' : '') + '" data-mcampus="' + it[0] + '">' + it[1] + '</button>'; }).join("") + '</div>'
    + '<input class="search" id="mGroupSearch" type="search" placeholder="Найти группу (напр. 83, 121)…" style="margin-bottom:8px;padding-left:12px;">'
    + '<div class="grp-list" id="mGroupList"></div><div class="sel-summary" id="mGroupSel"></div>'
    + '<div class="field-label">Куратор группы (отдельная подсветка ⭐)</div>'
    + '<input class="search" id="mCurSearch" type="search" placeholder="Найти куратора…" style="margin-bottom:8px;padding-left:12px;">'
    + '<div class="grp-list" id="mCurList"></div><div class="sel-summary" id="mCurSel"></div>'
    + '<div class="field-label">Подгруппа</div><div class="seg">' + [[0,"Обе"],[1,"1-я"],[2,"2-я"]].map(function(it){ return '<button data-msub="' + it[0] + '" class="' + (+d.subgroup === it[0] ? 'active' : '') + '">' + it[1] + '</button>'; }).join("") + '</div>'
    + '<div class="field-label">Минут до площадок (для «выходи в …»)</div><div class="num-grid">'
    + '<div class="num-item"><label>Уч. 1/5</label><input type="number" min="0" max="180" id="mTrUch1" value="' + (+d.travelUch1||0) + '"></div>'
    + '<div class="num-item"><label>Уч. 3</label><input type="number" min="0" max="180" id="mTrUch3" value="' + (+d.travelUch3||0) + '"></div>'
    + '<div class="num-item"><label>Камень</label><input type="number" min="0" max="180" id="mTrKamen" value="' + (+d.travelKamen||0) + '"></div>'
    + '<div class="num-item"><label>Басков</label><input type="number" min="0" max="180" id="mTrBaskov" value="' + (+d.travelBaskov||0) + '"></div></div>'
    + '<label class="toggle-row"><span>Показывать архив (прошлые предметы/преподы)</span><input type="checkbox" id="mArch"' + (d.showArchive ? ' checked' : '') + '></label>';
  document.getElementById("openGuideFromModal").onclick = function(){ openGuide("ios"); };
  body.querySelectorAll("[data-mcampus]").forEach(function(el){ el.onclick = function(){ STATE.modalCampus = this.getAttribute("data-mcampus"); body.querySelectorAll("[data-mcampus]").forEach(function(b){ b.classList.toggle("active", b.getAttribute("data-mcampus") === STATE.modalCampus); }); updateModalGroupList(); }; });
  body.querySelectorAll("[data-msub]").forEach(function(el){ el.onclick = function(){ d.subgroup = Number(this.getAttribute("data-msub")); body.querySelectorAll("[data-msub]").forEach(function(b){ b.classList.toggle("active", Number(b.getAttribute("data-msub")) === d.subgroup); }); }; });
  document.getElementById("mGroupSearch").oninput = function(){ STATE.modalGroupQuery = this.value; updateModalGroupList(); };
  document.getElementById("mCurSearch").oninput = function(){ STATE.modalCurQuery = this.value; updateModalCuratorList(); };
  updateModalGroupList(); updateModalCuratorList();
}
function closeSettings(){ document.getElementById("settingsModal").classList.remove("open"); }

document.getElementById("helpBtn").onclick = function(){ openGuide("ios"); };
document.getElementById("guideCloseBtn").onclick = closeGuide;
document.getElementById("guideOkBtn").onclick = closeGuide;
document.getElementById("settingsBtn").onclick = openSettings;
document.getElementById("modalCloseBtn").onclick = closeSettings;
document.getElementById("modalCancelBtn").onclick = closeSettings;
document.getElementById("modalSaveBtn").onclick = function(){
  var d = STATE.modalDraft;
  if(!d.group){ showToast("Выбери группу из списка"); return; }
  d.travelUch1 = Number(document.getElementById("mTrUch1").value) || 0;
  d.travelUch3 = Number(document.getElementById("mTrUch3").value) || 0;
  d.travelKamen = Number(document.getElementById("mTrKamen").value) || 0;
  d.travelBaskov = Number(document.getElementById("mTrBaskov").value) || 0;
  d.showArchive = document.getElementById("mArch").checked;
  CFG = Object.assign({}, d);
  window.location.href = "kap://save?d=" + encodeURIComponent(JSON.stringify(CFG));
  computeMyHighlights(); updateHeader(); closeSettings();
  STATE.detail = null; STATE.tab = "my"; render();
  showToast("Сохранено: " + CFG.group);
};

buildIndex(); computeMyHighlights(); updateHeader();
var sInput = document.getElementById("searchInput"), cBtn = document.getElementById("clearBtn");
sInput.oninput = function(){ STATE.query = this.value; STATE.detail = null; cBtn.style.display = this.value ? "flex" : "none"; render(); };
cBtn.onclick = function(){ sInput.value = ""; STATE.query = ""; cBtn.style.display = "none"; render(); };
render();
if(!CFG.group && PAYLOAD.all) openSettings();
</script>
</body>
</html>`;
}

async function presentApp(cfg, allData, indexData, weather, now) {
  const wv = new WebView();
  wv.shouldAllowRequest = (req) => {
    const url = req.url || "";
    if (url.startsWith("kap://save?d=")) {
      try {
        const nextCfg = JSON.parse(decodeURIComponent(url.slice("kap://save?d=".length)));
        saveConfig(nextCfg);
        loadGroupData(nextCfg).catch(() => {});
      } catch (e) {}
      return false;
    }
    if (/^https?:\/\//i.test(url)) {
      Safari.open(url);
      return false;
    }
    return true;
  };
  const html = buildAppHtml({
    cfg, all: allData, index: indexData, campuses: DEFAULT_CAMPUSES, uchFloors: UCH_FLOORS,
    nowMs: now.getTime(), weatherNow: weatherSummary(weather, 0), weatherTmrw: weatherSummary(weather, 1),
  });
  await wv.loadHTML(html);
  await wv.present(false);
}

// ───────────── Основной запуск ─────────────
const cfg = loadConfig();
const family = config.widgetFamily || "large";
const mode = parseMode(args.widgetParameter);
const now = new Date();

if (!config.runsInWidget) {
  const [{ data: allData }, { data: indexData }, weather] = await Promise.all([
    loadAllData(), loadIndexData(), loadWeather(cfg.campus || "uch1"),
  ]);
  await presentApp(cfg, allData, indexData, weather, now);
} else {
  const w = new ListWidget();
  if (!cfg.group) {
    setGradient(w, ["#1C2434", "#111622"]); w.setPadding(16, 16, 16, 16); w.addSpacer();
    const t = w.addText("Расписание КАП ⚙️"); t.font = Font.heavySystemFont(16); t.textColor = new Color(GOLD); w.addSpacer(6);
    const s = w.addText("Нажми на виджет, чтобы выбрать свою группу"); s.font = Font.mediumSystemFont(12); s.textColor = new Color("#ffffff", 0.85); w.addSpacer();
  } else {
    const [{ data, stale }, weather] = await Promise.all([loadGroupData(cfg), loadWeather(cfg.campus || "uch1")]);
    if (!data) {
      w.backgroundColor = new Color("#232526");
      const t = w.addText("Нет данных расписания 📡"); t.font = Font.boldSystemFont(14); t.textColor = Color.white();
      const s = w.addText(`Группа: ${cfg.group}`); s.font = Font.systemFont(11); s.textColor = new Color("#ffffff", 0.7);
    } else {
      const all = buildUpcoming(data, now, cfg.subgroup);
      const current = all.find((l) => l.start <= now && now < l.end);
      const next = all.find((l) => l.start > now);
      const examFile = (data.exam_files || [])[0];
      let refresh = new Date(now.getTime() + 15 * 60 * 1000);
      if (current && current.end < refresh) refresh = current.end;
      if (next && next.start < refresh) refresh = next.start;
      w.refreshAfterDate = refresh;

      const lastEnd = data.weeks.length ? addDays(ymd(data.weeks[data.weeks.length - 1].start), 7) : startOfDay(now);
      const waiting = lastEnd - startOfDay(now) <= 2 * 86400000;
      const emptyMsg = waiting ? "Новое расписание ещё не выложено" : "Пар нет 🎉";

      if (family === "accessoryInline") {
        w.addText(next ? `${theme(next.name).e} ${shortName(next.name)} ${fmt(next.start)}` : "Пар нет");
      } else if (family === "accessoryCircular") {
        w.addAccessoryWidgetBackground = true;
        const col = w.addStack(); col.layoutVertically(); col.centerAlignContent();
        if (next) {
          const e = col.addText(theme(next.name).e); e.font = Font.systemFont(18);
          if (next.offset === 0) { const dt = col.addDate(next.start); dt.applyTimerStyle(); dt.font = Font.boldSystemFont(10); dt.minimumScaleFactor = 0.6; }
          else { const t = col.addText(fmt(next.start)); t.font = Font.boldSystemFont(11); }
        } else col.addText("🎉");
      } else if (family === "accessoryRectangular") {
        w.addAccessoryWidgetBackground = true;
        if (next) {
          const t1 = w.addText(`${theme(next.name).e} ${next.name}`); t1.font = Font.boldSystemFont(13); t1.lineLimit = 1;
          const where = [next.room, next.place && next.place.short].filter(Boolean).join(" · ");
          const t2 = w.addText(`${fmt(next.start)}–${fmt(next.end)}${where ? " · " + where : ""}`); t2.font = Font.systemFont(11); t2.lineLimit = 1; t2.minimumScaleFactor = 0.7;
          addLiveWhen(w, next, now, 11, false);
        } else { const t = w.addText(emptyMsg); t.font = Font.systemFont(12); }
      } else if (mode.type === "day") { renderDayList(w, family, mode.offset, all, next, now, emptyMsg, stale, weather); }
      else if (mode.type === "week") { renderWeekGrid(w, family, data, now, stale, mode.weekOffset, cfg); }
      else { renderCard1(w, family, next, all, current, examFile, stale, now, emptyMsg, weather, cfg); }
    }
  }
  Script.setWidget(w);
}
Script.complete();
