/* THE DASHBOARD AND THE ALERTS of live messages, for whoever runs Grafana: `bun scripts/realtime-dashboard.ts <folder>` writes
   `realtime.json` and `realtime-alerts.json`. The files live in the repository of the monitoring, this one makes them: the names of the metrics are
   ours, and a test holds the queries to them (test/realtime/metrics-dashboard.test.ts).

   Two gates: a counter is `sum`, whichever gate it came to, and what both read from Centrifugo is one number, `max by (portal)`. Queries are
   MetricsQL (VictoriaMetrics). What tabs say comes with their passes, once in nine minutes, so its window is twenty. */

const SOURCE = { type: 'prometheus', uid: 'victoriametrics' }
const OURS = 'job="realtime"'
const PORTAL = `${OURS}, portal=~"$portal"`
/* For the pod's own numbers and for those of tabs. */
const POD = '5m'
const TAB = '20m'

const labelsOf = (more: string): string => (more ? `${PORTAL}, ${more}` : PORTAL)
const rate = (name: string, { more = '', by = '', over = POD } = {}): string =>
  `sum${by && ` by (${by})`} (rate(realtime_${name}{${labelsOf(more)}}[${over}]))`
const quantile = (part: number, name: string, more: string, over: string): string =>
  `histogram_quantile(${String(part)}, ${rate(`${name}_seconds_bucket`, { more, by: 'le', over })})`
/** For what happens rarely. A counter that has never been there comes with its first value, and `rate` does not see that one. */
const perMinute = (name: string, { more = '', over = POD } = {}): string =>
  `sum(increase_pure(realtime_${name}{${labelsOf(more)}}[${over}])) / ${over.slice(0, -1)}`
/** Zero instead of a gap: nothing has gone wrong yet. */
const orZero = (query: string): string => `(${query}) or vector(0)`

const behindFor = (part: number): string =>
  `histogram_quantile(${String(part)}, sum by (le) (increase_pure(realtime_behind_seconds_bucket{${PORTAL}}[1h])))`

const SOCKETS = `sum(max by (portal) (realtime_gate_sockets{${PORTAL}}))`
const OWN_TIME = rate('tab_seconds_total', { more: 'state=~"visible|hidden"', over: TAB })
const partOfTabs = (state: string): string =>
  `${SOCKETS} * ((${rate('tab_seconds_total', { more: `state="${state}"`, over: TAB })}) or vector(0)) / (${OWN_TIME})`
const TABS = `${SOCKETS} * (1 + ((${rate('tab_seconds_total', { more: 'state="asleep"', over: TAB })}) or vector(0)) / (${OWN_TIME})) or ${SOCKETS}`
const OLD_PART = `(${orZero(rate('tab_old_seconds_total', { over: TAB }))}) / ${rate('tab_seconds_total', { more: 'state="visible"', over: TAB })}`
const linePart = (line: 'usual' | 'dear', by = ''): string =>
  `${rate('line_busy_seconds_total', { more: `line="${line}"`, by })} / ${rate('line_place_seconds_total', { more: `line="${line}"`, by })}`
/* The sessions of many are read together too, and that is no answer to a read. */
const RUNS = 'route!="sessions"'
const GAIN = `${rate('reads_total')} / ${rate('runs_total', { more: RUNS })}`
const hourly = (name: string, more = ''): string =>
  `sum by (portal, route) (increase_pure(realtime_${name}{${labelsOf(more)}}[1h]))`
const mean = (name: string, more = ''): string =>
  `${rate(`${name}_sum`, { more, over: POD })} / ${rate(`${name}_count`, { more, over: POD })}`

type Step = readonly [
  from: number | null,
  color: 'green' | 'yellow' | 'orange' | 'red' | 'blue' | 'text' | 'transparent',
]
interface Panel {
  type: 'stat' | 'timeseries' | 'table' | 'state-timeline'
  title: string
  description: string
  queries: readonly (readonly [query: string, legend?: string])[]
  unit?: string
  decimals?: number
  steps?: readonly Step[]
  isStacked?: boolean
  /** Of 24. */
  width?: number
  height?: number
  max?: number
  /** Of a table: what its columns are called, and their units. */
  columns?: readonly (readonly [title: string, unit: string])[]
  states?: Readonly<Record<string, readonly [text: string, color: string]>>
}
interface Row {
  title: string
  panels: readonly Panel[]
}

/** Lines of the closed words of a label, each with its Russian name: Grafana is read by people. */
const named = (query: (more: string) => string, label: string, words: Readonly<Record<string, string>>) =>
  Object.entries(words).map(([word, title]) => [orZero(query(`${label}="${word}"`)), title] as const)

