-- Fix past-paper upload persistence (schema/code mismatch)

-- Upload API stores the uploaded PDF URL on past_papers.file_url.
alter table public.past_papers
  add column if not exists file_url text;

-- Legacy compatibility: some code paths wrote paper_id; schema uses past_paper_id.
alter table public.past_paper_pages
  add column if not exists paper_id uuid references public.past_papers(id) on delete cascade;

update public.past_paper_pages
set paper_id = past_paper_id
where paper_id is null and past_paper_id is not null;

create index if not exists idx_past_paper_pages_paper_id on public.past_paper_pages(paper_id);
