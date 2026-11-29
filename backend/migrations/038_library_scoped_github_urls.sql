-- A repository can belong to more than one library. Keep duplicate prevention
-- inside each library, including legacy rows without a library assignment.
BEGIN;

DROP INDEX IF EXISTS public.idx_github_repos_url;

CREATE UNIQUE INDEX IF NOT EXISTS idx_github_repos_library_url
    ON public.github_repos (library_id, url)
    WHERE library_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_github_repos_unscoped_url
    ON public.github_repos (url)
    WHERE library_id IS NULL;

COMMIT;
