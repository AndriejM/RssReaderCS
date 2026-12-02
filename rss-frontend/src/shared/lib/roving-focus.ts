/**
 * Точка входа фокуса в список опций (DEF-53, DEF-60).
 *
 * Список с `role="listbox"` обязан быть ОДНОЙ Tab-остановкой: пока каждая строка —
 * кнопка с tabindex по умолчанию, обход колонки стоит 46…118 нажатий Tab, и панель
 * контента за ней недостижима (DEF-53). Поэтому нулевой tabIndex только у одной опции,
 * а внутри списка фокус переносят стрелки — сюда обращается обработчик клавиш.
 *
 * Перенос делается ПОСЛЕ рендера, а не прямо в обработчике: выбор unread-записи
 * инвалидирует запрос, колонка перестраивается, и фокус, поставленный в обработчике,
 * эта перестройка просто стёрла бы (DEF-60).
 */
export type RovingFocusResult = "focused" | "pending" | "cancelled";

/**
 * @param attribute имя data-атрибута с индексом опции (`data-rss-option-index`, …)
 * @returns `pending` — опции ещё нет в DOM, повторить на следующем рендере;
 *          `cancelled` — фокус ушёл в другой контрол (Tab, клик), обратно не тянем.
 */
export function applyRovingFocus(list: HTMLElement | null, attribute: string, index: number): RovingFocusResult {
    if (!list) {
        return "cancelled";
    }
    const active = document.activeElement as HTMLElement | null;
    if (active && active !== document.body && !list.contains(active)) {
        return "cancelled";
    }
    const option = list.querySelector<HTMLElement>(`[${attribute}="${index}"]`);
    if (!option) {
        return "pending";
    }
    if (option !== document.activeElement) {
        option.focus();
        option.scrollIntoView({block: "nearest"});
    }
    return "focused";
}
