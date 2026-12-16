-- news_articles: drop the allow-all policy.
-- anon may SELECT published rows only (Astro build and public reads).
-- authenticated admin/staff may SELECT every row and write, via public.is_staff_or_admin()
-- (profiles.role in ('admin','staff'), SECURITY DEFINER — migrations/005).
-- service_role bypasses RLS and is what /api/newsroom/posts and the seed scripts use.

DROP POLICY IF EXISTS "Allow all operations on news_articles" ON public.news_articles;

CREATE POLICY "public_read_published_news"
  ON public.news_articles
  FOR SELECT
  TO anon
  USING (is_published = true);

CREATE POLICY "staff_read_all_news"
  ON public.news_articles
  FOR SELECT
  TO authenticated
  USING (public.is_staff_or_admin());

CREATE POLICY "staff_insert_news"
  ON public.news_articles
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_staff_or_admin());

CREATE POLICY "staff_update_news"
  ON public.news_articles
  FOR UPDATE
  TO authenticated
  USING (public.is_staff_or_admin())
  WITH CHECK (public.is_staff_or_admin());

CREATE POLICY "staff_delete_news"
  ON public.news_articles
  FOR DELETE
  TO authenticated
  USING (public.is_staff_or_admin());
