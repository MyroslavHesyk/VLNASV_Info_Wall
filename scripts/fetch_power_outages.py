#!/usr/bin/env python3
"""Завантажує графік погодинних відключень Львівобленерго й зберігає його в data/power-outages.json.

API Львівобленерго (api.loe.lviv.ua) не дозволяє CORS-запити з інших сайтів, тому браузер
інформаційного екрана не може читати його напряму. Скрипт запускається GitHub Actions
(.github/workflows/power-outages.yml) і кладе дані поруч із сайтом.

Файл перезаписується лише тоді, коли змінився сам графік, щоб не створювати зайвих комітів.
Лише стандартна бібліотека Python 3.9+.
"""
import datetime as dt
import html
import json
import re
import sys
import urllib.request
from pathlib import Path

API_URL = "https://api.loe.lviv.ua/api/menus?page=1&type=photo-grafic"
OUT = Path(__file__).resolve().parent.parent / "data" / "power-outages.json"
SOURCE = "Львівобленерго · poweron.loe.lviv.ua"

DATE_RE = re.compile(r"на\s+(\d{2})\.(\d{2})\.(\d{4})")
PUBLISHED_RE = re.compile(r"станом\s+на\s+(\d{1,2}:\d{2}\s+\d{2}\.\d{2}\.\d{4})")
GROUP_RE = re.compile(r"Група\s+(\d+\.\d+)\.?\s*(.*)")
INTERVAL_RE = re.compile(r"з\s*(\d{1,2}:\d{2})\s*до\s*(\d{1,2}:\d{2})")


def fetch():
    request = urllib.request.Request(
        API_URL,
        headers={"Accept": "application/json", "User-Agent": "Mozilla/5.0 (compatible; info-wall-bot/1.0)"},
    )
    with urllib.request.urlopen(request, timeout=40) as response:
        return json.load(response)


def paragraphs(raw_html):
    parts = re.findall(r"<p[^>]*>(.*?)</p>", raw_html or "", flags=re.S | re.I)
    return [re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", p))).strip() for p in parts]


def hhmm(value):
    hours, minutes = value.split(":")
    return f"{int(hours):02d}:{minutes}"


def parse_day(raw_html):
    """Повертає (дата ISO, словник дня) або None, якщо HTML не схожий на графік."""
    lines = paragraphs(raw_html)
    date_iso, published, groups = None, "", {}
    for line in lines:
        if date_iso is None and "Графік" in line:
            match = DATE_RE.search(line)
            if match:
                day, month, year = match.groups()
                date_iso = f"{year}-{month}-{day}"
        match = PUBLISHED_RE.search(line)
        if match:
            published = match.group(1)
        match = GROUP_RE.match(line)
        if match:
            group, text = match.group(1), match.group(2).strip()
            intervals = [[hhmm(a), hhmm(b)] for a, b in INTERVAL_RE.findall(text)]
            if intervals:
                status = "outage"
            elif re.search(r"Електроенергія\s+є", text, flags=re.I):
                status = "power"
            else:
                status = "unknown"
            groups[group] = {"status": status, "intervals": intervals, "text": text}
    if not date_iso or not groups:
        return None
    return date_iso, {"published": published, "groups": groups}


def menu_items(payload):
    """API віддає меню або об'єктом {"hydra:member": [...]}, або одразу списком — підтримуємо обидва."""
    menus = payload.get("hydra:member") if isinstance(payload, dict) else payload
    for menu in menus if isinstance(menus, list) else []:
        items = menu.get("menuItems") if isinstance(menu, dict) else None
        for item in items if isinstance(items, list) else []:
            if isinstance(item, dict):
                yield item


def main():
    try:
        payload = fetch()
    except Exception as error:  # мережа/API недоступні — залишаємо попередній файл
        print(f"WARN: не вдалося отримати графік: {error}", file=sys.stderr)
        return 0

    fresh = {}
    for item in menu_items(payload):
        if item.get("name") not in ("Today", "Tomorrow"):
            continue
        parsed = parse_day(item.get("rawHtml") or item.get("rawMobileHtml"))
        if parsed:
            fresh[parsed[0]] = parsed[1]

    if not fresh:
        print("WARN: у відповіді API немає графіка, який вдалося розібрати", file=sys.stderr)
        return 0

    previous = {}
    if OUT.exists():
        try:
            previous = json.loads(OUT.read_text(encoding="utf-8")).get("days", {})
        except Exception:
            previous = {}

    # Зберігаємо вчорашній «завтрашній» графік, доки постачальник не оновить «сьогодні».
    days = {**previous, **fresh}
    newest_today = min(fresh)
    keep_from = (dt.date.fromisoformat(newest_today) - dt.timedelta(days=1)).isoformat()
    days = {key: days[key] for key in sorted(days) if key >= keep_from}

    if days == previous:
        print("Графік не змінився")
        return 0

    OUT.parent.mkdir(parents=True, exist_ok=True)
    document = {"source": SOURCE, "days": days}
    OUT.write_text(json.dumps(document, ensure_ascii=False, indent=1, sort_keys=True) + "\n", encoding="utf-8")
    print(f"Оновлено {OUT.name}: {', '.join(days)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