export const ROWS: readonly Row[] = [
  {
    title: 'Вся картина',
    panels: [
      {
        type: 'stat',
        title: 'Вкладок открыто',
        description:
          'Все открытые вкладки порталов: и те, что держат соединение, и скрытые без него. Соединения считает сервер, долю спящих вкладок считают соседние вкладки того же браузера. Доля опаздывает до 10 минут.',
        queries: [[TABS]],
        decimals: 0,
        steps: [[null, 'blue']],
      },
      {
        type: 'stat',
        title: 'Людей на порталах',
        description: 'Сколько разных людей держат открытой хотя бы одну вкладку. Заходы «войти как» не в счёт.',
        queries: [[`sum(max by (portal) (realtime_gate_people{${PORTAL}}))`]],
        decimals: 0,
        steps: [[null, 'blue']],
      },
      {
        type: 'stat',
        title: 'Доставлено в секунду',
        description:
          'Сообщений ко вкладкам. Одно на 1 500 вкладок это 1 500 доставленных. Один узел свободно раздаёт около 100 тысяч в секунду, жёлтым отмечена пятая часть.',
        queries: [[orZero(rate('gate_delivered_total'))]],
        decimals: 1,
        steps: [
          [null, 'green'],
          [20_000, 'yellow'],
          [60_000, 'red'],
        ],
      },
      {
        type: 'stat',
        title: 'Изменение видно через',
        description:
          'Половина изменений быстрее этого: от записи в базу до чужого экрана, вместе с чтением и отрисовкой. Цель: до 0,5 секунды. Тяжёлый запрос перечитывается реже: отчёт, который считается секунду, обновляется раз в 4 секунды, это задумано.',
        queries: [[quantile(0.5, 'fresh', 'stage="screen"', TAB)]],
        unit: 's',
        decimals: 1,
        steps: [
          [null, 'green'],
          [1.5, 'yellow'],
          [5, 'red'],
        ],
      },
      {
        type: 'stat',
        title: 'Время старых экранов',
        description:
          'Какую часть времени видимая вкладка показывала то, что уже изменилось и ещё не перечитано. Чем меньше, тем живее порталы.',
        queries: [[OLD_PART]],
        unit: 'percentunit',
        decimals: 1,
        steps: [
          [null, 'green'],
          [0.05, 'yellow'],
          [0.2, 'red'],
        ],
      },
      {
        type: 'stat',
        title: 'Ответов за один запрос',
        description:
          'Скольким вкладкам хватило одного запроса к базе. Кто спрашивает одно и то же, ждёт общего ответа: чем больше число, тем больше работы сбережено. Единица: каждый считает сам для себя.',
        queries: [[GAIN]],
        decimals: 1,
        steps: [[null, 'blue']],
      },
      {
        type: 'stat',
        title: 'Занято мест в очереди',
        description:
          'Запросы из-за сообщений идут на сервере по три сразу, остальные ждут, чтобы не мешать кликам. Здесь видно, какая часть мест занята. Ближе к 100 % экраны начинают отставать.',
        queries: [[linePart('usual')]],
        unit: 'percentunit',
        decimals: 0,
        steps: [
          [null, 'green'],
          [0.5, 'yellow'],
          [0.8, 'red'],
        ],
      },
      {
        type: 'stat',
        title: 'Потеряно за час',
        description:
          'Сообщения, которые не записались с первого раза, и вызовы порталов без ответа. Портал повторяет их сам, а что не вышло и так, заменяет просьбой перечитать экран: данные не пропадают.',
        queries: [
          [
            `((sum(increase_pure(realtime_gate_lost_total{${PORTAL}}[1h]))) or vector(0)) + ((sum(increase_pure(realtime_calls_lost_total{${PORTAL}, why!="full"}[1h]))) or vector(0))`,
          ],
        ],
        decimals: 0,
        steps: [
          [null, 'green'],
          [1, 'yellow'],
          [100, 'red'],
        ],
      },
    ],
  },
  {
    title: 'Сколько вкладок и людей',
    panels: [
      {
        type: 'timeseries',
        title: 'Вкладки, соединения, люди',
        description: 'Вкладок больше, чем соединений: скрытая вкладка может обходиться без него.',
        queries: [
          [TABS, 'вкладки'],
          [SOCKETS, 'соединения'],
          [`sum(max by (portal) (realtime_gate_people{${PORTAL}}))`, 'люди'],
        ],
      },
      {
        type: 'timeseries',
        title: 'Соединения по порталам',
        description: 'Открытые соединения вкладок каждого портала, по списку самого сервера живых сообщений.',
        queries: [[`max by (portal) (realtime_gate_sockets{${PORTAL}})`, '{{portal}}']],
        isStacked: true,
      },
      {
        type: 'timeseries',
        title: 'На сколько вкладок смотрят',
        description:
          'Видимые перечитывают экран сразу, скрытые только помечают данные старыми. Спящие стоят без соединения. Замороженные браузером не отвечают соседям и сюда не попадают.',
        queries: [
          [partOfTabs('visible'), 'видимые'],
          [partOfTabs('hidden'), 'скрытые'],
          [partOfTabs('asleep'), 'спящие, без соединения'],
        ],
        isStacked: true,
      },
      {
        type: 'timeseries',
        title: 'Соединения на каждом узле',
        description:
          'Узел принимает не больше 5 000 соединений. Каждый должен вмещать всех один: когда второй перезапускается, все приходят к первому.',
        queries: [[`sum by (pod) (centrifugo_client_connections_inflight{${OURS}})`, '{{pod}}']],
        steps: [
          [null, 'green'],
          [4000, 'yellow'],
          [5000, 'red'],
        ],
      },
      {
        type: 'timeseries',
        title: 'Входной сервер: соединения',
        description:
          'Через входной сервер идут и страницы всех сайтов, и живые соединения. Спокойно ему примерно до 4 000 вместе (черта).',
        queries: [
          ['sum(envoy_listener_downstream_cx_active{job="edge-envoy"})', 'все'],
          ['sum(envoy_http_downstream_cx_upgrades_active{job="edge-envoy"})', 'из них живые'],
        ],
        steps: [
          [null, 'green'],
          [4000, 'red'],
        ],
      },
      {
        type: 'timeseries',
        title: 'Входной сервер: память',
        description: 'Сколько отведённой памяти занято. Выше 80 % он начинает отказывать новым соединениям.',
        queries: [['max(envoy_overload_envoy_resource_monitors_fixed_heap_pressure)', 'занято']],
        unit: 'percent',
        max: 100,
        steps: [
          [null, 'green'],
          [80, 'red'],
        ],
      },
    ],
  },
  {
    title: 'Что отправляем',
    panels: [
      {
        type: 'timeseries',
        title: 'Написано и доставлено, в секунду',
        description:
          'Написано: сообщения порталов, по одному на круг людей. Доставлено: сколько вкладок их получили. Пик: самая тяжёлая секунда последней минуты, всплески короче опроса видны только так; по двум серверам он сложен, на деле не больше.',
        queries: [
          [rate('gate_published_total'), 'написано'],
          [rate('gate_delivered_total'), 'доставлено'],
          [`sum(realtime_gate_delivered_peak{${PORTAL}})`, 'пик за минуту'],
        ],
      },
      {
        type: 'timeseries',
        title: 'Трафик живых сообщений',
        description: 'Байты сообщений ко всем вкладкам, без шифрования и проверок связи.',
        queries: [[rate('gate_delivered_bytes_total', { by: 'portal' }), '{{portal}}']],
        unit: 'Bps',
        isStacked: true,
      },
      {
        type: 'timeseries',
        title: 'Кому: доставлено по кругам, в секунду',
        description:
          'Всем, группе, одному человеку, одному входу или открытой записи. Чем больше доля «всем», тем дороже каждое изменение.',
        queries: named((more) => rate('gate_delivered_total', { more }), 'kind', {
          all: 'всем',
          group: 'группе',
          user: 'человеку',
          session: 'одному входу',
          item: 'открытой записи',
          stream: 'ответы моделей',
        }),
        isStacked: true,
      },
      {
        type: 'timeseries',
        title: 'Какая таблица шумит, доставлено в секунду',
        description:
          'Десять таблиц и тем, о которых вкладки слышат чаще всего. @resync: просьба перечитать весь экран.',
        queries: [[`topk(10, ${rate('gate_delivered_total', { by: 'topic' })})`, '{{topic}}']],
        isStacked: true,
      },
      {
        type: 'timeseries',
        title: 'Сказано всем, потому что неизвестно кому, в час',
        description:
          'Таблица изменилась, а чьи это строки, сервер не понял, и перечитывает весь портал. Много строк: кто-то пишет пачками. Ошибка портала: его правило кругов упало. Другая версия: бывает в минуты выкатки. Без строк: таблицу очистили целиком. Не хватило места: изменений больше, чем сервер вмещает. Строка без владельца: её родителя нет или он не указан.',
        queries: [
          [orZero(`sum(increase_pure(realtime_told_everybody_total{${PORTAL}}[1h]))`), 'всего'],
          ...(
            [
              ['many', 'много строк'],
              ['circles', 'ошибка портала'],
              ['column', 'другая версия'],
              ['any', 'без строк'],
              ['full', 'не хватило места'],
              ['owner', 'строка без владельца'],
            ] as const
          ).map(
            ([reason, title]) =>
              [
                `sum by (table) (increase_pure(realtime_told_everybody_total{${labelsOf(`reason="${reason}"`)}}[1h]))`,
                `{{table}}: ${title}`,
              ] as const,
          ),
        ],
        width: 24,
      },
      {
        type: 'table',
        title: 'Таблицы и темы за час',
        description: 'Сколько написано, скольким вкладкам доставлено и сколько это байт. Сверху самые дорогие.',
        queries: (['delivered_bytes', 'delivered', 'published'] as const).map((name) => [
          `sum by (portal, topic) (increase_pure(realtime_gate_${name}_total{${PORTAL}}[1h]))`,
        ]),
        columns: [
          ['Байты', 'bytes'],
          ['Доставлено', 'short'],
          ['Написано', 'short'],
        ],
      },
      {
        type: 'timeseries',
        title: 'Что вкладка сделала с сообщением, в секунду',
        description:
          'Перечитала: вызвало чтение. Слито: чтение уже ждало, второе не понадобилось. Мимо: на экране нет ничего из этой таблицы. Данные: сообщение принесло всё с собой, уведомление или счётчик.',
        queries: named((more) => rate('marks_total', { more, over: TAB }), 'outcome', {
          read: 'перечитала',
          merged: 'слито',
          pushed: 'прислано',
          idle: 'мимо',
          applied: 'данные',
        }),
        isStacked: true,
      },
      {
        type: 'timeseries',
        title: 'Слито ещё на сервере, в секунду',
        description:
          'Изменения в базе порталов и сколько раз о них рассказано: частые изменения одной таблицы складываются в один рассказ. Чем дальше линии друг от друга, тем больше лишнего не отправлено.',
        queries: [
          [rate('changes_total'), 'изменения в базе'],
          [rate('fresh_seconds_count', { more: 'stage="told"' }), 'рассказы о них'],
        ],
      },
    ],
  },
  {
    title: 'Насколько свежо',
    panels: [
      {
        type: 'timeseries',
        title: 'От записи до чужого экрана',
        description:
          'Половина изменений быстрее нижней линии, 99 из 100 быстрее верхней. Цель: 0,5 и 1,5 секунды (черта). Замеряется одно сообщение портала в 10 секунд, только на видимых вкладках и не у того, кто изменил сам.',
        queries: [
          [quantile(0.5, 'fresh', 'stage="screen"', TAB), 'половина'],
          [quantile(0.95, 'fresh', 'stage="screen"', TAB), '95 из 100'],
          [quantile(0.99, 'fresh', 'stage="screen"', TAB), '99 из 100'],
        ],
        unit: 's',
        steps: [
          [null, 'green'],
          [1.5, 'yellow'],
        ],
      },
      {
        type: 'timeseries',
        title: 'Где уходит время, половина изменений',
        description:
          'Всё от записи в базу. Сервер сообщил, вкладка услышала, новое на экране. Большой разрыв между первым и вторым: сеть. Между вторым и третьим: ожидание общего ответа, само чтение и отрисовка.',
        queries: [
          [quantile(0.5, 'fresh', 'stage="told"', POD), 'сервер сообщил'],
          [quantile(0.5, 'fresh', 'stage="heard"', TAB), 'вкладка услышала'],
          [quantile(0.5, 'fresh', 'stage="screen"', TAB), 'на экране'],
        ],
        unit: 's',
      },
      {
        type: 'timeseries',
        title: 'Где уходит время, худшие 5 из 100',
        description: 'То же для самых медленных: слабая связь, медленный компьютер, тяжёлый отчёт.',
        queries: [
          [quantile(0.95, 'fresh', 'stage="told"', POD), 'сервер сообщил'],
          [quantile(0.95, 'fresh', 'stage="heard"', TAB), 'вкладка услышала'],
          [quantile(0.95, 'fresh', 'stage="screen"', TAB), 'на экране'],
        ],
        unit: 's',
      },
      {
        type: 'timeseries',
        title: 'Экран старый, и вкладка это знает',
        description: 'Доля времени видимых вкладок, когда изменение уже известно, а новое ещё не прочитано.',
        queries: [[OLD_PART, 'доля времени']],
        unit: 'percentunit',
        steps: [
          [null, 'green'],
          [0.05, 'yellow'],
          [0.2, 'red'],
        ],
      },
      {
        type: 'timeseries',
        title: 'Сколько длится «данные на 14:02»',
        description:
          'Пометку вкладка показывает, когда потеряла связь или не может дочитать пропущенное дольше 3 секунд. Обычно причина в сети человека или во сне компьютера.',
        queries: [
          [behindFor(0.5), 'половина'],
          [behindFor(0.95), '95 из 100'],
        ],
        unit: 's',
      },
      {
        type: 'timeseries',
        title: 'Сколько раз вкладки отставали, в час',
        description: 'Сколько раз за час вкладки показывали эту пометку.',
        queries: [[orZero(`sum(increase_pure(realtime_behind_seconds_count{${PORTAL}}[1h]))`), 'раз']],
      },
    ],
  },
  {
    title: 'Чего это стоит',
    panels: [
      {
        type: 'timeseries',
        title: 'Ответы вкладкам и запросы к базе, в секунду',
        description:
          'Чтения, вызванные сообщениями, и сколько раз ради них считали на самом деле. Расстояние между линиями и есть выигрыш общего ответа.',
        queries: [
          [rate('reads_total'), 'ответы вкладкам'],
          [rate('runs_total', { more: RUNS }), 'запросы к базе'],
        ],
      },
      {
        type: 'timeseries',
        title: 'Перечитывания по адресам, в секунду',
        description: 'Чтения, вызванные сообщениями, а не людьми. Десять самых частых адресов.',
        queries: [[`topk(10, ${rate('reads_total', { by: 'route' })})`, '{{route}}']],
        isStacked: true,
      },
      {
        type: 'table',
        title: 'Цена адресов за час',
        description:
          'Сколько раз адрес перечитан, сколько ответов дал один запрос, какая доля чтений не принесла нового, сколько длится один запрос и сколько из него база. Внимания просят частые, где один запрос даёт один ответ, и те, что почти всегда впустую: у них слишком широкий круг людей или список таблиц.',
        queries: [
          [hourly('reads_total')],
          [`${hourly('reads_total')} / ${hourly('runs_total', RUNS)}`],
          [
            `(${hourly('reads_total', 'brought="same"')} or 0 * ${hourly('reads_total', 'brought=~"same|new"')}) / ${hourly('reads_total', 'brought=~"same|new"')}`,
          ],
          [`${hourly('run_seconds_total', RUNS)} / ${hourly('runs_total', RUNS)}`],
          [`${hourly('run_database_seconds_total', RUNS)} / ${hourly('runs_total', RUNS)}`],
        ],
        columns: [
          ['Чтений', 'short'],
          ['Ответов за запрос', 'short'],
          ['Впустую', 'percentunit'],
          ['Один запрос', 's'],
          ['Из него база', 's'],
        ],
      },
      {
        type: 'timeseries',
        title: 'Сколько соединений базы они занимают',
        description:
          'В среднем, все порталы и поды вместе, с ожиданием свободного соединения. sessions: проверка входа, сразу у многих. У пода десять соединений; больше четырёх на под очереди не дадут.',
        queries: [[`topk(10, ${rate('run_database_seconds_total', { by: 'route' })})`, '{{route}}']],
        isStacked: true,
        decimals: 2,
      },
      {
        type: 'timeseries',
        title: 'Очередь запросов: занято мест',
        description:
          'Обычных запросов идёт три сразу, для тех, что дольше 0,2 секунды, есть одно своё место. Черта на 80 %: дальше запросы копятся. Тяжёлая очередь бывает полной и в здоровом портале.',
        queries: [
          [linePart('usual', 'portal'), '{{portal}}'],
          [linePart('dear', 'portal'), '{{portal}}, тяжёлые'],
        ],
        unit: 'percentunit',
        max: 1,
        steps: [
          [null, 'green'],
          [0.8, 'red'],
        ],
      },
      {
        type: 'timeseries',
        title: 'Сколько ждут ответа',
        description:
          'Общего ответа: от вопроса вкладки до начала запроса, который ей ответит. Он всегда начинается после вопроса, поэтому не бывает старым. Место: сколько запрос стоял в очереди.',
        queries: [
          [quantile(0.5, 'line_wait', 'line="run"', POD), 'общего ответа, половина'],
          [quantile(0.95, 'line_wait', 'line="run"', POD), 'общего ответа, 95 из 100'],
          [quantile(0.95, 'line_wait', 'line="usual"', POD), 'места, 95 из 100'],
          [quantile(0.95, 'line_wait', 'line="dear"', POD), 'места для тяжёлых, 95 из 100'],
        ],
        unit: 's',
      },
      {
        type: 'timeseries',
        title: 'Как отвечено живым запросам, в секунду',
        description:
          'Не изменилось: пустой ответ. Разница: только изменённые строки. Целиком: вкладка спрашивает впервые, или разница не короче. Под не знал: прежний ответ этой вкладки он не помнит, после выкатки или от другого пода. Вкладка ушла раньше, чем подошла очередь. Клики людей тоже здесь.',
        queries: named((more) => rate('answers_total', { more }), 'how', {
          same: 'не изменилось',
          difference: 'разница',
          whole: 'целиком',
          forgotten: 'целиком, под не знал',
          gone: 'вкладка ушла',
        }),
        isStacked: true,
      },
      {
        type: 'timeseries',
        title: 'Ответы: отправлено и сбережено, знаков в секунду',
        description: 'Знаки ответов до сжатия. Сбережено то, что у вкладки уже было и поэтому не отправлено.',
        queries: named((more) => rate('answer_length_total', { more }), 'part', {
          sent: 'отправлено',
          spared: 'сбережено',
        }),
        isStacked: true,
      },
      {
        type: 'timeseries',
        title: 'Журнал изменений: отстаёт ли чтение',
        description:
          'Возраст самого старого изменения, о котором ещё не сообщили. Обычно доли секунды. Растёт, когда сервер живых сообщений молчит.',
        queries: [
          [quantile(0.5, 'log_behind', '', POD), 'половина'],
          [quantile(0.99, 'log_behind', '', POD), '99 из 100'],
        ],
        unit: 's',
        steps: [
          [null, 'green'],
          [10, 'red'],
        ],
      },
      {
        type: 'timeseries',
        title: 'Журнал изменений: размер',
        description: 'Место в базе портала вместе с индексом. Журнал чистится сам каждые 10 минут.',
        queries: [
          [`${rate('log_bytes_sum', { by: 'portal' })} / ${rate('log_bytes_count', { by: 'portal' })}`, '{{portal}}'],
        ],
        unit: 'bytes',
      },
      {
        type: 'timeseries',
        title: 'Журнал изменений: возраст',
        description: 'Самая старая запись. Обычно не старше 20 минут; больше часа: чистка не работает.',
        queries: [
          [
            `${rate('log_age_seconds_sum', { by: 'portal' })} / ${rate('log_age_seconds_count', { by: 'portal' })}`,
            '{{portal}}',
          ],
        ],
        unit: 's',
        steps: [
          [null, 'green'],
          [3600, 'red'],
        ],
      },
      {
        type: 'timeseries',
        title: 'Кто держит старые строки базы',
        description:
          'Сколько открыта самая старая транзакция на сервере базы и чья она: этого портала, соседней базы или копии сервера. Пока она открыта, Postgres не убирает старые строки ни у кого.',
        queries: [
          [orZero(mean('log_horizon_seconds', 'holder="own"')), 'этот портал'],
          [orZero(mean('log_horizon_seconds', 'holder="neighbour"')), 'соседняя база'],
          [orZero(mean('log_horizon_seconds', 'holder="replica"')), 'копия сервера'],
        ],
        unit: 's',
        steps: [
          [null, 'green'],
          [3600, 'red'],
        ],
      },
      {
        type: 'timeseries',
        title: 'Память Valkey',
        description:
          'Вся память общего хранилища (предел 512 МиБ на всех, из них 128 для живых сообщений) и то, что держат последние пять минут сообщений и десять минут ответов моделей, по счёту наших серверов.',
        queries: [
          ['max(redis_memory_used_bytes{job="redis"})', 'всё хранилище'],
          [`sum(realtime_gate_kept_bytes{${PORTAL}})`, 'живые сообщения'],
          [`sum(realtime_gate_streams_bytes{${PORTAL}})`, 'ответы моделей'],
        ],
        unit: 'bytes',
        steps: [
          [null, 'green'],
          [134_217_728, 'yellow'],
          [536_870_912, 'red'],
        ],
      },
    ],
  },
  {
    title: 'Что идёт не так',
    panels: [
      {
        type: 'state-timeline',
        title: 'Работает ли сервер живых сообщений',
        description:
          'Выполняет ли он вызовы, по каждому нашему серверу перед ним. Без него порталы работают, но не обновляются сами.',
        queries: [[`realtime_gate_centrifugo_up{${OURS}}`, '{{pod}}']],
        states: { 1: ['работает', 'green'], 0: ['не отвечает', 'red'] },
        height: 5,
      },
      {
        type: 'timeseries',
        title: 'Потеряно, в минуту',
        description:
          'Не записано: сервер живых сообщений не подтвердил с первого раза. Не ответили: портал не дождался. Не пустили: ключ портала не подходит. Отказано: ошибка в самом портале. Не хватило места: это не потеря, вместо точных отметок сказано всем.',
        queries: [
          [orZero(perMinute('gate_lost_total')), 'не записано'],
          [orZero(perMinute('calls_lost_total', { more: 'why="silent"' })), 'не ответили'],
          [orZero(perMinute('calls_lost_total', { more: 'why="barred"' })), 'не пустили'],
          [orZero(perMinute('calls_lost_total', { more: 'why="refused"' })), 'отказано'],
          [orZero(perMinute('calls_lost_total', { more: 'why="full"' })), 'не хватило места'],
        ],
      },
      {
        type: 'timeseries',
        title: 'Просьбы перечитать весь экран, в час',
        description:
          'Почему сервер просит всех прочитать всё заново: возвращает долг после молчания, журнал не читали больше 10 минут, база переехала на запасной сервер, база подменена копией, у Centrifugo пропадал Valkey.',
        queries: named((more) => `sum(increase_pure(realtime_resyncs_total{${labelsOf(more)}}[1h]))`, 'reason', {
          debt: 'долг после молчания',
          late: 'журнал не читали',
          moved: 'запасной сервер базы',
          foreign: 'копия базы',
          engine: 'пропадал Valkey',
        }),
      },
      {
        type: 'timeseries',
        title: 'Под сбросил свою память, в час',
        description:
          'Под держит в памяти строки, которые нужны всем. Перед запросом живой страницы он проверяет, что они не устарели; если база не ответила за секунду, он забывает их и читает заново. Больше нуля значит, что база медлит.',
        queries: [[orZero(`sum(increase_pure(realtime_memory_drops_total{${PORTAL}}[1h]))`), 'запросов со сбросом']],
      },
      {
        type: 'timeseries',
        title: 'Вкладки перечитали весь экран, в час',
        description:
          'По просьбе сервера; после долгого отсутствия, когда история уже стёрта; из-за изменения между первым чтением и соединением.',
        queries: named((more) => `sum(increase_pure(realtime_losses_total{${labelsOf(more)}}[1h]))`, 'reason', {
          told: 'по просьбе сервера',
          history: 'слишком долго не было',
          start: 'изменилось при открытии',
        }),
        isStacked: true,
      },
      {
        type: 'timeseries',
        title: 'Почему соединялись заново, в минуту',
        description:
          'Обрыв сети; тишина вместо ответа; человек вернулся к вкладке; выкатка сервера; сменились права. Первые соединения новых вкладок не в счёт.',
        queries: named((more) => perMinute('connects_total', { more, over: TAB }), 'reason', {
          network: 'обрыв сети',
          silence: 'тишина',
          return: 'возвращение к вкладке',
          rollout: 'выкатка сервера',
          rights: 'сменились права',
          server: 'другое слово сервера',
        }),
        isStacked: true,
      },
      {
        type: 'timeseries',
        title: 'Каким путём соединены сейчас',
        description:
          'WebSocket обычный путь. Запасные пути включаются там, где сеть его не пропускает: каждое сообщение им обходится дороже.',
        queries: [
          [orZero(`sum(centrifugo_client_connections_inflight{${OURS}, transport="websocket"})`), 'WebSocket'],
          [orZero(`sum(centrifugo_client_connections_inflight{${OURS}, transport="http_stream"})`), 'поток HTTP'],
          [orZero(`sum(centrifugo_client_connections_inflight{${OURS}, transport="sse"})`), 'SSE'],
        ],
      },
      {
        type: 'timeseries',
        title: 'Волна возвращений: соединений в секунду',
        description:
          'Новые соединения и пик выданных пропусков за секунду. Волна бывает после выкатки или обрыва и длится 6–12 секунд.',
        queries: [
          [`sum(rate(centrifugo_client_connections_accepted{${OURS}}[1m]))`, 'соединений'],
          [`sum(realtime_gate_passes_peak{${PORTAL}})`, 'пропусков, пик за минуту'],
        ],
      },
      {
        type: 'timeseries',
        title: 'Пропуска, которых не дали, в минуту',
        description:
          'Отказано: вход закончился или нет права на запись, это обычное дело. Нет ответа и сбой: вкладки остаются без живых обновлений.',
        queries: named((more) => perMinute('passes_total', { more }), 'result', {
          refused: 'отказано',
          silent: 'нет ответа',
          failed: 'сбой портала',
        }),
      },
      {
        type: 'timeseries',
        title: 'Отказы порталам, в минуту',
        description:
          'Частота и память: портал превысил свою долю, скорее всего зациклился. Ключ, форма, размер, чужой портал: ошибка в портале.',
        queries: named((more) => perMinute('gate_refused_total', { more }), 'reason', {
          rate: 'слишком часто',
          memory: 'не вмещается в память',
          size: 'слишком большое',
          shape: 'неверная форма',
          pair: 'чужой портал',
          streams: 'ответов моделей порталу не дано',
          path: 'нет такого вызова',
        }),
      },
      {
        type: 'timeseries',
        title: 'Сколько стоят сами замеры',
        description:
          'Рядов на портал, не больше 300 на каждый из двух серверов (черта). У предела новые таблицы и адреса складываются в «other».',
        queries: [[`max by (portal) (realtime_gate_series{${PORTAL}})`, '{{portal}}']],
        steps: [
          [null, 'green'],
          [300, 'red'],
        ],
      },
      {
        type: 'timeseries',
        title: 'Отчёты вкладок, в минуту',
        description:
          'Урезано: вкладка сказала больше, чем могла прожить, или слова, которых мы не знаем (старая сборка). Много урезанных: цифрам вкладок верить меньше.',
        queries: named((more) => perMinute('tab_reports_total', { more }), 'result', {
          taken: 'принято',
          cut: 'урезано',
          refused: 'отброшено',
        }),
        isStacked: true,
      },
    ],
  },
]

