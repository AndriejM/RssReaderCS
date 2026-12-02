import {useCallback, useEffect, useRef} from "react";

/** Шаг клавиатурного изменения колонки, px. */
const KEY_STEP = 16;
/** Пауза перед сохранением клавиатурного размера: иначе удержание стрелки отдаёт
 *  по PUT /user-config/{id}/settings на каждое нажатие. */
const COMMIT_DEBOUNCE = 300;

/** Размер самого разделителя (w-1 / h-1) — он тоже занимает место в макете. */
export const SEPARATOR_PX = 4;

/**
 * Размер вьюпорта для границ ресайза. Меряем clientWidth/clientHeight, а не
 * innerWidth/innerHeight: вторые включают полосу прокрутки документа, и колонка
 * выходила на её ширину больше, чем место в макете — панели контента недоставало
 * ровно этих пикселей (DEF-9). В окружении без раскладки (jsdom) client* равны нулю,
 * там откатываемся на inner*.
 */
function viewportSize(axis: "x" | "y"): number {
    const root = document.documentElement;
    const client = axis === "x" ? root.clientWidth : root.clientHeight;
    if (client > 0) {
        return client;
    }
    return axis === "x" ? window.innerWidth : window.innerHeight;
}

/**
 * Верхняя граница размера колонки: вьюпорт минус то, что обязано остаться остальному
 * макету (`reserved` — минимумы соседних панелей плюс разделители).
 *
 * Без `reserved` границей была ширина окна, и это не ограничение вовсе: колонку
 * растягивали на весь экран, панель контента схлопывалась в 32 px и уезжала за правый
 * край, а перекошенное значение ещё и сохранялось в user_settings и возвращалось
 * после перезагрузки (DEF-9). Значение читается в момент вызова, поэтому оно же
 * годится для aria-valuemax.
 */
export function resizeMax(axis: "x" | "y", reserved = 0): number {
    return Math.max(0, viewportSize(axis) - reserved);
}

/**
 * Границы размера. Нижняя побеждает верхнюю: на окне уже трёх колонок максимум меньше
 * минимума, и тогда честнее оставить колонке её минимум и отдать переполнение
 * горизонтальному скроллу, чем схлопнуть её в несколько пикселей.
 */
export function clampResize(value: number, min: number, max: () => number): number {
    return Math.max(min, Math.min(max(), value));
}

export function useDragWidth(
    getWidth: () => number,
    min: number,
    max: () => number,
    onResize: (width: number) => void,
    onCommit: (width: number) => void
): (event: React.PointerEvent) => void {
    const drag = useRef({startX: 0, startWidth: 0});

    return useCallback((event: React.PointerEvent) => {
        event.preventDefault();
        drag.current = {startX: event.clientX, startWidth: getWidth()};

        const clamp = (clientX: number) =>
            clampResize(drag.current.startWidth + (clientX - drag.current.startX), min, max);

        const onMove = (moveEvent: PointerEvent) => onResize(clamp(moveEvent.clientX));
        const onUp = (upEvent: PointerEvent) => {
            document.removeEventListener("pointermove", onMove);
            document.removeEventListener("pointerup", onUp);
            onCommit(clamp(upEvent.clientX));
        };

        document.addEventListener("pointermove", onMove);
        document.addEventListener("pointerup", onUp);
    }, [getWidth, min, max, onResize, onCommit]);
}

export function useDragHeight(
    getHeight: () => number,
    min: number,
    max: () => number,
    onResize: (height: number) => void,
    onCommit: (height: number) => void
): (event: React.PointerEvent) => void {
    const drag = useRef({startY: 0, startHeight: 0});

    return useCallback((event: React.PointerEvent) => {
        event.preventDefault();
        drag.current = {startY: event.clientY, startHeight: getHeight()};

        const clamp = (clientY: number) =>
            clampResize(drag.current.startHeight + (clientY - drag.current.startY), min, max);

        const onMove = (moveEvent: PointerEvent) => onResize(clamp(moveEvent.clientY));
        const onUp = (upEvent: PointerEvent) => {
            document.removeEventListener("pointermove", onMove);
            document.removeEventListener("pointerup", onUp);
            onCommit(clamp(upEvent.clientY));
        };

        document.addEventListener("pointermove", onMove);
        document.addEventListener("pointerup", onUp);
    }, [getHeight, min, max, onResize, onCommit]);
}

/**
 * Клавиатурное управление разделителем (DEF-6, DEF-50).
 *
 * role="separator" без tabindex и без aria-value* — это невидимый для клавиатуры
 * декор: он недоступен ни Tab'ом, ни стрелками. Здесь разделитель становится
 * полноценным splitter'ом по ARIA APG: стрелки по своей оси меняют размер,
 * Home/End сбрасывают в минимум/максимум, значение сразу уходит в onResize
 * (колонка едет на глазах), а в onCommit (PUT настроек) — после паузы.
 *
 * Все ветки вызывают preventDefault: без этого глобальные хоткеи читалки
 * отрабатывали бы поверх ресайза (колонка растёт И выделение ленты скачет).
 */
export function useKeyboardResize(
    axis: "x" | "y",
    getValue: () => number,
    min: number,
    max: () => number,
    onResize: (value: number) => void,
    onCommit: (value: number) => void
): (event: React.KeyboardEvent) => void {
    const timer = useRef<number | null>(null);

    useEffect(() => () => {
        if (timer.current !== null) {
            window.clearTimeout(timer.current);
        }
    }, []);

    return useCallback((event: React.KeyboardEvent) => {
        const decrease = axis === "x" ? "ArrowLeft" : "ArrowUp";
        const increase = axis === "x" ? "ArrowRight" : "ArrowDown";
        const current = getValue();
        let next: number;
        if (event.key === decrease) {
            next = current - KEY_STEP;
        } else if (event.key === increase) {
            next = current + KEY_STEP;
        } else if (event.key === "Home") {
            next = min;
        } else if (event.key === "End") {
            next = max();
        } else {
            return;
        }
        event.preventDefault();

        const value = clampResize(next, min, max);
        onResize(value);
        if (timer.current !== null) {
            window.clearTimeout(timer.current);
        }
        timer.current = window.setTimeout(() => {
            timer.current = null;
            onCommit(value);
        }, COMMIT_DEBOUNCE);
    }, [axis, getValue, min, max, onResize, onCommit]);
}
