import {renderHook} from "@testing-library/react";
import {describe, expect, it, vi} from "vitest";
import {clampResize, resizeMax, useKeyboardResize} from "@/shared/lib/use-column-resize.ts";

describe("resizeMax", () => {
    /** Подменяет clientWidth/clientHeight: в jsdom раскладки нет, их нечем померить. */
    const withViewport = (clientWidth: number, clientHeight: number, run: () => void) => {
        const root = document.documentElement;
        Object.defineProperty(root, "clientWidth", {configurable: true, get: () => clientWidth});
        Object.defineProperty(root, "clientHeight", {configurable: true, get: () => clientHeight});
        try {
            run();
        } finally {
            Reflect.deleteProperty(root, "clientWidth");
            Reflect.deleteProperty(root, "clientHeight");
        }
    };

    it("reserves the minimum the rest of the layout needs", () => {
        // DEF-9: границей была ширина окна, и колонку можно было растянуть на весь
        // экран, вытеснив панель контента за правый край.
        withViewport(1000, 800, () => {
            expect(resizeMax("x")).toBe(1000);
            expect(resizeMax("x", 500)).toBe(500);
            expect(resizeMax("y", 200)).toBe(600);
        });
    });

    it("prefers the layout viewport over the window", () => {
        // innerWidth включает полосу прокрутки документа: в браузере она равна
        // clientWidth + ~15 px, и граница оказывалась больше места в макете.
        withViewport(800, 600, () => {
            expect(window.innerWidth).not.toBe(800);
            expect(resizeMax("x")).toBe(800);
            expect(resizeMax("y")).toBe(600);
        });
    });

    it("falls back to the window where there is no layout", () => {
        withViewport(0, 0, () => {
            expect(resizeMax("x")).toBe(window.innerWidth);
            expect(resizeMax("y")).toBe(window.innerHeight);
        });
    });

    it("never goes below zero on a window narrower than the reserved minimum", () => {
        withViewport(1000, 800, () => {
            expect(resizeMax("x", 2000)).toBe(0);
        });
    });
});

describe("clampResize", () => {
    it("keeps the value inside the bounds", () => {
        const max = () => 500;
        expect(clampResize(300, 100, max)).toBe(300);
        expect(clampResize(900, 100, max)).toBe(500);
        expect(clampResize(10, 100, max)).toBe(100);
    });

    it("prefers the minimum when the maximum is smaller than it", () => {
        // Узкое окно: максимум меньше минимума колонки. Схлопнуть колонку в 0 —
        // хуже, чем дать макету горизонтальный скролл.
        expect(clampResize(300, 160, () => 0)).toBe(160);
    });
});

describe("useKeyboardResize", () => {
    const key = (k: string) => ({key: k, preventDefault: vi.fn()}) as unknown as React.KeyboardEvent;

    it("steps, clamps and reserves the rest of the layout", () => {
        const onResize = vi.fn();
        const {result} = renderHook(() => useKeyboardResize("x", () => 376, 160, () => resizeMax("x", 500), onResize, vi.fn()));

        result.current(key("ArrowRight"));
        expect(onResize).toHaveBeenLastCalledWith(392);

        result.current(key("End"));
        expect(onResize).toHaveBeenLastCalledWith(resizeMax("x", 500));

        result.current(key("Home"));
        expect(onResize).toHaveBeenLastCalledWith(160);
    });

    it("calls preventDefault so the reader hotkeys do not fire on top of the resize", () => {
        // DEF-21: Home/End — и клавиши разделителя, и хоткеи ленты. Без preventDefault
        // глобальный обработчик окна перемещал бы выделение, пока колонка растёт.
        const event = key("End");
        const {result} = renderHook(() => useKeyboardResize("x", () => 376, 160, () => 900, vi.fn(), vi.fn()));
        result.current(event);
        expect(event.preventDefault).toHaveBeenCalled();
    });

    it("leaves unrelated keys alone", () => {
        const event = key("ArrowDown");
        const onResize = vi.fn();
        const {result} = renderHook(() => useKeyboardResize("x", () => 376, 160, () => 900, onResize, vi.fn()));
        result.current(event);
        expect(onResize).not.toHaveBeenCalled();
        expect(event.preventDefault).not.toHaveBeenCalled();
    });
});
