-- Preserve leading [Selo • Ano] pressing tag when deleting observations,
-- handle null payload in promote, and avoid touching soft-deleted rows in bulk_update.

begin;

create or replace function public.stock_keep_prensagem_tag(
  p_category text,
  p_item_id bigint,
  p_texto text
)
returns text
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_atual text;
  v_tag text;
  v_texto text;
begin
  if p_category is null or p_category not in ('discos', 'cds', 'dvds', 'vhs') then
    raise exception 'Categoria de estoque não permitida.' using errcode = '22023';
  end if;

  if p_item_id is not null then
    execute format('select observacao from public.%I where id = $1', p_category)
      into v_atual using p_item_id;
  end if;

  v_tag := substring(v_atual from '^\s*(\[[^\]\n]+\])');
  v_texto := nullif(btrim(coalesce(p_texto, '')), '');

  if v_tag is not null then
    if v_texto is not null then
      if left(v_texto, length(v_tag)) = v_tag then
        return v_texto;
      end if;
      return v_tag || ' ' || v_texto;
    end if;
    return v_tag;
  end if;

  return v_texto;
end;
$$;

revoke all on function public.stock_keep_prensagem_tag(text, bigint, text) from public, anon;
grant execute on function public.stock_keep_prensagem_tag(text, bigint, text) to authenticated;

do $migration$
declare
  v_definition text;
  v_changed boolean := false;

  v_obs_old constant text := 'jsonb_build_object(''observacao'', v_latest_observation)';
  v_obs_new constant text := 'jsonb_build_object(''observacao'', public.stock_keep_prensagem_tag(p_category, p_item_id, v_latest_observation))';

  v_promote_old constant text := 'p_payload || jsonb_build_object(''ativo'', true)';
  v_promote_new constant text := 'coalesce(p_payload, ''{}''::jsonb) || jsonb_build_object(''ativo'', true)';

  v_bulk_old constant text := 'where id = any($2)';
  v_bulk_new constant text := 'where id = any($2) and coalesce(deletado, false) = false';

  v_old_count integer;
  v_new_count integer;
begin
  select pg_get_functiondef(
    'public.stock_write_transaction(text,text,bigint,bigint[],jsonb,jsonb,jsonb,text,jsonb)'::regprocedure
  ) into v_definition;

  -- 1. delete_observation preserves [Selo • Ano] tag
  v_new_count := (length(v_definition) - length(replace(v_definition, v_obs_new, ''))) / length(v_obs_new);
  if v_new_count = 0 then
    v_old_count := (length(v_definition) - length(replace(v_definition, v_obs_old, ''))) / length(v_obs_old);
    if v_old_count <> 1 then
      raise exception 'Unexpected delete_observation shape (old %, new %).', v_old_count, v_new_count;
    end if;
    v_definition := replace(v_definition, v_obs_old, v_obs_new);
    v_changed := true;
  end if;

  -- 2. promote accepts null p_payload
  v_new_count := (length(v_definition) - length(replace(v_definition, v_promote_new, ''))) / length(v_promote_new);
  if v_new_count = 0 then
    v_old_count := (length(v_definition) - length(replace(v_definition, v_promote_old, ''))) / length(v_promote_old);
    if v_old_count <> 1 then
      raise exception 'Unexpected promote shape (old %, new %).', v_old_count, v_new_count;
    end if;
    v_definition := replace(v_definition, v_promote_old, v_promote_new);
    v_changed := true;
  end if;

  -- 3. bulk_update ignores soft-deleted rows
  v_new_count := (length(v_definition) - length(replace(v_definition, v_bulk_new, ''))) / length(v_bulk_new);
  if v_new_count = 0 then
    v_old_count := (length(v_definition) - length(replace(v_definition, v_bulk_old, ''))) / length(v_bulk_old);
    if v_old_count <> 1 then
      raise exception 'Unexpected bulk_update shape (old %, new %).', v_old_count, v_new_count;
    end if;
    v_definition := replace(v_definition, v_bulk_old, v_bulk_new);
    v_changed := true;
  end if;

  if v_changed then
    execute v_definition;
  end if;
end;
$migration$;

-- Índices parciais/compostos para eliminar full scan em get_distinct_caixas, contagem de ativos,
-- listagem ordenada de /lote e paginação de movimentações.
create index if not exists idx_discos_ativos_loja_caixa on public.discos (loja, caixa) where deletado = false and ativo = true;
create index if not exists idx_cds_ativos_loja_caixa on public.cds (loja, caixa) where deletado = false and ativo = true;
create index if not exists idx_dvds_ativos_loja_caixa on public.dvds (loja, caixa) where deletado = false and ativo = true;
create index if not exists idx_vhs_ativos_loja_caixa on public.vhs (loja, caixa) where deletado = false and ativo = true;

create index if not exists idx_discos_vivos_titulo_id on public.discos (titulo, id) where deletado = false;
create index if not exists idx_cds_vivos_titulo_id on public.cds (titulo, id) where deletado = false;
create index if not exists idx_dvds_vivos_titulo_id on public.dvds (titulo, id) where deletado = false;
create index if not exists idx_vhs_vivos_titulo_id on public.vhs (titulo, id) where deletado = false;

create index if not exists idx_movimentacoes_criado_em_id on public.movimentacoes (criado_em desc, id desc);

commit;
