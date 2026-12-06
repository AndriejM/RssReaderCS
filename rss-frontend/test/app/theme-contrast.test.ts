import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {describe, expect, it} from "vitest";

/**
 * DEF-56 (P2, S13-9): контраст палитры Tailwind v4 ниже норм WCAG.
 *
 * Тест держит инвариант на самих токенах, чтобы палитра не уехала обратно
 * молча: браузерный харнес (.e2e-fixtures/def56-contrast.js) меряет живые
 * узлы, но он не в воротах `vitest run`, а здесь падает любой прогон.
 *
 * Считается так же, как видит экран: oklch конвертируется в линейный sRGB,
 * из него — относительная яркость по формуле WCAG 2.1, из яркостей — контраст.
 * Пороги: 4.5:1 для текста (1.4.3) и 3:1 для нетекстовых границ — рамок полей,
 * разделителей панелей, кольца фокуса (1.4.11).
 */

/**
 * Тест читает сам файл токенов, а не собранную тему: `?raw` для CSS в vitest
 * заглушается (строка пустая), а `import.meta.url` в jsdom — не файтовый.
 */
const CSS = (() => {
    for (const candidate of ["src/app/index.css", "rss-frontend/src/app/index.css"]) {
        try {
            return readFileSync(resolve(process.cwd(), candidate), "utf8");
        } catch {
            /* пробуем следующий корень запуска */
        }
    }
    throw new Error("index.css не найден относительно " + process.cwd());
})();

/** Блок `:root` или `.dark` — только объявления `--имя: значение;` внутри него. */
function readBlock(selector: string): Record<string, string> {
    const start = CSS.indexOf(`${selector} {`);
    expect(start, `в index.css нет блока ${selector}`).toBeGreaterThanOrEqual(0);
    const body = CSS.slice(CSS.indexOf("{", start) + 1, CSS.indexOf("}", start));
    const vars: Record<string, string> = {};
    for (const match of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
        vars[match[1]] = match[2].trim();
    }
    return vars;
}

/** oklch(L C H) → относительная яркость WCAG. Ахроматические токены темы — C = 0. */
function oklchLuminance(value: string): number {
    const match = /oklch\(\s*([\d.]+)(?:%?)\s+([\d.]+)\s+([-\d.]+)(?:deg)?\s*\)/.exec(value);
    expect(match, `значение не oklch: ${value}`).not.toBeNull();
    const [, lString, cString, hString] = match as RegExpExecArray;
    const L = Number(lString);
    const C = Number(cString);
    const H = (Number(hString) * Math.PI) / 180;

    const a = C * Math.cos(H);
    const b = C * Math.sin(H);
    const lms = [
        L + 0.3963377774 * a + 0.2158037573 * b,
        L - 0.1055613458 * a - 0.0638541728 * b,
        L - 0.0894841775 * a - 1.291485548 * b,
    ].map((x) => x ** 3);
    const [l, m, s] = lms;
    const rgb = [
        4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ].map((x) => Math.min(1, Math.max(0, x)));

    // Матрица выше отдаёт уже ЛИНЕЙНЫЙ sRGB, поэтому поправка на гамму здесь
    // не нужна: WCAG считает яркость по линейным каналам.
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function contrast(foreground: string, background: string): number {
    const l1 = oklchLuminance(foreground);
    const l2 = oklchLuminance(background);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/**
 * Пары, которые меряет харнес на живых узлах. `min` — порог WCAG: 4.5 для
 * текста, 3 для границы. `--muted-foreground` на `--accent` — это meta
 * выбранной строки заголовков, на `--muted` — буква 9px-аватара фида.
 */
const PAIRS: Array<[name: string, foreground: string, background: string, min: number]> = [
    ["foreground на background", "--foreground", "--background", 4.5],
    ["muted-foreground на background", "--muted-foreground", "--background", 4.5],
    ["muted-foreground на muted (аватар фида)", "--muted-foreground", "--muted", 4.5],
    ["muted-foreground на accent (meta выбранной строки)", "--muted-foreground", "--accent", 4.5],
    ["accent-foreground на accent", "--accent-foreground", "--accent", 4.5],
    ["primary-foreground на primary", "--primary-foreground", "--primary", 4.5],
    ["card-foreground на card", "--card-foreground", "--card", 4.5],
    ["popover-foreground на popover", "--popover-foreground", "--popover", 4.5],
    ["border на background (границы панелей)", "--border", "--background", 3],
    ["border на muted (разделитель внутри строки)", "--border", "--muted", 3],
    ["input на background (рамки полей)", "--input", "--background", 3],
    ["ring на background (кольцо фокуса)", "--ring", "--background", 3],
    ["ring на popover (кольцо фокуса в поповере)", "--ring", "--popover", 3],
];

describe.each([["светлая", ":root"], ["тёмная", ".dark"]] as const)(
    "DEF-56: контраст токенов — %s тема",
    (_label, selector) => {
        const vars = readBlock(selector);

        it.each(PAIRS)("%s", (name, foreground, background, min) => {
            const ratio = contrast(vars[foreground], vars[background]);
            expect(ratio, `${name}: ${ratio.toFixed(2)}:1, нужно ≥ ${min}:1`).toBeGreaterThanOrEqual(min);
        });

        it("рамка поля не светлее границы панели", () => {
            // Разные токены, но рисуются рядом: если input станет заметно
            // бледнее border, поля снова сольются с фоном (исходный DEF-56).
            expect(oklchLuminance(vars["--input"])).toBeLessThanOrEqual(
                oklchLuminance(vars["--border"]) + 0.02
            );
        });
    }
);

describe("DEF-56: палитра остаётся различимой", () => {
    it("границы светлой темы темнее фона, тёмной — светлее", () => {
        const light = readBlock(":root");
        const dark = readBlock(".dark");
        expect(oklchLuminance(light["--border"])).toBeLessThan(oklchLuminance(light["--background"]));
        expect(oklchLuminance(dark["--border"])).toBeGreaterThan(oklchLuminance(dark["--background"]));
    });
});
