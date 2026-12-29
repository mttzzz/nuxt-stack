drop schema public cascade;
drop schema if exists nuxt_stack_realtime cascade;
create schema public;
create table people (id text primary key, name text not null);
create table partners (id int primary key, name text not null unique check (length(name) < 20), updated_at timestamptz default now());
create table claims (
  id int primary key generated always as identity,
  title text not null,
  partner_id int not null references partners,
  manager_id text not null references people
);
create table comments (id int primary key, claim_id int not null references claims, body text not null);
create table payments (id int primary key, claim_id int not null references claims, amount numeric(12, 2) not null);
create table tasks (id int primary key, person text not null references people, title text not null);
create table teams (person text not null references people, team text not null);
create table members (person text primary key references people, slug text not null);
create table seats (person text primary key references people, slug text not null);
create table drafts (id int primary key, title text not null);
create table visits (id int primary key, office text not null, title text not null);
create table remarks (id int primary key, visit_id int not null references visits, body text not null);
create table shifts (id int primary key, title text not null, day date not null);
create table looks (id int primary key, times int not null);
create table audit (id int primary key, line text not null);
create view overview as
  select claims.id, claims.title, (select count(*)::int from comments where claim_id = claims.id) as comments from claims;
create function paid() returns numeric language plpgsql stable as $$
  -- from drafts: a comment is no source
  begin return (select sum(amount) from payments); end $$;
/* A trigger of the project that a touch has to live with. */
create function stamp() returns trigger language plpgsql as $$ begin new.updated_at := now(); return new; end $$;
create trigger stamp before update on partners for each row execute function stamp();

insert into people values ('admin', 'Анна'), ('manager', 'Борис'), ('other', 'Вера');
insert into partners values (71, 'Ромашка'), (72, 'Василёк');
insert into claims (title, partner_id, manager_id) values
  ('Скол на двери', 71, 'manager'), ('Не та ручка', 72, 'manager'), ('Царапина', 71, 'other');
insert into comments values (1, 1, 'Прислали фото'), (2, 1, 'Ждём мастера'), (3, 2, 'Заменить');
insert into payments values (1, 1, 100.50), (2, 2, 20);
/* The third one is not of the one who looks, and its number is on the page all the same. */
insert into tasks values (501, 'admin', 'Позвонить'), (502, 'manager', 'Написать'), (503, 'other', 'Чужая задача');
insert into teams values ('admin', 'staff'), ('admin', 'office'), ('manager', 'field');
insert into members values ('admin', 'member'), ('manager', 'member');
insert into seats values ('admin', 'taken'), ('manager', 'taken');
insert into visits values (601, 'north', 'Замер кухни'), (602, 'north', 'Выезд мастера'), (603, 'south', 'Сборка шкафа');
insert into remarks values (801, 601, 'Стена кривая'), (802, 602, 'Не дозвонились'), (803, 603, 'Нужна вторая пара рук');
insert into shifts values (701, 'Утренняя смена', '2026-12-08'), (702, 'Вечерняя смена', '2026-12-20'), (703, 'Новогодняя смена', '2027-01-15');
insert into looks values (801, 0);
insert into audit values (1, 'вход');
