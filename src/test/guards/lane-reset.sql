-- Эталон блоков pg-boss для `lanes/db-reset.sql`: копия прода несёт живые задачи и расписания. Скопируйте блоки целиком; гард сверяет их
-- без комментариев, пробелов и регистра вне строк. Строки проекта, по которым задачи ставят снова, гасит его собственный блок рядом.

do $$
begin
  if to_regclass('pgboss.job') is null then
    return;
  end if;

  -- Все очереди, и `.lost` тоже: иначе дорожка с воркером сообщила бы о потерянных задачах прода.
  update pgboss.job set state = 'cancelled', completed_on = now() where state in ('created', 'retry', 'active');
  if to_regclass('pgboss.schedule') is not null then
    delete from pgboss.schedule;
  end if;
end
$$;

-- Схема без строки версии (копия снята посреди установки): шина на ней не стартует, а мигратор поверх не ставит.
do $$
begin
  if to_regclass('pgboss.version') is not null then
    if not exists (select 1 from pgboss.version) then
      drop schema pgboss cascade;
    end if;
  end if;
end
$$;