export interface Alert {
  title: string
  query: string
  above: number
  /** `true`: fires below the number. */
  isBelow?: boolean
  for: string
  says: string
  /** For us: where the number comes from. */
  why: string
}

const EVERY = `{${OURS}}`
const byPortal = (name: string, over: string, more = ''): string =>
  `sum by (portal) (rate(realtime_${name}{${OURS}${more && `, ${more}`}}[${over}]))`

export const ALERTS: readonly Alert[] = [
  {
    title: 'Живые обновления: сервер не отвечает',
    query: `max(realtime_gate_centrifugo_up${EVERY})`,
    above: 1,
    isBelow: true,
    for: '2m',
    says: 'Ни одна страница не обновляется сама, порталы работают как раньше; смотреть поды Centrifugo и память Valkey.',
    why: 'A failover of Valkey takes 4 s and a restart of a node 2: two minutes are neither.',
  },
  {
    title: 'Живые обновления: портал теряет сообщения',
    query: `sum by (portal) (increase_pure({__name__=~"realtime_(gate|calls)_lost_total", ${OURS}, why!~"refused|full"}[2m]))`,
    above: 4,
    for: '5m',
    says: 'Вкладки портала {{ $labels.portal }} узнают об изменениях с опозданием и перечитывают весь экран; смотреть журнал подов портала и сеть до шлюза.',
    why: 'A failover of Valkey loses three hundred first calls in 4 s, and the repeats bring all of them: a longer window outlives `for` and rings for nothing.',
  },
  {
    title: 'Живые обновления: портал упёрся в свою долю',
    query: `sum by (portal) (increase_pure(realtime_gate_refused_total{${OURS}, reason=~"rate|memory"}[10m]))`,
    above: 20,
    for: '20m',
    says: 'На каждое изменение портал {{ $labels.portal }} перечитывают все: он зациклился, вырос или пишет пачками без конца; смотреть панель «Какая таблица шумит».',
    why: 'An import may fill the memory of five minutes, then everybody is told instead, by design. It is seen here for its own time and fifteen minutes more: longer is no single import.',
  },
  {
    title: 'Живые обновления: журнал изменений не читают',
    query: `histogram_quantile(0.5, sum by (portal, le) (rate(realtime_log_behind_seconds_bucket${EVERY}[5m])))`,
    above: 30,
    for: '5m',
    says: 'Об изменениях в базе портала {{ $labels.portal }} никто не сообщает, через 10 минут все вкладки перечитают всё разом; смотреть журнал подов портала.',
    why: 'Usually a quarter of a second. After ten minutes the reader gives up and everybody is told to read everything.',
  },
  {
    title: 'Живые обновления: очередь запросов забита',
    query: `${byPortal('line_busy_seconds_total', '10m', 'line="usual"')} / ${byPortal('line_place_seconds_total', '10m', 'line="usual"')}`,
    above: 0.8,
    for: '15m',
    says: 'Экраны портала {{ $labels.portal }} отстают, хотя клики не страдают; смотреть «Цена адресов за час»: частые адреса, где один запрос даёт один ответ.',
    why: 'Three places a pod. A shared query takes a quarter of one place at most, however many read it; one that is not shared may take all three when many do, the pace allows it. The line of dear ones is full with four reports, and that is no fault.',
  },
  {
    title: 'Живые обновления: мало места для соединений',
    query: `sum(centrifugo_client_connections_inflight${EVERY})`,
    above: 4000,
    for: '10m',
    says: 'Если один узел перезапустится, второй не примет всех; пора поднимать предел соединений или ставить третий узел.',
    why: 'A node takes 5,000, and at the edge about 4,000 sockets are comfortable: both are the number of all the sockets together.',
  },
]

