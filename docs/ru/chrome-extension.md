# Расширение Chrome (rss-chrome)

**RssReader Companion** — расширение Manifest V3, которое следит за счётчиком
непрочитанных профиля RssReader и оповещает о появлении новых записей.

Расширение только читает: оно вызывает лишь `GET /rss/unread-count/{userId}`.
Фиды, записи и настройки на бэкенде оно никогда не изменяет.

## Возможности

- **Бейдж непрочитанных** на иконке в панели инструментов, обновляется при
  каждом опросе.
- **Звук уведомления**, когда счётчик непрочитанных растёт (опционально, 14
  встроенных звуков, регулировка громкости).
- **Desktop-уведомление** с числом новых записей (опционально).
- **Один клик открывает читалку**: действие панели инструментов фокусирует или
  создаёт вкладку с настроенным URL фронтенда.
- **Страница настроек** с параметрами подключения, выбором профиля, кнопкой
  ручной проверки «Проверить сейчас» и панелью состояния (время последней
  проверки, последний счётчик непрочитанных, последняя ошибка).

## Установка

1. Откройте `chrome://extensions`.
2. Включите **режим разработчика** (Developer mode, в правом верхнем углу).
3. Нажмите **Загрузить без упаковки** (Load unpacked) и выберите каталог
   `rss-chrome`.
4. Откройте настройки расширения (правый клик по иконке → Options, или ссылка
   «Options» на странице расширений) и заполните:

| Поле             | Значение                                                | По умолчанию         |
|------------------|----------------------------------------------------------|----------------------|
| Backend URL      | Базовый URL бэкенда, например `http://localhost:8080`   | пусто (обязательно задать) |
| Frontend URL     | URL, который открывает действие панели инструментов     | пусто (обязательно задать) |
| Profile          | Непрочитанные какого профиля отслеживать (берётся из `GET /user/find`) | нет |
| Poll interval    | Минуты между опросами (1–60)                            | 1                    |
| Sound            | Включить/выключить + файл звука + громкость (0–100)     | вкл., `beep.mp3`, 60 |
| Notifications    | Включить/выключить desktop-уведомления                  | вкл.                 |

URL бэкенда и фронтенда намеренно пусты по умолчанию: расширение не может угадать,
где запущен стек. Опрос остаётся в покое (бейдж очищен), пока не заданы URL
бэкенда и профиль.

## Как это работает

```
chrome.alarms ("rss-chrome:poll", every pollMinutes)
   │
   ▼
background service worker (src/background.js)
   │  GET {backendUrl}/rss/unread-count/{userId}
   │
   ├── unread grew since last poll?
   │     ├── play sound  → offscreen document (src/offscreen.html)
   │     └── notification (if enabled)
   │
   └── set badge = unread count
```

- Service worker MV3 не умеет проигрывать звук, поэтому звук делегируется
  **offscreen document** (`src/lib/offscreen.js`, `src/lib/sound.js`).
- Настройки живут в `chrome.storage.local` под ключом `settings`
  (`src/lib/settings.js`); каждое значение нормализуется при загрузке (URL
  валидируются, целые числа обрезаются до диапазона), поэтому отклонённый ввод
  никогда не выдаёт себя за сохранённую настройку.
- Страница настроек может вызвать немедленный опрос через сообщение
  `rss-chrome:poll-now`; ответ всегда включает свежие настройки, поэтому панель
  состояния показывает новое состояние бейджа и ошибки.
- При установке/запуске alarm синхронизируется с настроенным интервалом, и один
  опрос выполняется сразу.

## Раскладка исходников

```
rss-chrome/
├── manifest.json        # MV3 manifest (permissions: storage, alarms,
│                        #   notifications, offscreen, tabs)
├── icons/               # Toolbar and store icons
├── media/               # Notification sounds (mp3)
└── src/
    ├── background.js    # Service worker: alarms, polling, badge, messages
    ├── offscreen.html/js# Audio playback host
    ├── options.html/js/css # Options page
    └── lib/
        ├── settings.js  # Defaults, normalization, chrome.storage access
        ├── sound.js     # Sound requests to the offscreen document
        ├── offscreen.js # Offscreen document lifecycle
        ├── notify.js    # Desktop notifications + click handling
        └── tabs.js      # Focus-or-create tab logic
```

## Тесты

Юнит-тесты работают на встроенном тестовом раннере Node (браузер не нужен):

```bash
cd rss-chrome
npm test        # node --test test/
```

`test/mocks/chrome-mock.js` даёт минимальный мок `chrome` API, поэтому модули
тестируются в обычном Node. Покрываемые области: нормализация настроек,
переходы бейджа, поведение уведомлений, обработка вкладок.

## Совместимость

- Chrome 116+ (требование offscreen documents).
- Любой браузер на Chromium, принимающий MV3-расширения, загруженные без упаковки.