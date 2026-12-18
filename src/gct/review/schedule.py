from __future__ import annotations

from datetime import date, timedelta

DAILY_QUESTIONS = 6
MINUTES_FOR_A_DAY = 5
INTERVAL_DAYS = (3, 7, 14, 30, 60)
STRENGTH_STEPS = len(INTERVAL_DAYS)


def after_remembered(streak: int, today: date) -> tuple[int, date]:
    earned = streak + 1
    days = INTERVAL_DAYS[min(earned, STRENGTH_STEPS) - 1]
    return earned, today + timedelta(days=days)


def after_missed(today: date) -> tuple[int, date]:
    return 0, today + timedelta(days=1)


def estimated_minutes(count: int) -> int:
    if count == 0:
        return 0
    return max(1, round(count * MINUTES_FOR_A_DAY / DAILY_QUESTIONS))
