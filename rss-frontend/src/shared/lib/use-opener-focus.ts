import * as React from "react";

/**
 * DEF-48: возврат фокуса на открывающий контрол при закрытии диалога.
 *
 * Radix возвращает фокус только своему `<DialogTrigger>`, а все диалоги приложения
 * открываются управляемым `open` — кнопкой в шапке, хоткеем («?», «d»), строкой таблицы
 * или стором настроек. Триггера нет, поэтому после `Esc`, «Отмена» или клика по оверлею
 * фокус оставался в `<body>` (замер 02.12: 8 из 8 диалогов, out/def48-dialogs.json).
 * Для скринридера это потеря позиции: пользователь возвращается в начало документа.
 *
 * Открывающий элемент снимается в `onOpenAutoFocus`: FocusScope вызывает его при монтировании
 * контента до того, как перенести фокус на первый контрол диалога. Сам `DialogContent`
 * для этого не годится — Radix Root рендерит детей всегда, поэтому он живёт с первой строки
 * страницы, а не с момента открытия.
 *
 * Возврат выполняется в `onCloseAutoFocus` — Radix зовёт его при закрытии, уже сняв ловушку
 * фокуса. Если открывающего элемента больше нет в DOM (строка таблицы удалилась вместе
 * с подтверждением), ничего не делается — поведение как до правки, хуже не становится.
 */
export function useOpenerFocusRestore(
    handlers?: {
        onOpenAutoFocus?: (event: Event) => void;
        onCloseAutoFocus?: (event: Event) => void;
    },
): { onOpenAutoFocus: (event: Event) => void; onCloseAutoFocus: (event: Event) => void } {
    const openerRef = React.useRef<HTMLElement | null>(null);

    return {
        onOpenAutoFocus: (event) => {
            handlers?.onOpenAutoFocus?.(event);
            const active = document.activeElement;
            openerRef.current =
                active instanceof HTMLElement && active !== document.body ? active : null;
        },
        onCloseAutoFocus: (event) => {
            handlers?.onCloseAutoFocus?.(event);
            if (event.defaultPrevented) {
                return;
            }
            const opener = openerRef.current;
            if (opener?.isConnected) {
                opener.focus();
                // Radix сам восстанавливает фокус на элемент, активный на момент монтирования
                // FocusScope (`focus(previouslyFocusedElement ?? body)`), и на управляемых
                // диалогах это <body>. preventDefault пропускает его попытку.
                event.preventDefault();
            }
        },
    };
}
