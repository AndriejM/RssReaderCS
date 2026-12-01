import {useCallback, useEffect, useRef} from "react";

/** Шаг клавиатурного изменения колонки, px. */
const KEY_STEP = 16;
/** Пауза перед сохранением клавиатурного размера: иначе удержание стрелки отдаёт
 *  по PUT /user-config/{id}/settings на каждое нажатие. */
const COMMIT_DEBOUNCE = 300;

/**
 * Верхняя граница размера. Drag и без того упирается в край окна, так что это
 * не новое ограничение, а то, что нужно для aria-valuemax: без него valuenow
 * попадает в диапазон 0…100 и скринригер читает бессмыслицу.
 */
export function resizeMax(axis: "x" | "y"): number {
    return axis === "x" ? window.innerWidth : window.innerHeight;
}

export function clampResize(value: number, min: number, axis: "x" | "y"): number {
    return Math.min(resizeMax(axis), Math.max(min, value));
}

export function useDragWidth(
    getWidth: () => number,
    minWidth: number,
    onResize: (width: number) => void,
    onCommit: (width: number) => void
): (event: React.PointerEvent) => void {
    const drag = useRef({startX: 0, startWidth: 0});

    return useCallback((event: React.PointerEvent) => {
        event.preventDefault();
        drag.current = {startX: event.clientX, startWidth: getWidth()};

        const clamp = (clientX: number) =>
            clampResize(drag.current.startWidth + (clientX - drag.current.startX), minWidth, "x");

        const onMove = (moveEvent: PointerEvent) => onResize(clamp(moveEvent.clientX));
        const onUp = (upEvent: PointerEvent) => {
            document.removeEventListener("pointermove", onMove);
            document.removeEventListener("pointerup", onUp);
            onCommit(clamp(upEvent.clientX));
        };

        document.addEventListener("pointermove", onMove);
        document.addEventListener("pointerup", onUp);
    }, [getWidth, minWidth, onResize, onCommit]);
}

export function useDragHeight(
    getHeight: () => number,
    minHeight: number,
    onResize: (height: number) => void,
    onCommit: (height: number) => void
): (event: React.PointerEvent) => void {
    const drag = useRef({startY: 0, startHeight: 0});

    return useCallback((event: React.PointerEvent) => {
        event.preventDefault();
        drag.current = {startY: event.clientY, startHeight: getHeight()};

        const clamp = (clientY: number) =>
            clampResize(drag.current.startHeight + (clientY - drag.current.startY), minHeight, "y");

        const onMove = (moveEvent: PointerEvent) => onResize(clamp(moveEvent.clientY));
        const onUp = (upEvent: PointerEvent) => {
            document.removeEventListener("pointermove", onMove);
            document.removeEventListener("pointerup", onUp);
            onCommit(clamp(upEvent.clientY));
        };

        document.addEventListener("pointermove", onMove);
        document.addEventListener("pointerup", onUp);
    }, [getHeight, minHeight, onResize, onCommit]);
}

/**
 * Клавиатурное управление разделителем (DEF-6, DEF-50).
 *
 * role="separator" без tabindex и без aria-value* — это невидимый для клавиатуры
 * декор: он недоступен ни Tab'ом, ни стрелками. Здесь разделитель становится
 * полноценным splitter'ом по ARIA APG: стрелки по своей оси меняют размер,
 * Home/End сбрасывают в минимум/максимум, значение сразу уходит в onResize
 * (колонка едет на глазах), а в onCommit (PUT настроек) — после паузы.
 */
export function useKeyboardResize(
    axis: "x" | "y",
    getValue: () => number,
    min: number,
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
            next = resizeMax(axis);
        } else {
            return;
        }
        event.preventDefault();

        const value = clampResize(next, min, axis);
        onResize(value);
        if (timer.current !== null) {
            window.clearTimeout(timer.current);
        }
        timer.current = window.setTimeout(() => {
            timer.current = null;
            onCommit(value);
        }, COMMIT_DEBOUNCE);
    }, [axis, getValue, min, onResize, onCommit]);
}
