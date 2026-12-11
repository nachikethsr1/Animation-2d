-- ============================================================================
-- feedback_multi_choice
--   ಭಾಗ-2 feedback questions may now accept more than one selected option
--   ("Was the class theoretical or practical?" → theoretical only, practical
--   only, or both).
--
--   Storage needs no new table or column: submissions.feedback is jsonb and
--   `answers` is a free-form {questionId: value} map, so the new value shape
--   fits next to the old one —
--
--       answers[qid] = "option text"           single choice (as before)
--       answers[qid] = ["option", "option"]    multiple choice
--
--   Existing rows keep their string answers and the application reads both
--   shapes, so nothing is rewritten and no submission is touched.
--
--   What this migration does add is the guard rails:
--     * documents the answer shape on the column,
--     * makes sure feedback is always a jsonb object (it already is),
--     * where the v2 feedback column exists (trainings.feedback_part2), writes
--       `multi: false` on every stored question that has no flag yet, so an
--       administrator opening a training sees a definite Single/Multiple
--       setting rather than an implicit one. The legacy
--       trainings.feedback_questions column is left alone: the application
--       normalises the flag on read for that shape.
--
--   The per-question flag rides along with the question JSON, so it is written
--   by the same admin-only column grants as the rest of the feedback layout.
--   Students still write their answers only through submit_assessment(), and
--   every existing RLS policy is untouched.
-- ============================================================================

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.submissions'::regclass
       and conname = 'submissions_feedback_object'
  ) then
    alter table public.submissions
      add constraint submissions_feedback_object
      check (jsonb_typeof(feedback) = 'object');
  end if;
end $$;

comment on column public.submissions.feedback is
  '{"ratings":{blockId: rating}, "answers":{questionId: "option" | ["option","option"]}, "designation": text} — a multiple-choice answer is the list of the selected option texts, in the administrator''s option order; single-choice answers stay plain strings.';

do $$
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'trainings'
       and column_name = 'feedback_part2'
  ) then
    execute $sql$
      update public.trainings t
         set feedback_part2 = coalesce((
               select jsonb_agg(
                        case when e.q ? 'multi' then e.q
                             else e.q || '{"multi": false}'::jsonb end
                        order by e.ord)
                 from jsonb_array_elements(t.feedback_part2) with ordinality as e(q, ord)
             ), '[]'::jsonb)
       where jsonb_typeof(t.feedback_part2) = 'array'
         and jsonb_array_length(t.feedback_part2) > 0
         and exists (
               select 1 from jsonb_array_elements(t.feedback_part2) q
                where not (q ? 'multi')
             )
    $sql$;
  end if;
end $$;