const CELL = {
  timeseries: { width: 12, height: 9 },
  stat: { width: 6, height: 3 },
  table: { width: 24, height: 9 },
  'state-timeline': { width: 24, height: 5 },
}

const letter = (at: number): string => String.fromCodePoint(65 + at)

function fieldsOf(panel: Panel): object {
  const { type, unit = 'short', decimals, steps = [[null, 'green']], isStacked = false, max, states } = panel
  const hasLimit = type === 'timeseries' && steps.length > 1
  return {
    unit,
    noValue: 'нет данных',
    ...(decimals !== undefined && { decimals }),
    ...(type === 'timeseries' && { min: 0 }),
    ...(max !== undefined && { max }),
    thresholds: { mode: 'absolute', steps: steps.map(([value, color]) => ({ value, color })) },
    mappings: states
      ? [
          {
            type: 'value',
            options: Object.fromEntries(
              Object.entries(states).map(([value, [text, color]], index) => [value, { text, color, index }]),
            ),
          },
        ]
      : [],
    color:
      type === 'state-timeline'
        ? { mode: 'fixed', fixedColor: '#8e96a3' }
        : { mode: type === 'timeseries' ? 'palette-classic' : 'thresholds' },
    ...(type === 'timeseries' && {
      custom: {
        drawStyle: 'line',
        lineInterpolation: 'linear',
        lineWidth: 2,
        fillOpacity: isStacked ? 25 : 8,
        gradientMode: 'none',
        showPoints: 'never',
        pointSize: 4,
        spanNulls: 60_000,
        axisPlacement: 'auto',
        stacking: { group: 'A', mode: isStacked ? 'normal' : 'none' },
        thresholdsStyle: { mode: hasLimit ? 'dashed' : 'off' },
      },
    }),
    ...(type === 'state-timeline' && { custom: { fillOpacity: 80, lineWidth: 0, spanNulls: false } }),
    ...(type === 'table' && { custom: { align: 'auto', filterable: false } }),
  }
}

