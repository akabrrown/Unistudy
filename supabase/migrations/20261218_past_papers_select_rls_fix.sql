-- 20261218: Fix past_papers SELECT visibility after course-code decoupling.
--
-- Why:
--   The 20261114 "View past papers" policy restricted reads to (owner OR same
--   institution OR shared_to_community with matching/null institution). After
--   past papers were decoupled to course_code/central-bank mode, students could
--   no longer see papers that were legitimately linked to their own courses or
--   central bank rows (user_id IS NULL) unless a later migration was applied.
--
--   This policy restores access only for safe cases:
--     - owner (user_id = auth.uid())
--     - central bank rows with no owner (user_id IS NULL) [shared study material]
--     - rows linked to a course owned by the viewer (ownership proven via courses.user_id)
--     - rows in the viewer's institution
--     - community-shared rows with no institution restriction
--     - community-shared rows whose normalized_course_code matches a course the viewer owns
--
-- Idempotent: drops/recreates the policy.

DROP POLICY IF EXISTS "View past papers" ON public.past_papers;
DROP POLICY IF EXISTS "Read central past paper bank" ON public.past_papers;

CREATE POLICY "View past papers" ON public.past_papers
FOR SELECT TO authenticated
USING (
    -- Owner can always read their own uploaded paper.
    user_id = auth.uid()

    -- Central bank rows are shared study material (ingested by service role).
    OR user_id IS NULL

    -- Paper is directly linked to a course the viewer owns.
    OR EXISTS (
        SELECT 1
        FROM public.courses c
        WHERE c.id = past_papers.course_id
          AND c.user_id = auth.uid()
    )

    -- Same-institution paper (viewer belongs to the paper's institution).
    OR (
        institution_id IS NOT NULL
        AND institution_id = (
            SELECT p.institution_id
            FROM public.profiles p
            WHERE p.id = auth.uid()
        )
    )

    -- Community-shared paper with no institution restriction.
    OR (
        shared_to_community = true
        AND institution_id IS NULL
    )

    -- Community-shared paper for a course code the viewer owns.
    OR (
        shared_to_community = true
        AND normalized_course_code IS NOT NULL
        AND EXISTS (
            SELECT 1
            FROM public.courses c
            WHERE c.user_id = auth.uid()
              AND c.course_code IS NOT NULL
              AND UPPER(REGEXP_REPLACE(c.course_code, '[^a-zA-Z0-9]', '', 'g')) = past_papers.normalized_course_code
        )
    )
);