function optionsOf({ type, columns = [] }: Panel): object {
  if (type === 'stat') {
    return {
      colorMode: 'value',
      graphMode: 'none',
      justifyMode: 'center',
      orientation: 'auto',
      textMode: 'value',
      wideLayout: true,
      reduceOptions: { calcs: ['lastNotNull'], fields: '', values: false },
    }
  }
  if (type === 'table') {
    return { showHeader: true, cellHeight: 'sm', sortBy: [{ displayName: columns[0]?.[0] ?? '', desc: true }] }
  }
  if (type === 'state-timeline') {
    return {
      alignValue: 'center',
      mergeValues: true,
      rowHeight: 0.8,
      showValue: 'auto',
      legend: { displayMode: 'list', placement: 'bottom', showLegend: false },
      tooltip: { mode: 'single', sort: 'none' },
    }
  }
  return {
    /* Under the picture: on a phone a legend at the side leaves nothing of it. */
    legend: { calcs: ['lastNotNull', 'max'], displayMode: 'table', placement: 'bottom', showLegend: true },
    tooltip: { mode: 'multi', sort: 'desc' },
  }
}

/** The values of several queries side by side, a row for a portal and a table or a route. */
function transformationsOf({ columns = [], queries }: Panel): object[] {
  return [
    { id: 'merge', options: {} },
    {
      id: 'organize',
      options: {
        excludeByName: { Time: true },
        indexByName: {},
        renameByName: {
          portal: 'Портал',
          topic: 'Таблица или тема',
          route: 'Адрес',
          ...Object.fromEntries(queries.map((_query, at) => [`Value #${letter(at)}`, columns[at]?.[0] ?? ''])),
        },
      },
    },
  ]
}

function panelOf(panel: Panel, id: number, gridPos: object): object {
  const { type, title, description, queries, columns = [] } = panel
  const isTable = type === 'table'
  return {
    id,
    type,
    title,
    description,
    datasource: SOURCE,
    gridPos,
    fieldConfig: {
      defaults: fieldsOf(panel),
      overrides: columns.map(([name, unit]) => ({
        matcher: { id: 'byName', options: name },
        properties: [
          { id: 'unit', value: unit },
          ...(unit === 'short' ? [] : [{ id: 'decimals', value: unit === 'percentunit' ? 0 : 1 }]),
        ],
      })),
    },
    options: optionsOf(panel),
    ...(isTable && { transformations: transformationsOf(panel) }),
    targets: queries.map(([expr, legendFormat = '__auto'], at) => ({
      datasource: SOURCE,
      editorMode: 'code',
      expr,
      refId: letter(at),
      legendFormat,
      range: !isTable,
      instant: isTable,
      ...(isTable && { format: 'table' }),
    })),
  }
}

export function dashboard(): object {
  const panels: object[] = []
  let y = 0
  for (const { title, panels: own } of ROWS) {
    panels.push({
      id: panels.length + 1,
      type: 'row',
      title,
      collapsed: false,
      gridPos: { x: 0, y, w: 24, h: 1 },
      panels: [],
    })
    y += 1
    let x = 0
    let line = 0
    for (const panel of own) {
      const { width, height } = {
        ...CELL[panel.type],
        ...(panel.width && { width: panel.width }),
        ...(panel.height && { height: panel.height }),
      }
      if (x + width > 24) {
        x = 0
        y += line
        line = 0
      }
      panels.push(panelOf(panel, panels.length + 1, { x, y, w: width, h: height }))
      x += width
      line = Math.max(line, height)
    }
    y += line
  }
  return {
    uid: 'realtime',
    title: 'Живые обновления',
    description:
      'Как порталы обновляют страницы сами: сколько вкладок открыто, что им отправляется, как быстро новое доходит до экрана и чего это стоит базе.',
    tags: ['edge-stack', 'realtime'],
    schemaVersion: 41,
    version: 1,
    editable: true,
    graphTooltip: 1,
    timezone: 'browser',
    refresh: '1m',
    time: { from: 'now-6h', to: 'now' },
    timepicker: {},
    fiscalYearStartMonth: 0,
    weekStart: '',
    annotations: {
      list: [
        {
          builtIn: 1,
          datasource: { type: 'grafana', uid: '-- Grafana --' },
          enable: true,
          hide: true,
          iconColor: 'rgba(0, 211, 255, 1)',
          name: 'Annotations & Alerts',
          type: 'dashboard',
        },
      ],
    },
    links: [
      {
        title: 'Дашборды Edge',
        type: 'dashboards',
        tags: ['edge-stack'],
        asDropdown: false,
        keepTime: true,
        includeVars: false,
        targetBlank: false,
        icon: 'external link',
        tooltip: '',
        url: '',
      },
    ],
    templating: {
      list: [
        {
          name: 'portal',
          label: 'Портал',
          description: 'Порталы, у которых есть ключ к серверу живых сообщений. All — все вместе.',
          type: 'query',
          datasource: SOURCE,
          query: `label_values(realtime_gate_sockets{${OURS}}, portal)`,
          definition: `label_values(realtime_gate_sockets{${OURS}}, portal)`,
          refresh: 2,
          sort: 1,
          regex: '',
          hide: 0,
          multi: true,
          includeAll: true,
          allValue: '.*',
          skipUrlSync: false,
          current: { selected: true, text: ['All'], value: ['$__all'] },
          options: [],
        },
      ],
    },
    panels,
  }
}

if (import.meta.main) {
  const folder = process.argv[2] ?? '.'
  await Bun.write(`${folder}/realtime.json`, `${JSON.stringify(dashboard(), null, 2)}\n`)
  await Bun.write(`${folder}/realtime-alerts.json`, `${JSON.stringify(ALERTS, null, 2)}\n`)
}
